// The administrative courts' whole base from the file NSA publishes itself (notice of 2026-12-23:
// https://baza-orzeczenia.nsa.gov.pl/, the full file once a month, additions once a week). It
// replaces what was read before (an open copy and the search service's pages, one ruling at a
// time); afterwards only the weekly additions are read (user 2026-12-26: "zrób kompletną podmianę
// z NSA i później dopisywanie przyrostowo").
//
// The file is a .tgz of small .jsonl.gz parts in no order. A ruling's row has no signature: it is
// in the row of its case, joined by "sprawa", in any other part. So the file is read twice: the
// cases first (kept in a small database beside the file, the additions refer to them), then the
// rulings. The rows do not hold the address of the ruling's page: it is taken over from the ruling
// held before, when their texts agree.
//
// Reuse terms (BIP NSA): free, with the source and the day of download given.
import fs from "node:fs";
import path from "node:path";
import { createGunzip, gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import { freeBytesAt } from "./case-law-copies.js";
import { streamInThread } from "./file-stream-thread.js";
import type { CaseLawCard, CaseLawDatabase } from "./case-law-db.js";

export const NSA_FILES = "https://baza-orzeczenia.nsa.gov.pl/";
const CBOSA_SEARCH_PAGE = "https://orzeczenia.nsa.gov.pl/cbo/query";
/** The download is written to the disk, and its place saved, in pieces of this size. */
const CHUNK = 8 * 1024 * 1024;
/** The last place the service takes up a broken download from. */
export const RESUME_LIMIT = 590_000_000;
/** A stream silent for this long is broken off. */
const SILENT_MS = 90_000;
const IDLE_TRIES = 3;
/** The pause after them, in which the pages are read. */
const IDLE_PAUSE_MS = 3_600_000;
/** Free space kept for the base beside the file itself. */
const FREE_MARGIN = 20 * 1024 ** 3;
/** Parts read for one unit of the run's budget (a part holds 100 rows). */
const PARTS_PER_REQUEST = 10;
/** The rulings held before are removed as a whole only when the file covers at least this share of them. */
const COVERED = 0.9;
const STATE = "CBOSA:NSA";

export type NsaFile = { name: string; size: number; date: string; full: boolean };
export type NsaState = {
  file: NsaFile | null;
  etag: string | null;
  bytes: number;
  downloadedAt: string | null;
  step: "DOWNLOAD" | "CASES" | "RULINGS" | "SWEEP";
  /** The next part of the archive to read in this step. */
  part: number;
  rulings: number;
  replaced: number;
  /** The date of the last file read to its end; null before the first full one. */
  through: string | null;
  completedAt: string | null;
  /** Streams in a row that brought nothing new, and when the next one is due after too many. */
  idle?: number;
  retryAt?: string | null;
  /** When the last bytes came, and what broke the last stream. */
  movedAt?: string;
  broken?: { at: string; error: string } | null;
  /** Set when the file held too little to take the place of the base (kept as it was). */
  keptOld?: number;
};

type Card = Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">;
type CaseRow = { sprawa: string; sygnatura: string; sad?: string; data_wplywu?: string; symbole?: string; przedmioty?: string; rodzaj_organu?: string; sygn_powiazane?: string };
type RulingRow = { id: string; sections: Record<string, string | null>; metadata: Record<string, unknown> };

/** What the import needs of the run (SyncContext). */
export type NsaContext = {
  db: CaseLawDatabase;
  requests: number;
  lastActivity: number;
  readonly open: boolean;
  readonly halted?: boolean;
  /** The run gives its place up at the next occasion: no new stream is opened. */
  readonly turnOver?: boolean;
  wanted?(): boolean;
  now(): Date;
  get(url: string, init?: RequestInit): Promise<Response | null>;
  store(card: Card, text: string | null): boolean;
  /** The file is read in a thread of its own (the application's real network). */
  ownThread?: boolean;
};

const EMPTY: NsaState = { file: null, etag: null, bytes: 0, downloadedAt: null, step: "DOWNLOAD", part: 0, rulings: 0, replaced: 0, through: null, completedAt: null };
export const nsaState = (db: CaseLawDatabase): NsaState | null => db.state<NsaState>(STATE);

/** The files of the page's listing, oldest first; a full base by its name, any other archive is an addition. */
export function nsaFiles(html: string): NsaFile[] {
  return [...html.matchAll(/<a href="([^"]+\.tgz)">[^<]*<\/a>\s+\S+\s+\S+\s+(\d+)/gu)]
    .flatMap((match) => {
      const name = decodeURIComponent(match[1]!);
      const date = /\d{4}-\d{2}-\d{2}/u.exec(name)?.[0];
      return date && !/[/\\]/u.test(name) ? [{ name, size: Number(match[2]), date, full: /pe[łl]na/iu.test(name.normalize("NFC")) }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || Number(b.full) - Number(a.full));
}

/**
 * The next file to read: the newest full base first; then each addition after what is held. A new
 * full base is read again only when additions are missing (the application was off for longer than
 * they are published).
 */
export function nextNsaFile(files: NsaFile[], through: string | null): NsaFile | null {
  const full = files.filter((file) => file.full).at(-1) ?? null;
  if (!through) return full;
  const addition = files.find((file) => !file.full && file.date > through) ?? null;
  const days = (date: string) => (Date.parse(date) - Date.parse(through)) / 86_400_000;
  if (full && full.date > through && (!addition || days(addition.date) > 8) && days(full.date) > 8) return full;
  return addition;
}

/** The parts of a .tgz one after another. */
export async function* tarParts(file: string): AsyncGenerator<Buffer> {
  const source = fs.createReadStream(file);
  const stream = source.pipe(createGunzip());
  source.on("error", (error) => stream.destroy(error));
  let held: Buffer[] = [];
  let size = 0;
  const chunks = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const take = async (bytes: number): Promise<Buffer | null> => {
    while (size < bytes) {
      const next = await chunks.next();
      if (next.done) return null;
      held.push(next.value);
      size += next.value.length;
    }
    const all = held.length === 1 ? held[0]! : Buffer.concat(held);
    held = [all.subarray(bytes)];
    size -= bytes;
    return all.subarray(0, bytes);
  };
  try {
    for (;;) {
      const head = await take(512);
      if (!head) throw new Error("NSA_FILE_TRUNCATED");
      if (head.every((byte) => byte === 0)) return;
      const bytes = Number.parseInt(head.toString("latin1", 124, 136).replace(/[\0 ]+/gu, ""), 8) || 0;
      const body = await take(Math.ceil(bytes / 512) * 512);
      if (!body) throw new Error("NSA_FILE_TRUNCATED");
      const type = String.fromCharCode(head[156]!);
      const name = head.toString("utf8", 0, 100).replace(/\0.*$/su, "");
      if ((type === "0" || type === "\0") && name.endsWith(".gz")) yield body.subarray(0, bytes);
    }
  } finally {
    source.destroy();
    stream.destroy();
  }
}

// The archive opens from its beginning only: the reader is kept between the runs of one process.
let reader: { file: string; next: number; parts: AsyncGenerator<Buffer> } | null = null;
async function closeReader(): Promise<void> {
  const parts = reader?.parts;
  reader = null;
  await parts?.return(undefined);
}
async function partAt(ctx: NsaContext, file: string, index: number): Promise<Buffer | null> {
  if (!reader || reader.file !== file || reader.next > index) {
    await closeReader();
    reader = { file, next: 0, parts: tarParts(file) };
  }
  for (;;) {
    const part = await reader.parts.next();
    ctx.lastActivity = Date.now();
    if (part.done) {
      await closeReader();
      return null;
    }
    reader.next += 1;
    if (reader.next > index) return part.value;
  }
}

const list = (value: unknown): string[] => (typeof value === "string" ? value.split("~").map((item) => item.trim()).filter(Boolean) : []);
const paragraphs = (value: unknown): string => list(value).join("\n");

/** The card and the text of a ruling, laid out as its page at CBOSA (sentence, reasoning, dissent). */
export function nsaRuling(row: RulingRow, matter: CaseRow): { card: Card; text: string | null } {
  const meta = row.metadata;
  const bases = list(meta.przepisy).map((entry) => {
    const [journal, provision, title] = entry.split("^").map((item) => item.trim());
    return { short: [journal, provision].filter(Boolean).join(" "), full: [journal, title, provision].filter(Boolean).join("; ") };
  });
  const outcome = String(meta.tresc_wyniku ?? "").trim();
  const part = (title: string, value: unknown) => (paragraphs(value) ? `${title}\n${paragraphs(value)}` : "");
  const body = [part("TEZY", row.sections.tezy), part("SENTENCJA", row.sections.sentencja), part("UZASADNIENIE", row.sections.uzasadnienie), part("ZDANIE ODRĘBNE", row.sections.odrebne)].filter(Boolean);
  // After the reasoning: the related case stands in the text to be found by, not where the judgment under appeal is named.
  const notes = [
    outcome ? `Treść wyniku: ${outcome}` : "",
    list(meta.sedziowie).length ? `Sędziowie: ${list(meta.sedziowie).join(", ")}` : "",
    list(matter.symbole).length ? `Symbol z opisem: ${list(matter.symbole).join("; ")}` : "",
    matter.rodzaj_organu ? `Skarżony organ: ${matter.rodzaj_organu}` : "",
    bases.length ? `Powołane przepisy: ${bases.map((base) => base.full).join(" | ")}` : "",
    list(meta.publikacje).length ? `Publikacja: ${list(meta.publikacje).join("; ")}` : "",
    list(meta.glosy).length ? `Glosy: ${list(meta.glosy).join("; ")}` : "",
    list(matter.sygn_powiazane).length ? `Sygn. powiązane: ${list(matter.sygn_powiazane).join(", ")}` : ""
  ].filter(Boolean);
  const court = String(meta.sad ?? matter.sad ?? "").trim();
  return {
    card: {
      source: "CBOSA", sourceId: String(meta.numer), court, courtType: "ADMINISTRATIVE", division: null, signatures: [matter.sygnatura.trim()],
      date: /^\d{4}-\d{2}-\d{2}/u.exec(String(meta.data_orzeczenia ?? ""))?.[0] ?? null, kind: String(meta.rodzaj_orzeczenia ?? "").trim() || null,
      judges: list(meta.sedziowie).map((judge) => judge.replace(/\s*\/[^/]*\//gu, "").trim()), keywords: [...new Set([...list(meta.hasla), ...list(matter.przedmioty)])],
      legalBases: bases.map((base) => base.short), summary: paragraphs(row.sections.tezy) || null, url: CBOSA_SEARCH_PAGE, modified: null
    },
    text: body.length ? [`${matter.sygnatura.trim()} - ${String(meta.rodzaj_orzeczenia ?? "Orzeczenie")} ${court} z ${String(meta.data_orzeczenia ?? "")}`, ...body, notes.join("\n")].filter(Boolean).join("\n\n") : null
  };
}

function casesAt(directory: string): DatabaseSync {
  const db = new DatabaseSync(path.join(directory, "sprawy.sqlite"));
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS cases (sprawa TEXT PRIMARY KEY, row TEXT NOT NULL) WITHOUT ROWID; CREATE TABLE IF NOT EXISTS unjoined (id TEXT PRIMARY KEY, sprawa TEXT NOT NULL, row TEXT NOT NULL) WITHOUT ROWID;");
  return db;
}

const letters = (text: string): string => text.normalize("NFKC").toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, "");
/** One text, of the ruling's own words: two passages found whole answer for most of the two million, the rest are compared in full. */
function sameRuling(own: string, text: string, held: string): boolean {
  const words = letters(own);
  if (words.length >= 1_000) {
    const page = letters(held);
    if ([0.35, 0.7].every((place) => page.includes(words.slice(Math.floor(words.length * place), Math.floor(words.length * place) + 200)))) return true;
  }
  return textAgreement(text, held).contain >= SAME_DOCUMENT_CONTAIN;
}

/** Stores a ruling in the place of the page read before: its address and its finality are kept. */
function storeRuling(ctx: NsaContext, row: RulingRow, matter: CaseRow): number {
  const { card, text } = nsaRuling(row, matter);
  let replaced = 0;
  if (card.date) {
    const held = ctx.db.primaryOf("CBOSA", card.signatures[0]!, card.date).filter((item) => (item.card.kind ?? "").toLowerCase() === (card.kind ?? "").toLowerCase());
    const before = held.find((item) => item.card.sourceId === card.sourceId)
      ?? held.find((item) => !item.card.sourceId.includes("-") && text !== null && item.text !== null && sameRuling(paragraphs(row.sections.uzasadnienie) || paragraphs(row.sections.sentencja), text, item.text));
    if (before) {
      card.url = before.card.url ?? card.url;
      if (before.card.keywords.includes("orzeczenie prawomocne")) card.keywords = ["orzeczenie prawomocne", ...card.keywords];
    }
    ctx.store(card, text);
    if (before && before.card.sourceId !== card.sourceId && ctx.db.holds("CBOSA", card.sourceId)) replaced = ctx.db.removeDocument(before.card.id) ? 1 : 0;
  } else ctx.store(card, text);
  return replaced;
}

/**
 * The file in one stream, from its beginning or from what is held. The firewall in front of the
 * service answers HTTP 500 ("Strona została zablokowana") to a range that begins at 600 000 000 or
 * later, so the download in pieces stood at 6% for good (user 2026-12-29); the plain stream of the
 * whole file passes. After a break beyond that place the stream begins at RESUME_LIMIT and the bytes
 * held already are passed over.
 */
async function download(ctx: NsaContext, state: NsaState, target: string, save: (next: NsaState) => void): Promise<NsaState> {
  const file = state.file!;
  if (state.retryAt && ctx.now().toISOString() < state.retryAt) return state;
  // The part on the disk decides (a stop between the write and the state).
  let bytes = fs.existsSync(target) ? fs.statSync(target).size : 0;
  if (bytes >= file.size) return { ...state, bytes, step: "CASES", part: 0, downloadedAt: ctx.now().toISOString() };
  if (!ctx.open) return state;
  const start = bytes;
  const from = Math.min(bytes, RESUME_LIMIT);
  const stop = new AbortController();
  let silent = setTimeout(() => stop.abort(), SILENT_MS);
  let held: Buffer[] = [];
  let waiting = 0;
  const write = () => {
    if (!waiting) return;
    fs.appendFileSync(target, Buffer.concat(held));
    bytes += waiting;
    held = [];
    waiting = 0;
    state = { ...state, bytes, movedAt: ctx.now().toISOString() };
    save(state);
  };
  const renewed = () => {
    fs.rmSync(target, { force: true });
    save({ ...EMPTY, through: state.through, completedAt: state.completedAt });
    return new Error("NSA_FILE_CHANGED: plik na serwerze zmienił się w trakcie pobierania; pobieranie zacznie się od nowa");
  };
  try {
    if (ctx.ownThread) {
      clearTimeout(silent);
      // The listing first: the source's pause and its certificate chain are settled on this thread.
      await ctx.get(NSA_FILES);
      const end = await streamInThread(
        { url: new URL(encodeURIComponent(file.name), NSA_FILES).toString(), headers: {}, target, from, held: bytes, size: file.size, etag: state.etag, silentMs: SILENT_MS, chunk: CHUNK },
        () => !ctx.halted && ctx.wanted?.() !== false,
        (written) => {
          ctx.lastActivity = Date.now();
          if (written === null) return;
          bytes = written;
          state = { ...state, bytes, movedAt: ctx.now().toISOString() };
          save(state);
        }
      );
      if (end.changed) throw renewed();
      bytes = end.bytes;
      state = { ...state, bytes, etag: end.etag ?? state.etag };
      if (end.error) throw end.error;
      save(state);
    } else {
      const reply = await ctx.get(new URL(encodeURIComponent(file.name), NSA_FILES).toString(), { headers: { range: `bytes=${from}-`, "accept-encoding": "identity" }, signal: stop.signal });
      const range = /bytes (\d+)-\d+\/(\d+)/u.exec(reply?.headers.get("content-range") ?? "");
      const etag = reply?.headers.get("etag") ?? null;
      if (!reply?.body || reply.status !== 206 || !range || Number(range[1]) !== from) throw new Error("NSA_FILE_RANGE: serwer nie oddał żądanej części pliku");
      // Another file under the same name: what was read is not its beginning.
      if (Number(range[2]) !== file.size || (state.etag && etag && etag !== state.etag)) {
        stop.abort();
        throw renewed();
      }
      state = { ...state, etag: etag ?? state.etag };
      let pass = bytes - from;
      for await (const piece of reply.body as unknown as AsyncIterable<Uint8Array>) {
        ctx.lastActivity = Date.now();
        clearTimeout(silent);
        silent = setTimeout(() => stop.abort(), SILENT_MS);
        if (ctx.halted || ctx.wanted?.() === false) break;
        const fresh = piece.subarray(Math.min(pass, piece.length));
        pass -= piece.length - fresh.length;
        if (!fresh.length) continue;
        held.push(Buffer.from(fresh));
        waiting += fresh.length;
        if (waiting >= CHUNK) write();
      }
      write();
    }
  } catch (error) {
    if (state.file && nsaState(ctx.db)?.file) {
      write();
      // Three streams in a row that brought nothing new: a pause, not the same gigabytes every few minutes.
      const idle = bytes > start ? 0 : (state.idle ?? 0) + 1;
      const cause = (error as { cause?: { code?: string } } | null)?.cause?.code;
      const text = stop.signal.aborted ? "serwer przestał wysyłać plik" : `${error instanceof Error ? error.message : String(error)}${cause ? ` (${cause})` : ""}`;
      save({ ...state, idle: idle % IDLE_TRIES, retryAt: idle >= IDLE_TRIES ? new Date(ctx.now().getTime() + IDLE_PAUSE_MS).toISOString() : null, broken: { at: ctx.now().toISOString(), error: text.slice(0, 120) } });
    }
    throw error;
  } finally {
    clearTimeout(silent);
    stop.abort();
  }
  state = { ...state, idle: 0, retryAt: null, broken: null };
  return bytes >= file.size ? { ...state, bytes, step: "CASES", part: 0, downloadedAt: ctx.now().toISOString() } : state;
}

/**
 * One run of the import, continued where the last one stopped. False when it has not begun and
 * cannot (no file, no room on the disk): the base is then read as before.
 */
export async function runNsaFile(ctx: NsaContext, freeBytes: () => number | null = () => freeBytesAt(ctx.db.directory)): Promise<boolean> {
  let state = nsaState(ctx.db) ?? EMPTY;
  const directory = path.join(ctx.db.directory, "nsa");
  const save = (next: NsaState) => { state = next; ctx.db.saveState(STATE, next); };
  if (!state.file) {
    let next: NsaFile | null = null;
    try {
      next = nextNsaFile(nsaFiles((await (await ctx.get(NSA_FILES))?.text()) ?? ""), state.through);
    } catch (error) {
      if (state.through) throw error;
      return false;
    }
    if (!next) return state.through !== null;
    const free = freeBytes();
    if (free !== null && free < next.size + FREE_MARGIN) {
      if (state.through) throw new Error("NSA_DISK: za mało miejsca na dysku bazy na plik z nowymi orzeczeniami");
      return false;
    }
    fs.rmSync(path.join(directory, "baza.tgz"), { force: true });
    save({ ...EMPTY, file: next, through: state.through, completedAt: state.completedAt });
  }
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, "baza.tgz");
  // The base moved to another disk without the file: it is downloaded again.
  if (state.step !== "DOWNLOAD" && state.step !== "SWEEP" && !fs.existsSync(target)) save({ ...state, step: "DOWNLOAD", part: 0, bytes: 0, etag: null, rulings: 0 });
  if (state.step === "DOWNLOAD") {
    for (;;) {
      const before = fs.existsSync(target) ? fs.statSync(target).size : 0;
      try {
        save(await download(ctx, state, target, save));
        break;
      } catch (error) {
        // A break after new bytes: the next stream at once, in the same run.
        const grown = nsaState(ctx.db)?.file && fs.existsSync(target) && fs.statSync(target).size > before;
        if (!grown || !ctx.open || ctx.wanted?.() === false) throw error;
        await new Promise((resolve) => setTimeout(resolve, Number(process.env.LEX_SYNC_RETRY_MS ?? 5_000)));
      }
    }
    // Waiting for its next try: before the first whole file the pages are read meanwhile.
    if (state.step === "DOWNLOAD" && state.retryAt) return state.through !== null;
  }
  if (state.step === "CASES" || state.step === "RULINGS") {
    const cases = casesAt(directory);
    try {
      const find = cases.prepare("SELECT row FROM cases WHERE sprawa = ?");
      const keep = cases.prepare("INSERT OR REPLACE INTO cases (sprawa, row) VALUES (?, ?)");
      while (ctx.open && (state.step === "CASES" || state.step === "RULINGS")) {
        ctx.requests += 1;
        const reading = state.step;
        let { part, rulings, replaced } = state;
        let ended = false;
        for (let count = 0; count < PARTS_PER_REQUEST && !ended; count += 1) {
          const data = await partAt(ctx, target, part);
          if (!data) { ended = true; break; }
          cases.exec("BEGIN");
          for (const line of gunzipSync(data).toString("utf8").split("\n")) {
            if (!line.trim()) continue;
            const row = JSON.parse(line) as CaseRow | RulingRow;
            if (!("sections" in row)) {
              if (reading === "CASES" && row.sprawa && row.sygnatura?.trim()) keep.run(row.sprawa, line);
              continue;
            }
            if (reading === "CASES") continue;
            const matter = find.get(String(row.metadata.sprawa)) as { row: string } | undefined;
            if (matter) replaced += storeRuling(ctx, row, JSON.parse(matter.row) as CaseRow);
            else cases.prepare("INSERT OR REPLACE INTO unjoined (id, sprawa, row) VALUES (?, ?, ?)").run(row.id, String(row.metadata.sprawa), line);
            rulings += 1;
          }
          cases.exec("COMMIT");
          part += 1;
          ctx.lastActivity = Date.now();
        }
        if (!ended) save({ ...state, part, rulings, replaced });
        else if (reading === "CASES") save({ ...state, step: "RULINGS", part: 0 });
        else {
          // Rulings whose case came in a later file.
          for (const { id, row, matter } of cases.prepare("SELECT u.id AS id, u.row AS row, c.row AS matter FROM unjoined u JOIN cases c ON c.sprawa = u.sprawa").all() as Array<{ id: string; row: string; matter: string }>) {
            replaced += storeRuling(ctx, JSON.parse(row) as RulingRow, JSON.parse(matter) as CaseRow);
            cases.prepare("DELETE FROM unjoined WHERE id = ?").run(id);
          }
          save({ ...state, step: "SWEEP", part: 0, rulings, replaced });
        }
      }
    } finally {
      if (cases.isTransaction) cases.exec("ROLLBACK");
      cases.close();
    }
  }
  if (state.step === "SWEEP") {
    fs.rmSync(target, { force: true });
    // The pages read before that the whole base does not hold; a file with too little of them replaces nothing.
    if (state.file!.full && state.keptOld === undefined) {
      const left = ctx.db.pageCount("CBOSA");
      if (left > 0 && state.replaced < (state.replaced + left) * COVERED) save({ ...state, keptOld: left });
    }
    if (state.file!.full && !state.keptOld) {
      while (ctx.open) {
        const ids = ctx.db.pageIds("CBOSA", 200);
        if (!ids.length) break;
        ctx.requests += 1;
        for (const id of ids) ctx.db.removeDocument(id);
        ctx.lastActivity = Date.now();
      }
      if (ctx.db.pageIds("CBOSA", 1).length) return true;
    }
    save({ ...EMPTY, through: state.file!.date, completedAt: ctx.now().toISOString(), downloadedAt: state.downloadedAt, rulings: state.rulings, ...(state.keptOld ? { keptOld: state.keptOld } : {}) });
  }
  return true;
}

const gigabytes = (bytes: number): string => (bytes / 1e9).toFixed(2).replace(".", ",");
const local = (at: string): string => new Date(at).toLocaleString("sv-SE").slice(0, 16);

/** The state as text for the settings window; null before the import has begun. */
export function nsaProgress(db: CaseLawDatabase): string | null {
  const state = nsaState(db);
  if (!state || (!state.file && !state.through)) return null;
  const source = "źródło: Centralna Baza Orzeczeń Sądów Administracyjnych, NSA (plik do pobrania)";
  const file = state.file;
  const kept = state.keptOld ? `; pozostawiono ${state.keptOld} wcześniejszych orzeczeń, których plik nie objął` : "";
  if (!file) return `pobrane w całości (stan pliku NSA: ${state.through}, pobrano ${state.downloadedAt?.slice(0, 10) ?? "?"}); dociąganie nowych z przyrostów tygodniowych${kept}; ${source}`;
  const what = file.full ? "podmiana bazy na plik NSA" : "przyrost NSA";
  const at = {
    DOWNLOAD: `pobrano ${gigabytes(state.bytes)} z ${gigabytes(file.size)} GB (${Math.floor((state.bytes / file.size) * 100)}%)`
      + (state.movedAt ? `, ostatni przyrost ${local(state.movedAt)}` : "")
      + (state.broken ? `; połączenie przerwane ${local(state.broken.at)} (${state.broken.error}), ${state.retryAt ? `ponowienie po ${local(state.retryAt)}, do tego czasu czytane są strony CBOSA` : "pobieranie wznawia się od tego miejsca"}` : ""),
    CASES: `odczyt spisu spraw, część ${state.part}`,
    RULINGS: `wczytano ${state.rulings} orzeczeń`,
    SWEEP: "usuwanie wcześniejszych wpisów"
  }[state.step];
  return `${state.through ? "pobrane w całości; " : ""}pełne pobieranie: ${what} z ${file.date}, ${at}; ${source}`;
}
