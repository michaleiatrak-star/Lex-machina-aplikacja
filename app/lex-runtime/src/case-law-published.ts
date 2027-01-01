/**
 * The ready bases published on GitHub (repository Paczki-danych; user 2027-01-01): the first base of a source is taken
 * from there instead of months of requests to its server, and what is missing or damaged in a base held here is put
 * right from it; afterwards the source itself brings what is new. Each file is checked against the SHA-256 of its
 * description, taken once, and a broken download goes on from where it stopped.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createGunzip } from "node:zlib";
import { freeBytesAt } from "./case-law-copies.js";
import { CASE_LAW_PACKAGE_FORMAT, type CaseLawDatabase, type CaseLawImportResult, type CaseLawSource } from "./case-law-db.js";
import { CASE_LAW_ADAPTERS, buildCaseLawSource, holdCaseLawSource, progressPhase, stopCaseLawBuild, type SyncFetch } from "./case-law-sync.js";
import { jsonLines } from "./json-lines.js";
import type { NationalLawStore } from "./national-rag/store.js";
import { userWork } from "./user-work.js";

const REPOSITORY = "michaleiatrak-star/Paczki-danych";
const RAW = `https://raw.githubusercontent.com/${REPOSITORY}`;
const RELEASES = `https://github.com/${REPOSITORY}/releases/download/`;
/** One folder per jurisdiction in the repository; another country names its own (NationalSource.published). */
const POLAND = "polska";
const LIST_FRESH_MS = 10 * 60_000;
// A package unpacks to about five times its size and the search index takes as much again.
const ROOM_PER_BYTE = 10;
const ROOM_LEFT = 2 * 1024 ** 3;
const ROWS_AT_ONCE = 40;
const QUEUE_STATE = "PUBLISHED:queue";
const SOURCE_BUSY_MS = 10_000;

type PublishedFile = { name: string; sha256: string; bytes: number; url: string };
export type PublishedPackage = { source: string; label: string; documents: number; withoutText: number; updatedAt: string | null; bytes: number; files: PublishedFile[] };
export type PublishedProgress = {
  label: string;
  state: "WAITING" | "DOWNLOADING" | "IMPORTING" | "DONE" | "STOPPED" | "FAILED";
  files: number; filesDone: number; bytes: number; bytesDone: number;
  imported: number; repaired: number; skipped: number; invalid: number; error: string | null;
};
type Taken = { files: Record<string, string>; /** The source had nothing here before: the package's state is its own. */ first: boolean };

/** A base held here that a package is loaded into. */
type Target = {
  source: string; label: string; folder: string;
  /** Keeps the source's own download away; null: its batch has not finished yet. */
  hold: () => (() => void) | null; interrupt: () => void;
  held: () => number;
  /** Nothing of the source is here, not even its place. */
  empty: () => boolean;
  line: (line: string, result: CaseLawImportResult, first: boolean) => void;
  /** After the first base: the source brings what is new. */
  follow: () => void;
};

type Options = { database: () => CaseLawDatabase; /** The base of the chosen country, when it has its own. */ national?: () => NationalLawStore | null; fetcher?: SyncFetch; freeBytes?: () => number | null; busyMs?: number; build?: (source: string) => unknown };

const stateOf = (source: string) => `${source}:PUBLISHED`;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** The files of a description, older parts first; one that names a place outside the repository is not taken. */
function filesOf(description: Record<string, unknown> | null, folder: string): PublishedFile[] {
  const listed = (description?.czesci ?? description?.pliki) as Array<Record<string, unknown>> | undefined;
  return (Array.isArray(listed) ? listed : []).flatMap((item) => {
    const name = text(item.plik);
    const url = text(item.adres) || `${folder}/${name}`;
    const sha256 = text(item.sha256);
    return /^[\w.-]+\.lexcl\.gz$/u.test(name) && /^[a-f0-9]{64}$/u.test(sha256) && (url.startsWith(RELEASES) || url === `${folder}/${name}`) ? [{ name, sha256, bytes: count(item.bajtow), url }] : [];
  });
}

