import { userWork } from "./user-work.js";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { backgroundThreads, measureLoad } from "./background-load.js";
import { fillFacts, type CaseLawDatabase } from "./case-law-db.js";
import { downloadVerified, sizeOf, type FetchLike, type VerifiedFile } from "./verified-download.js";

/**
 * Search by meaning in the local case-law database (raport 29.11.2026: "wyszukiwanie hybrydowe po
 * znaczeniu i słowach"). A ruling that says "dawność roszczeń" is found for "przedawnienie", which the
 * search by words misses. Model: intfloat/multilingual-e5-small (MIT, 384 dimensions), the int8 ONNX
 * export, run by storage/embed_worker.py with onnxruntime and tokenizers (already in the installer).
 * The vectors live next to the database (semantic.sqlite); the model is downloaded once (135 MB) when
 * the administrator turns the search on.
 */

const HF = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main";
export const E5_FILES: VerifiedFile[] = [
  { filename: "model.onnx", url: `${HF}/onnx/model_quantized.onnx`, sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193", bytes: 118_308_185 },
  { filename: "tokenizer.json", url: `${HF}/tokenizer.json`, sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39", bytes: 17_082_730 }
];
const DIMENSIONS = 384;
const BATCH = 32;
const RELATIVE_CUTOFF = 0.03;
/** Minutes without a request after which the embedding worker is stopped. */
export const EMBEDDER_IDLE_MS = 5 * 60_000;
/** Minutes without a search after which the vectors held for search leave memory. */
export const MATRIX_IDLE_MS = 10 * 60_000;

/** BASE: rulings of SN, TK and NSA by meaning, everything by words; FULL: every document. */
export type SemanticScope = "BASE" | "FULL";

export function semanticModelDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "models", "multilingual-e5-small") : path.join(os.homedir(), ".lex-machina", "models", "multilingual-e5-small");
}

export function semanticModelInstalled(dir = semanticModelDir()): boolean {
  return E5_FILES.every((file) => sizeOf(path.join(dir, file.filename)) === file.bytes);
}

export async function installSemanticModel(dir = semanticModelDir(), onProgress?: (p: { file: string; received: number; total: number }) => void, fetchImpl?: FetchLike): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of E5_FILES) await downloadVerified(file, path.join(dir, file.filename), "SEMANTIC_MODEL", onProgress, fetchImpl);
}

export interface Embedder {
  embed(texts: string[], kind: "query" | "passage"): Promise<Float32Array[]>;
  close(): void;
}

/** The Python worker, started once and fed one request per line. */
export class WorkerEmbedder implements Embedder {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private queue: Array<{ resolve: (value: Float32Array[]) => void; reject: (error: Error) => void }> = [];
  private buffer = "";

  constructor(
    private readonly modelDir = semanticModelDir(),
    private readonly python = process.env.LEX_STORAGE_PYTHON ?? (process.platform === "win32" ? "python" : "python3"),
    private readonly worker = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../storage/embed_worker.py"),
    /** Worker options after the model directory (pooling, prefixes; embed_worker.py). */
    private readonly options: string[] = []
  ) {}

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const child = spawn(this.python, ["-I", this.worker, this.modelDir, ...this.options], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
      this.child = child;
      let started = false;
      child.stdout.on("data", (chunk: Buffer) => {
        this.buffer += chunk.toString("utf8");
        let newline: number;
        while ((newline = this.buffer.indexOf("\n")) >= 0) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (!line) continue;
          const message = JSON.parse(line) as { ready?: boolean; vectors?: string[]; error?: string };
          if (message.ready && !started) {
            started = true;
            resolve();
            continue;
          }
          const waiting = this.queue.shift();
          if (!waiting) continue;
          if (message.error || !message.vectors) waiting.reject(new Error(`SEMANTIC_EMBED_FAILED:${message.error ?? "no vectors"}`));
          else waiting.resolve(message.vectors.map((value) => new Float32Array(new Uint8Array(Buffer.from(value, "base64")).buffer)));
        }
      });
      child.on("error", (error) => {
        if (!started) reject(error);
      });
      child.on("close", () => {
        if (!started) reject(new Error("SEMANTIC_WORKER_EXITED"));
        for (const waiting of this.queue.splice(0)) waiting.reject(new Error("SEMANTIC_WORKER_EXITED"));
        this.child = null;
        this.ready = null;
      });
    });
    return this.ready;
  }

  private idle: NodeJS.Timeout | null = null;

  async embed(texts: string[], kind: "query" | "passage"): Promise<Float32Array[]> {
    if (!texts.length) return [];
    // The model (onnxruntime, ~300 MB in memory) leaves memory when nothing asks it for a while;
    // the next query starts it again in a second or two (user 2026-12-14: only what is used runs).
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (!this.queue.length) this.close();
    }, EMBEDDER_IDLE_MS);
    this.idle.unref?.();
    await this.start();
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.child!.stdin.write(`${JSON.stringify({ kind, texts })}\n`);
    });
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.child?.kill();
    this.child = null;
    this.ready = null;
  }

  running(): boolean {
    return this.child !== null;
  }
}

