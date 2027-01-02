import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WorkerStartBackoff } from "./json-line-worker.js";
import type {
  NamedEntityRecognizer,
  PiiSpan
} from "./pseudonymizer.js";

export type LocalStanzaOptions = {
  python?: string;
  workerPath?: string;
  timeoutMs?: number;
  // false: one worker process per text (model loaded every time, ~8-10 s on CPU).
  persistent?: boolean;
  // A checked text once the model is loaded.
  requestTimeoutMs?: number;
};

type WorkerSpan = {
  start: number;
  end: number;
  value: string;
  confidence?: number;
};

function defaultWorkerPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(
    here,
    "../../../privacy/stanza_ner_worker.py"
  );
}

// The same text is checked several times in one turn (message, its history pass,
// auxiliary text): the answer of the same model for the same text is reused.
const CACHE_ENTRIES = 32;
// Parts of a long text (a thread's history): each turn adds to the end, so the parts before it
// come out the same and are not recognized again (X P 19/26 test, 2026-12-22: a "tak" after
// eleven checkpoint reports ran the whole history through Stanza, over 20 minutes per turn).
const PART_CACHE_ENTRIES = 8_192;

/**
 * Stanza NER (Polish persons) in a Python worker. By default the worker stays alive
 * and keeps the model loaded: loading it costs ~8-10 s on CPU, a checked text after
 * that well under a second. A worker that cannot start falls back to one process per
 * text, as before; the result is the same model's either way.
 */