export class PublishedBases {
  private readonly progress = new Map<string, PublishedProgress>();
  private queue: string[] = [];
  private working: Promise<void> | null = null;
  private abort = new AbortController();
  private listed: { at: number; packages: PublishedPackage[] } | null = null;

  constructor(private readonly options: Options) {}

  private targets(): Target[] {
    const rulings = CASE_LAW_ADAPTERS.map((adapter): Target => {
      const { source, label } = adapter;
      const database = this.options.database;
      return {
        source, label, folder: `${POLAND}/${source.toLowerCase()}`,
        hold: () => holdCaseLawSource(source),
        interrupt: () => void stopCaseLawBuild(source),
        held: () => database().count(source),
        empty: () => database().count(source) === 0 && !database().state(source),
        line: (line, result, first) => database().importLine(line, result, { only: source, takeState: first }),
        follow: () => {
          if (progressPhase(adapter.progress(database())) !== "NONE") (this.options.build ?? buildCaseLawSource)(source);
        }
      };
    });
    const store = this.options.national?.();
    const published = store?.source.published;
    if (!store || !published) return rulings;
    return [...published.parts.map(({ source, folder, label, sections }): Target => ({
      source, label, folder: `${published.folder}/${folder}`,
      hold: () => store.pause(),
      interrupt: () => undefined,
      held: () => store.count(sections),
      empty: () => store.count(sections) === 0,
      line: (line, result) => importNationalLine(line, result, () => store),
      // Its own download goes on by itself once it is let go.
      follow: () => undefined
    })), ...rulings];
  }

  private fetch(url: string, init: RequestInit = {}): Promise<Response> {
    return (this.options.fetcher ?? (globalThis.fetch.bind(globalThis) as SyncFetch))(url, init);
  }

  private async description(url: string): Promise<Record<string, unknown> | null> {
    const reply = await this.fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (reply.status === 404) return null;
    if (!reply.ok) throw new Error(`HTTP_${reply.status}`);
    return (await reply.json()) as Record<string, unknown>;
  }

  /** What is published for each source, its parts in the order they are loaded. */
  async packages(fresh = false): Promise<PublishedPackage[]> {
    if (!fresh && this.listed && Date.now() - this.listed.at < LIST_FRESH_MS) return this.listed.packages;
    // All descriptions and files of one state of the repository: the daily update changes them together.
    const head = await this.fetch(`https://api.github.com/repos/${REPOSITORY}/commits/main`, { headers: { accept: "application/vnd.github.sha" }, signal: AbortSignal.timeout(30_000) })
      .then(async (reply) => (reply.ok ? (await reply.text()).trim() : ""), () => "");
    const root = `${RAW}/${/^[a-f0-9]{40}$/u.test(head) ? head : "main"}`;
    const packages = await Promise.all(this.targets().map(async ({ source, label, folder: place }): Promise<PublishedPackage | null> => {
      const folder = `${root}/${place}`;
      const [whole, recent] = await Promise.all([this.description(`${folder}/czesci.json`), this.description(`${folder}/opis.json`)]);
      const files = [...filesOf(whole, folder), ...filesOf(recent, folder)];
      if (!files.length) return null;
      return {
        source, label, files,
        documents: Math.max(count(whole?.dokumentow), count(recent?.dokumentow)),
        withoutText: count((whole ?? recent)?.bezTresci),
        updatedAt: [text(whole?.zaktualizowano), text(recent?.zaktualizowano)].sort().at(-1) || null,
        bytes: files.reduce((sum, file) => sum + file.bytes, 0)
      };
    }));
    this.listed = { at: Date.now(), packages: packages.filter((item): item is PublishedPackage => item !== null) };
    return this.listed.packages;
  }

  status(): Record<string, PublishedProgress> {
    return Object.fromEntries(this.progress);
  }

  /** Whether everything published for the source now has been loaded here. */
  taken(item: PublishedPackage): boolean {
    const held = this.options.database().state<Taken>(stateOf(item.source));
    return item.files.every((file) => held?.files[file.name] === file.sha256);
  }

  held(source: string): number {
    return this.targets().find((target) => target.source === source)?.held() ?? 0;
  }