/** Vectors of the database's documents, and the search by meaning over them (cosine, brute force). */
// The vectors held for search: int8 with one scale per document (a quarter of float32: 460 000
// rulings take ~180 MB instead of ~710 MB; the rounding error of a score is ~0.002, well under the
// cutoff below). New vectors written while indexing reach the search at most every few minutes:
// reloading the whole table after each portion of 32 made a query during indexing read it all again.
const CACHE_REFRESH_MS = 5 * 60_000;
/** The walk over the documents works this long at a time, then lets the runtime answer. */
const WALK_SLICE_MS = 30;
const WALK_PAUSE_MS = 5;

export class SemanticIndex {
  private readonly db: DatabaseSync;
  private cache: { ids: string[]; matrix: Int8Array; scales: Float32Array; loadedAt: number } | null = null;
  private stale = false;
  /** Documents the model could not read in this session (skipped, search by words still finds them). */
  skipped = 0;

  private matrixTimer: NodeJS.Timeout | null = null;

  constructor(directory: string, private readonly embedder: Embedder) {
    fs.mkdirSync(directory, { recursive: true });
    this.db = new DatabaseSync(path.join(directory, "semantic.sqlite"), { timeout: 5_000 });
    this.db.exec("CREATE TABLE IF NOT EXISTS vectors (id TEXT PRIMARY KEY, vec BLOB NOT NULL); CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
  }

  scope(): SemanticScope {
    const value = (this.db.prepare("SELECT value FROM state WHERE key = 'scope'").get() as { value: string } | undefined)?.value;
    return value === "FULL" ? "FULL" : "BASE";
  }

  /** Changes the scope; to BASE drops the vectors outside it (the space comes back after VACUUM). */
  setScope(scope: SemanticScope, base?: (id: string) => boolean): number {
    this.db.prepare("INSERT OR REPLACE INTO state (key, value) VALUES ('scope', ?)").run(scope);
    this.db.prepare("DELETE FROM state WHERE key IN ('complete', 'after')").run();
    let removed = 0;
    if (scope === "BASE" && base) {
      const drop = this.db.prepare("DELETE FROM vectors WHERE id = ?");
      const ids = (this.db.prepare("SELECT id FROM vectors").all() as Array<{ id: string }>).map((row) => row.id);
      for (const id of ids) if (!base(id)) removed += Number(drop.run(id).changes);
      if (removed) this.db.exec("VACUUM");
    }
    this.cache = null;
    return removed;
  }

  /** Drops the vectors of one source's documents (ids "SOURCE:..."): a reset source is indexed again. */
  forgetSource(source: string): number {
    const removed = Number(this.db.prepare("DELETE FROM vectors WHERE substr(id, 1, length(?) + 1) = ? || ':'").run(source, source).changes);
    this.db.prepare("DELETE FROM state WHERE key IN ('complete', 'after')").run();
    this.cache = null;
    return removed;
  }

  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM vectors").get() as { n: number }).n;
  }