export class LocalStanzaNamedEntityRecognizer
implements NamedEntityRecognizer {
  private readonly python: string;
  private readonly workerPath: string;
  private readonly timeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly persistent: boolean;
  private readonly backoff = new WorkerStartBackoff();
  private worker: {
    child: ChildProcessWithoutNullStreams;
    ready: Promise<void>;
    pending: Map<number, { resolve: (spans: WorkerSpan[]) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>;
  } | null = null;
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly cache = new Map<string, WorkerSpan[]>();
  private readonly partCache = new Map<string, WorkerSpan[]>();
  // Paragraphs being read now (null: that reading failed): the same one asked for meanwhile waits for it.
  private readonly partPending = new Map<string, Promise<WorkerSpan[] | null>>();

  constructor(options: LocalStanzaOptions = {}) {
    this.python =
      options.python ??
      process.env.LEX_NER_PYTHON ??
      "python3";
    this.workerPath =
      options.workerPath ??
      process.env.LEX_NER_WORKER ??
      defaultWorkerPath();
    this.timeoutMs =
      options.timeoutMs ?? 10 * 60 * 1000;
    this.requestTimeoutMs =
      options.requestTimeoutMs ?? 2 * 60 * 1000;
    this.persistent =
      options.persistent ?? process.env.LEX_NER_PERSISTENT !== "0";
  }

  /** Loads the model in the background (server start), so no message waits for it. */
  warmUp(): void {
    if (!this.persistent) return;
    void this.recognize("Jan Kowalski").catch(() => undefined);
  }

  close(): void {
    this.worker?.child.kill();
    this.worker = null;
  }

  async recognize(text: string): Promise<PiiSpan[]> {
    if (!text.trim()) return [];
    const key = createHash("sha256").update(text).digest("hex");
    let spans = this.cache.get(key);
    // The application adds its own verification marks to the answer after the model wrote it; read with them, every
    // marked paragraph was read a second time at the start of the next step.
    const plain = spans ? null : withoutOwnMarks(text);
    if (spans) {
      this.cache.delete(key);
      this.cache.set(key, spans);
    } else {
      spans = plain ? plain.back(await this.inParts(plain.text)) : await this.inParts(text);
      this.cache.set(key, spans);
      while (this.cache.size > CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
    }
    return spans
      .filter(
        (span) =>
          Number.isInteger(span.start) &&
          Number.isInteger(span.end) &&
          span.start >= 0 &&
          span.end > span.start &&
          text.slice(span.start, span.end) === span.value
      )
      .map((span) => ({
        start: span.start,
        end: span.end,
        kind: "PERSON" as const,
        value: span.value,
        ...(span.confidence !== undefined
          ? { confidence: span.confidence }
          : {})
      }));
  }

  // A long document in parts (2026-11-21, another user's computer: one request with the whole
  // document ran past the time limit under load and every name Stanza would have found was lost).
  // Each part has its own time limit; a part that does not finish is tried once more on a fresh
  // worker; what the other parts found is kept, and the gap is reported (PartialRecognitionError).
  private async inParts(text: string): Promise<WorkerSpan[]> {
    const spans: WorkerSpan[] = [];
    const paragraphs = stanzaParagraphs(text).map((part) => ({ ...part, key: createHash("sha256").update(part.text).digest("hex") }));
    const known = new Map<string, WorkerSpan[]>();
    const missing = new Map<string, string>();
    // The next message starting while the answer before it is still read ahead: 25-37 s of each step (2026-12-25).
    for (const { key } of paragraphs) {
      if (this.partCache.has(key)) continue;
      const found = await this.partPending.get(key);
      if (found) known.set(key, found);
    }
    for (const { key, text: value } of paragraphs) {
      const cached = this.partCache.get(key);
      if (cached) {
        this.partCache.delete(key);
        this.partCache.set(key, cached);
        known.set(key, cached);
      } else if (!known.has(key)) missing.set(key, value);
    }
    const settle = new Map<string, (found: WorkerSpan[] | null) => void>();
    for (const key of missing.keys()) this.partPending.set(key, new Promise((resolve) => settle.set(key, resolve)));
    const done = (key: string, found: WorkerSpan[] | null) => {
      settle.get(key)!(found);
      this.partPending.delete(key);
    };
    for (const value of missing.values()) stanzaCharactersRead += value.length;
    const batches = paragraphBatches([...missing].map(([key, value]) => ({ key, text: value })));
    let failed = 0;
    let lastError: unknown = null;
    for (const batch of batches) {
      let found: WorkerSpan[] | null = null;
      const asked = batch.map((item) => item.text).join(PARAGRAPH_BREAK);
      for (let attempt = 0; attempt < 2 && !found; attempt += 1) {
        try {
          found = this.persistent && this.backoff.usable() ? await this.viaWorker(asked) : await this.oneShot(asked);
        } catch (error) {
          lastError = error;
          // Only a part that ran out of time is tried again (a crash would only crash again).
          if (!/timeout/iu.test(error instanceof Error ? error.message : String(error))) break;
        }
      }
      if (!found) {
        failed += 1;
        for (const item of batch) done(item.key, null);
        continue;
      }
      let start = 0;
      for (const item of batch) {
        const end = start + item.text.length;
        const own = found
          .filter((span) => span.start >= start && span.end <= end)
          .map((span) => ({ ...span, start: span.start - start, end: span.end - start }));
        known.set(item.key, own);
        this.partCache.set(item.key, own);
        done(item.key, own);
        start = end + PARAGRAPH_BREAK.length;
      }
      while (this.partCache.size > PART_CACHE_ENTRIES) this.partCache.delete(this.partCache.keys().next().value!);
    }
    for (const part of paragraphs) {
      for (const span of known.get(part.key) ?? []) spans.push({ ...span, start: span.start + part.start, end: span.end + part.start });
    }
    if (failed && failed === batches.length && !spans.length) throw lastError instanceof Error ? lastError : new Error(String(lastError));
    if (failed) throw new PartialRecognitionError(`TIMEOUT_PARTIAL: ${failed} z ${batches.length} części tekstu bez odpowiedzi (${lastError instanceof Error ? lastError.message : String(lastError)})`, spans.filter((span) => text.slice(span.start, span.end) === span.value).map((span) => ({ start: span.start, end: span.end, kind: "PERSON" as const, value: span.value, ...(span.confidence !== undefined ? { confidence: span.confidence } : {}) })));
    return spans;
  }

  // One text at a time through the long-running worker.
  private viaWorker(text: string): Promise<WorkerSpan[]> {
    const run = this.queue.then(async () => {
      try {
        const worker = this.startWorker();
        await worker.ready;
        const spans = await this.ask(worker, text);
        this.backoff.started();
        return spans;
      } catch (error) {
        // A worker that cannot start (no "--serve" support, a slow first model load) is not
        // retried on every message: one process per text for a while, then the worker again.
        if (error instanceof WorkerStartError) {
          this.backoff.failed();
          process.stderr.write(`LOCAL_STANZA_PERSISTENT_UNAVAILABLE:${error.message.slice(0, 300)}\n`);
          return this.oneShot(text);
        }
        throw error;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private startWorker(): NonNullable<LocalStanzaNamedEntityRecognizer["worker"]> {
    if (this.worker) return this.worker;
    const child = spawn(this.python, [this.workerPath, "--serve"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, PYTHONUNBUFFERED: "1" }
    });
    const pending: NonNullable<LocalStanzaNamedEntityRecognizer["worker"]>["pending"] = new Map();
    let stderr = "";
    let buffered = "";
    let markReady!: () => void;
    let failStart!: (error: Error) => void;
    let started = false;
    const ready = new Promise<void>((resolve, reject) => {
      markReady = resolve;
      failStart = reject;
    });
    const startTimer = setTimeout(() => {
      failStart(new WorkerStartError("Local Stanza NER worker did not load the model in time."));
      child.kill("SIGKILL");
    }, this.timeoutMs);
    const fail = (error: Error) => {
      clearTimeout(startTimer);
      if (this.worker?.child === child) this.worker = null;
      if (!started) failStart(new WorkerStartError(error.message));
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(error);
      }
      pending.clear();
    };
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-32_000);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      buffered += chunk.toString("utf8");
      let newline = buffered.indexOf("\n");
      while (newline >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        newline = buffered.indexOf("\n");
        if (!line) continue;
        let message: { ready?: boolean; id?: number; spans?: WorkerSpan[]; error?: string };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          continue;
        }
        if (message.ready) {
          started = true;
          clearTimeout(startTimer);
          markReady();
          continue;
        }
        const entry = message.id !== undefined ? pending.get(message.id) : undefined;
        if (!entry) continue;
        pending.delete(message.id!);
        clearTimeout(entry.timer);
        if (message.error !== undefined) entry.reject(new Error(`Local Stanza NER worker failed: ${message.error}`));
        else entry.resolve(Array.isArray(message.spans) ? message.spans : []);
      }
    });
    child.once("error", (error) => fail(error));
    // A write to a worker that has just died (EPIPE) is that worker's failure, not the process's:
    // unhandled, it stopped the whole runtime mid-turn (live).
    child.stdin.on("error", (error) => fail(error));
    child.once("exit", (code) => fail(new Error(`Local Stanza NER worker exited with code ${code}: ${stderr.trim().slice(-2_000)}`)));
    this.worker = { child, ready, pending };
    return this.worker;
  }

  private ask(worker: NonNullable<LocalStanzaNamedEntityRecognizer["worker"]>, text: string): Promise<WorkerSpan[]> {
    const id = this.nextId++;
    return new Promise<WorkerSpan[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.pending.delete(id);
        // A stuck worker is replaced by a fresh one at the next text.
        worker.child.kill("SIGKILL");
        reject(new Error("Local Stanza NER worker exceeded the configured timeout."));
      }, this.requestTimeoutMs);
      worker.pending.set(id, { resolve, reject, timer });
      worker.child.stdin.write(JSON.stringify({ id, text }) + "\n");
    });
  }

  // The recognizer that fails on the text's own process too (a model the installed torch refuses): every
  // text of a turn started Python again only to fail, 36 s before one step (measured 2026-12-25). After two
  // failures in a row it is reported at once for a while, then tried again.
  private oneShotFailures = 0;
  private oneShotRetryAt = 0;
  private oneShotReason = "";

  private async oneShot(text: string): Promise<WorkerSpan[]> {
    if (this.oneShotFailures >= 2 && Date.now() < this.oneShotRetryAt) throw new Error(this.oneShotReason);
    try {
      const spans = await this.oneProcess(text);
      this.oneShotFailures = 0;
      return spans;
    } catch (error) {
      this.oneShotFailures += 1;
      this.oneShotRetryAt = Date.now() + ONE_SHOT_PAUSE_MS;
      this.oneShotReason = error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private async oneProcess(text: string): Promise<WorkerSpan[]> {
    const tempRoot = await mkdtemp(
      path.join(os.tmpdir(), "lex-stanza-ner-")
    );
    const input = path.join(tempRoot, "input.txt");
    const output = path.join(tempRoot, "result.json");

    try {
      await writeFile(input, text, "utf8");
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          this.python,
          [
            this.workerPath,
            "--input",
            input,
            "--output",
            output
          ],
          {
            stdio: ["ignore", "ignore", "pipe"],
            env: {
              ...process.env,
              PYTHONUNBUFFERED: "1"
            }
          }
        );
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(
            new Error(
              "Local Stanza NER worker exceeded the configured timeout."
            )
          );
        }, this.timeoutMs);

        child.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString("utf8");
          if (stderr.length > 32_000) {
            stderr = stderr.slice(-32_000);
          }
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.once("exit", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else {
            reject(
              new Error(
                `Local Stanza NER worker failed with exit code ${code}: ${stderr.trim()}`
              )
            );
          }
        });
      });

      return JSON.parse(
        await readFile(output, "utf8")
      ) as WorkerSpan[];
    } finally {
      await rm(tempRoot, {
        recursive: true,
        force: true
      });
    }
  }
}