  /** Puts the sources in the queue; they are loaded one after another. */
  take(sources: readonly string[]): string[] {
    const wanted = this.targets().filter(({ source }) => sources.includes(source) && !this.queue.includes(source));
    const added = wanted.map((target) => target.source);
    for (const { source, label } of wanted) this.progress.set(source, { label, state: "WAITING", files: 0, filesDone: 0, bytes: 0, bytesDone: 0, imported: 0, repaired: 0, skipped: 0, invalid: 0, error: null });
    this.queue.push(...added);
    this.save();
    this.start();
    return added;
  }

  /** The queue left by closing the application goes on. */
  resume(): void {
    const left = this.options.database().state<string[]>(QUEUE_STATE);
    if (left?.length) this.take(left);
  }

  /** What was loaded stays; the next start goes on from there. */
  stop(): void {
    for (const source of this.queue) this.update(source, { state: "STOPPED" });
    this.queue = [];
    this.save();
    this.abort.abort();
    this.abort = new AbortController();
  }

  async settled(): Promise<void> {
    await this.working;
  }

  private save(): void {
    this.options.database().saveState(QUEUE_STATE, this.queue.length ? this.queue : null);
  }

  private update(source: string, change: Partial<PublishedProgress>): void {
    const now = this.progress.get(source);
    if (now) this.progress.set(source, { ...now, ...change });
  }

  private start(): void {
    this.working ??= userWork.background(() => this.work()).finally(() => {
      this.working = null;
      if (this.queue.length) this.start();
    });
  }

  private async work(): Promise<void> {
    while (this.queue.length) {
      const source = this.queue[0]!;
      const { signal } = this.abort;
      try {
        await this.load(source, signal);
        if (!signal.aborted) this.update(source, { state: "DONE", error: null });
      } catch (error) {
        if (!signal.aborted) this.update(source, { state: "FAILED", error: error instanceof Error ? error.message : String(error) });
      }
      if (this.queue[0] === source) this.queue.shift();
      this.save();
    }
  }

  private async load(source: string, signal: AbortSignal): Promise<void> {
    const item = (await this.packages(true)).find((entry) => entry.source === source);
    const target = this.targets().find((entry) => entry.source === source);
    if (!item || !target) throw new Error("PUBLISHED_BASE_MISSING");
    let release = target.hold();
    if (!release) target.interrupt();
    while (!release) {
      await new Promise((resolve) => setTimeout(resolve, this.options.busyMs ?? SOURCE_BUSY_MS));
      signal.throwIfAborted();
      release = target.hold();
    }
    const database = this.options.database();
    const taken: Taken = database.state<Taken>(stateOf(source)) ?? { files: {}, first: target.empty() };
    try {
      const due = item.files.filter((file) => taken.files[file.name] !== file.sha256);
      this.update(source, { files: due.length, bytes: due.reduce((sum, file) => sum + file.bytes, 0) });
      let bytesDone = 0;
      for (const [index, file] of due.entries()) {
        this.update(source, { state: "DOWNLOADING", filesDone: index, bytesDone });
        const free = (this.options.freeBytes ?? (() => freeBytesAt(database.directory)))();
        if (free !== null && free < file.bytes * ROOM_PER_BYTE + ROOM_LEFT) throw new Error("PUBLISHED_BASE_NO_ROOM");
        const local = await this.download(file, database.directory, signal, (bytes) => this.update(source, { bytesDone: bytesDone + bytes }));
        try {
          this.update(source, { state: "IMPORTING" });
          await this.import(target, local, taken.first, signal);
        } finally {
          await fs.promises.unlink(local).catch(() => undefined);
        }
        bytesDone += file.bytes;
        taken.files[file.name] = file.sha256;
        database.saveState(stateOf(source), taken);
      }
      this.update(source, { filesDone: due.length, bytesDone });
    } finally {
      // Once it is the source's own base, its own state counts: a later package does not move it back.
      if (taken.first && item.files.every((file) => taken.files[file.name] === file.sha256)) database.saveState(stateOf(source), { ...taken, first: false });
      release();
    }
    if (taken.first) target.follow();
  }