  /**
   * Drops the vectors of removed documents (deduplication: a removed copy must not stay findable by
   * meaning); the matrix in memory is read again. Returns how many were dropped.
   */
  forget(ids: readonly string[]): number {
    if (!ids.length) return 0;
    const drop = this.db.prepare("DELETE FROM vectors WHERE id = ?");
    let removed = 0;
    this.db.exec("BEGIN");
    try {
      for (const id of ids) removed += Number(drop.run(id).changes);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    if (removed) this.cache = null;
    return removed;
  }

  /** A page of vector ids after the given one, in id order (deduplication looks for vectors without a document). */
  vectorIds(after: string, limit = 5_000): string[] {
    return (this.db.prepare("SELECT id FROM vectors WHERE id > ? ORDER BY id LIMIT ?").all(after, limit) as Array<{ id: string }>).map((row) => row.id);
  }

  /**
   * Embeds the next documents without a vector (in id order, from where the last run stopped);
   * returns how many were processed (stored or skipped). Called in the background in small portions.
   */
  async indexNext(source: Pick<CaseLawDatabase, "passages"> & Partial<Pick<CaseLawDatabase, "count" | "semanticCount">>, max = 256): Promise<number> {
    const after = (this.db.prepare("SELECT value FROM state WHERE key = 'after'").get() as { value: string } | undefined)?.value ?? "";
    const scope = this.scope();
    // A finished index is not walked again every 20 s (each walk parsed every card of the database)
    // until the database holds a different number of documents.
    const documents = source.semanticCount ? source.semanticCount(scope) : source.count?.();
    const done = (this.db.prepare("SELECT value FROM state WHERE key = 'complete'").get() as { value: string } | undefined)?.value;
    if (!after && documents !== undefined && done === String(documents)) return 0;
    const has = this.db.prepare("SELECT 1 FROM vectors WHERE id = ?");
    const batch: Array<{ id: string; passage: string }> = [];
    let last = after;
    let added = 0;
    const skippedBefore = this.skipped;
    const flush = async () => {
      if (!batch.length) return;
      const put = this.db.prepare("INSERT OR REPLACE INTO vectors (id, vec) VALUES (?, ?)");
      try {
        const vectors = await this.embedder.embed(batch.map((item) => item.passage), "passage");
        batch.forEach((item, index) => put.run(item.id, new Uint8Array(vectors[index]!.buffer)));
      } catch (error) {
        // One document the model cannot read must not stop the whole index: embed one by one, skip the bad ones.
        if (String(error).includes("SEMANTIC_WORKER_EXITED")) throw error;
        for (const item of batch) {
          try {
            const [vector] = await this.embedder.embed([item.passage], "passage");
            if (vector) put.run(item.id, new Uint8Array(vector.buffer));
          } catch (single) {
            if (String(single).includes("SEMANTIC_WORKER_EXITED")) throw single;
            this.skipped += 1;
          }
        }
      }
      added += batch.length;
      batch.length = 0;
      this.stale = true;
    };
    // After new rulings arrived the walk starts again from the first document and passes all those that have
    // a vector: in one go it held the whole runtime, 1 s for 15 000 rulings, and right after the start the
    // login waited for it ("Weryfikuję…", user 2026-12-25). Between slices the window's requests are answered.
    let sliceStart = performance.now();
    let held = false;
    for (const item of source.passages(after, scope)) {
      // The office's task goes first: the portion ends here and the next one goes on from this document.
      if (userWork.paused()) {
        held = true;
        break;
      }
      last = item.id;
      if (performance.now() - sliceStart > WALK_SLICE_MS) {
        await new Promise((resolve) => setTimeout(resolve, WALK_PAUSE_MS));
        sliceStart = performance.now();
      }
      if (has.get(item.id)) continue;
      batch.push(item);
      if (batch.length >= BATCH) await flush();
      if (added + batch.length >= max) break;
    }
    await flush();
    const finished = added < max && !held;
    this.db.prepare("INSERT OR REPLACE INTO state (key, value) VALUES ('after', ?)").run(finished ? "" : last);
    // A whole pass from the start that stored nothing new (only documents the model rejects again):
    // the index holds every document it can.
    if (finished && !after && added === this.skipped - skippedBefore && documents !== undefined) {
      this.db.prepare("INSERT OR REPLACE INTO state (key, value) VALUES ('complete', ?)").run(String(documents));
    }
    return added;
  }

  private matrix(): { ids: string[]; matrix: Int8Array; scales: Float32Array } {
    if (this.matrixTimer) clearTimeout(this.matrixTimer);
    this.matrixTimer = setTimeout(() => {
      this.cache = null;
    }, MATRIX_IDLE_MS);
    this.matrixTimer.unref?.();
    if (this.cache && !(this.stale && Date.now() - this.cache.loadedAt > CACHE_REFRESH_MS)) return this.cache;
    // Row by row (iterate), not .all(): the table is never held twice in memory.
    const total = this.count();
    const ids: string[] = [];
    const matrix = new Int8Array(total * DIMENSIONS);
    const scales = new Float32Array(total);
    const vector = new Float32Array(DIMENSIONS);
    for (const row of this.db.prepare("SELECT id, vec FROM vectors").iterate() as Iterable<{ id: string; vec: Uint8Array }>) {
      const index = ids.length;
      if (index >= total || row.vec.byteLength < DIMENSIONS * 4) continue;
      new Uint8Array(vector.buffer).set(row.vec.subarray(0, DIMENSIONS * 4));
      let largest = 0;
      for (let column = 0; column < DIMENSIONS; column += 1) largest = Math.max(largest, Math.abs(vector[column]!));
      const scale = largest > 0 ? largest / 127 : 1;
      for (let column = 0; column < DIMENSIONS; column += 1) matrix[index * DIMENSIONS + column] = Math.round(vector[column]! / scale);
      scales[index] = scale;
      ids.push(row.id);
    }
    this.cache = { ids, matrix: matrix.subarray(0, ids.length * DIMENSIONS), scales: scales.subarray(0, ids.length), loadedAt: Date.now() };
    this.stale = false;
    return this.cache;
  }

  /** Document ids most similar in meaning to the query, best first. */
  async search(query: string, limit = 50): Promise<string[]> {
    const { ids, matrix, scales } = this.matrix();
    if (!ids.length || !query.trim()) return [];
    const [vector] = await this.embedder.embed([query], "query");
    const scores = new Float32Array(ids.length);
    for (let row = 0; row < ids.length; row += 1) {
      let dot = 0;
      const offset = row * DIMENSIONS;
      for (let column = 0; column < DIMENSIONS; column += 1) dot += matrix[offset + column]! * vector![column]!;
      scores[row] = dot * scales[row]!;
    }
    // e5 scores sit high for any Polish legal text (about 0.8): only those close to the best
    // count as meaning the same; the rest would be noise pushed into the fused list.
    const order = [...scores.keys()].sort((a, b) => scores[b]! - scores[a]!);
    const best = scores[order[0]!]!;
    return order.filter((index) => scores[index]! >= best - RELATIVE_CUTOFF).slice(0, limit).map((index) => ids[index]!);
  }

  /** Whether the vectors for search are held in memory now. */
  loaded(): boolean {
    return this.cache !== null;
  }

  close(): void {
    if (this.matrixTimer) clearTimeout(this.matrixTimer);
    this.cache = null;
    this.embedder.close?.();
    this.db.close();
  }
}

let shared: SemanticIndex | null = null;
export function setSharedSemanticIndex(index: SemanticIndex | null): void {
  shared = index;
}
export function sharedSemanticIndex(): SemanticIndex | null {
  return shared;
}

/** Ids by meaning for a query, or [] when the search by meaning is off or fails (search by words stays). */
export async function semanticIds(query: string, limit = 50): Promise<string[]> {
  try {
    return (await shared?.search(query, limit)) ?? [];
  } catch {
    return [];
  }
}

export type SemanticStatus = {
  scope: SemanticScope;
  installed: boolean;
  installing: boolean;
  progress: { file: string; received: number; total: number } | null;
  indexed: number;
  documents: number;
  /** The base scope is still being listed (once, after an update): documents is not final yet. */
  preparing: boolean;
  error: string | null;
};

const state: { installing: boolean; progress: SemanticStatus["progress"]; error: string | null; timer: NodeJS.Timeout | null; indexing: boolean; waited: number } = {
  installing: false,
  progress: null,
  error: null,
  timer: null,
  indexing: false,
  waited: 0
};


/**
 * Starts the search by meaning when the model is on this computer: the index opens next to the
 * case-law database and the documents without a vector are embedded in the background, 256 at a time.
 */
export function startSemanticSearch(database: () => CaseLawDatabase | null, directory: () => string): boolean {
  if (state.timer || !semanticModelInstalled()) return Boolean(state.timer);
  const tick = async () => {
    const db = database();
    if (!db || state.indexing || userWork.paused()) return;
    state.indexing = true;
    try {
      // The user's programs first; on a computer that is always busy a portion goes on every 20 minutes.
      if (state.waited < 60 && backgroundThreads(await measureLoad()) === 0) {
        state.waited += 1;
        return;
      }
      state.waited = 0;
    } finally {
      state.indexing = false;
    }
    if (!shared) setSharedSemanticIndex(new SemanticIndex(directory(), new WorkerEmbedder()));
    state.indexing = true;
    const index = shared!;
    try {
      await index.indexNext(db, 256);
      state.error = null;
    } catch (error) {
      // An index reset while its portion was being embedded is closed, not broken.
      if (shared === index) state.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
    } finally {
      state.indexing = false;
    }
  };
  const held = database();
  if (held) fillFacts(held);
  state.timer = setInterval(() => void tick(), 20_000);
  state.timer.unref?.();
  void tick();
  return true;
}

/** Downloads the model (verified) and starts the search by meaning; returns at once. */
export function enableSemanticSearch(database: () => CaseLawDatabase | null, directory: () => string): void {
  if (state.installing || state.timer) return;
  state.installing = true;
  state.error = null;
  void installSemanticModel(semanticModelDir(), (progress) => {
    state.progress = progress;
  })
    .then(() => startSemanticSearch(database, directory))
    .catch((error) => {
      state.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
    })
    .finally(() => {
      state.installing = false;
      state.progress = null;
    });
}

export function semanticStatus(database: CaseLawDatabase | null): SemanticStatus {
  const scope = shared?.scope() ?? "BASE";
  return {
    scope,
    installing: state.installing,
    progress: state.progress,
    installed: semanticModelInstalled(),
    indexed: shared?.count() ?? 0,
    documents: database ? database.semanticCount(scope) : 0,
    preparing: scope === "BASE" && Boolean(database && !database.factsReady()),
    error: state.error
  };
}

/** Stops the background indexing and the embedding worker (the model stays on disk). */
function stopSemantic(): void {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  shared?.close();
  setSharedSemanticIndex(null);
}

/**
 * Removes the semantic index (semantic.sqlite) and stops its indexing: the search goes on by
 * words. With restart, the index is built again from nothing in the scope chosen.
 */
export function resetSemanticIndex(database: () => CaseLawDatabase | null, directory: () => string, restart = false): void {
  const scope = shared?.scope() ?? "BASE";
  stopSemantic();
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(path.join(directory(), `semantic.sqlite${suffix}`), { force: true });
  state.error = null;
  if (restart) {
    const index = new SemanticIndex(directory(), new WorkerEmbedder());
    index.setScope(scope);
    setSharedSemanticIndex(index);
    startSemanticSearch(database, directory);
  }
}

/** Sets the scope of the index (BASE drops vectors outside it) and keeps indexing in it. */
export function setSemanticScope(scope: SemanticScope, database: () => CaseLawDatabase | null, directory: () => string): void {
  if (!shared) setSharedSemanticIndex(new SemanticIndex(directory(), new WorkerEmbedder()));
  const db = database();
  // Before the base scope is listed whole, pruning would drop vectors of base documents not listed yet.
  const base = db && db.factsReady() ? db.semanticBaseIds() : null;
  // An index far larger than the base scope (built in FULL): removing it is faster than deleting
  // row by row and VACUUM, which held the runtime for minutes.
  if (scope === "BASE" && base && shared!.count() > 2 * Math.max(1, base.size)) {
    shared!.setScope("BASE");
    resetSemanticIndex(database, directory, semanticModelInstalled());
    return;
  }
  shared!.setScope(scope, base ? (id) => base.has(id) : undefined);
  if (semanticModelInstalled()) startSemanticSearch(database, directory);
}