/** Characters sent to the model since the start: what each step had to read anew (diagnostics, LEX_MODEL_CALL_LOG). */
let stanzaCharactersRead = 0;
export const stanzaRead = (): number => stanzaCharactersRead;

const ONE_SHOT_PAUSE_MS = 3 * 60 * 1000;

class WorkerStartError extends Error {}

/** Some parts of the text were recognized, some not: the spans found are kept by the caller. */
export class PartialRecognitionError extends Error {
  constructor(message: string, readonly spans: PiiSpan[]) {
    super(message);
  }
}

const PART_CHARS = 4_000;

/**
 * The text in parts of at most PART_CHARS, cut at line ends chosen by the line's own content (its
 * hash), not by the distance from the start: a change early in the text (a revised paragraph of
 * the draft) changes only its own part, the parts after it come out the same and their Stanza
 * result is reused (X P 19/26 test, 2026-12-22: the draft revised every turn shifted every part).
 * A line longer than PART_CHARS is cut at a sentence end as before.
 */
export function stanzaParts(text: string): Array<{ start: number; text: string }> {
  if (text.length <= PART_CHARS) return [{ start: 0, text }];
  const parts: Array<{ start: number; text: string }> = [];
  let start = 0;
  let at = 0;
  const push = (end: number) => {
    if (end > start) parts.push({ start, text: text.slice(start, end) });
    start = end;
  };
  while (at < text.length) {
    const newline = text.indexOf("\n", at);
    const lineEnd = newline < 0 ? text.length : newline + 1;
    if (lineEnd - start > PART_CHARS && at > start) push(at);
    if (lineEnd - start > PART_CHARS) {
      // One line longer than a part: sentence ends, then a hard cut.
      while (lineEnd - start > PART_CHARS) {
        const window = text.slice(start, start + PART_CHARS);
        const cut = window.lastIndexOf(". ");
        push(cut > PART_CHARS / 2 ? start + cut + 2 : start + PART_CHARS);
      }
    }
    at = lineEnd;
    if (at - start >= PART_MIN_CHARS && lineHash(text.slice(Math.max(start, at - 80), at)) % PART_CUT_EVERY === 0) push(at);
  }
  push(text.length);
  return parts;
}