  /** The file whole on the disk; a part of it left by an earlier try is completed. */
  private async download(file: PublishedFile, directory: string, signal: AbortSignal, progress: (bytes: number) => void): Promise<string> {
    const partial = path.join(directory, `published-${file.sha256}.part`);
    for (let attempt = 1; ; attempt += 1) {
      signal.throwIfAborted();
      try {
        let size = await fs.promises.stat(partial).then((stat) => stat.size, () => 0);
        if (size < file.bytes || !file.bytes) {
          const reply = await this.fetch(file.url, { headers: size ? { range: `bytes=${size}-` } : {}, signal });
          if (!reply.ok || !reply.body) throw new Error(`HTTP_${reply.status}`);
          if (reply.status !== 206) size = 0;
          const out = await fs.promises.open(partial, size ? "a" : "w");
          try {
            for await (const chunk of reply.body as unknown as AsyncIterable<Uint8Array>) {
              await userWork.idle();
              await out.write(chunk);
              progress(size += chunk.length);
            }
          } finally {
            await out.close();
          }
        }
        const hash = createHash("sha256");
        for await (const chunk of fs.createReadStream(partial)) hash.update(chunk as Buffer);
        if (hash.digest("hex") !== file.sha256) {
          await fs.promises.unlink(partial);
          throw new Error("PUBLISHED_BASE_DAMAGED");
        }
        const whole = path.join(directory, `published-${randomUUID()}.lexcl.gz`);
        await fs.promises.rename(partial, whole);
        return whole;
      } catch (error) {
        if (signal.aborted || attempt >= 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, this.options.busyMs ?? 5_000 * attempt));
      }
    }
  }

  private async import({ source, line: read }: Target, local: string, first: boolean, signal: AbortSignal): Promise<void> {
    const before = this.progress.get(source)!;
    const result: CaseLawImportResult = { format: null, imported: 0, repaired: 0, skipped: 0, invalid: 0, sources: {} };
    const shown = () => this.update(source, {
      imported: before.imported + result.imported, repaired: before.repaired + (result.repaired ?? 0), skipped: before.skipped + result.skipped, invalid: before.invalid + result.invalid
    });
    const packed = fs.createReadStream(local);
    const lines = packed.pipe(createGunzip());
    packed.once("error", (error) => lines.destroy(error));
    let rows = 0;
    try {
      for await (const line of jsonLines(lines)) {
        read(line, result, first);
        if (result.format !== CASE_LAW_PACKAGE_FORMAT) throw new Error("CASE_LAW_PACKAGE_FORMAT_UNKNOWN");
        if ((rows += 1) % ROWS_AT_ONCE) continue;
        shown();
        // The application answers between portions, and waits for the office's tasks.
        await new Promise((resolve) => setImmediate(resolve));
        await userWork.idle();
        signal.throwIfAborted();
      }
    } finally {
      packed.destroy();
    }
    shown();
  }
}

/** A line of a country's ready base; the first is the manifest of the one format of the packages. */
export function importNationalLine(line: string, result: CaseLawImportResult, base: (country: string) => NationalLawStore | null): void {
  const entry = ((): { format?: unknown; national?: { country?: unknown } } | null => {
    try {
      return JSON.parse(line) as { format?: unknown };
    } catch {
      return null;
    }
  })();
  if (result.format === null) {
    if (entry?.format !== CASE_LAW_PACKAGE_FORMAT) throw new Error("CASE_LAW_PACKAGE_FORMAT_UNKNOWN");
    result.format = CASE_LAW_PACKAGE_FORMAT;
    return;
  }
  const country = text(entry?.national?.country);
  const outcome = (/^[A-Z]{2}$/u.test(country) ? base(country)?.importEntry(entry!.national) : null) ?? "invalid";
  if (outcome === "repaired") result.repaired = (result.repaired ?? 0) + 1;
  result[outcome === "repaired" ? "imported" : outcome] += 1;
  if (outcome === "imported" || outcome === "repaired") result.sources[country] = (result.sources[country] ?? 0) + 1;
}

let shared: PublishedBases | null = null;
export const publishedBases = (options?: Options): PublishedBases | null => (options ? (shared ??= new PublishedBases(options)) : shared);