// A blank line ends a sentence for Stanza, so a paragraph reads the same alone and among others.
const PARAGRAPH_BREAK = "\n\n";

/**
 * The paragraphs of a text (a longer one in parts). The same answer comes back in one turn in the
 * thread, in the closed steps and in the draft, each time in another place: read by paragraph it is
 * recognized once (live 2026-12-24: 39 s before every step of a claim).
 */
export function stanzaParagraphs(text: string): Array<{ start: number; text: string }> {
  const found: Array<{ start: number; text: string }> = [];
  for (const match of text.matchAll(/\S[^\n]*(?:\n(?![ \t\r]*\n)[^\n]*)*/gu)) {
    for (const part of stanzaParts(match[0])) found.push({ start: match.index + part.start, text: part.text });
  }
  return found;
}

// Only the marks the application itself writes, in their closed form; the dictionaries still read the whole text.
const OWN_MARK = / ?✅ ?\[(?:VER: (?:art\.|§|sygn\.) [^\]\r\n]*\d{4}-\d{2}-\d{2}[^\]\r\n]*|cytat zgodny z [^\]\r\n]*)\]/gu;

/** The text without the application's marks, and the way back to the places of the text with them. */
export function withoutOwnMarks(text: string): { text: string; back: (spans: WorkerSpan[]) => WorkerSpan[] } | null {
  const marks = [...text.matchAll(OWN_MARK)].map((match) => ({ at: match.index, length: match[0].length }));
  if (!marks.length) return null;
  let plain = "";
  let from = 0;
  // at: the mark's place in the plain text; shift: characters taken out up to it.
  const cuts: Array<{ at: number; shift: number }> = [];
  let shift = 0;
  for (const mark of marks) {
    plain += text.slice(from, mark.at);
    from = mark.at + mark.length;
    shift += mark.length;
    cuts.push({ at: plain.length, shift });
  }
  plain += text.slice(from);
  const moved = (place: number, end: boolean) => {
    let by = 0;
    for (const cut of cuts) {
      if (end ? cut.at < place : cut.at <= place) by = cut.shift;
      else break;
    }
    return place + by;
  };
  return {
    text: plain,
    // A name with a mark inside it stays covered whole, the mark with it.
    back: (spans) => spans.map((span) => {
      const start = moved(span.start, false);
      const end = moved(span.end, true);
      return { ...span, start, end, value: text.slice(start, end) };
    })
  };
}

function paragraphBatches<T extends { text: string }>(items: readonly T[]): T[][] {
  const batches: T[][] = [];
  let size = Infinity;
  for (const item of items) {
    if (size + PARAGRAPH_BREAK.length + item.text.length > PART_CHARS) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(item);
    size += (size ? PARAGRAPH_BREAK.length : 0) + item.text.length;
  }
  return batches;
}

const PART_MIN_CHARS = 1_200;
const PART_CUT_EVERY = 4;

function lineHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
