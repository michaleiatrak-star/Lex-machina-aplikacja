import { userWork } from "../user-work.js";
import { ocrServePool } from "./ocr-serve-pool.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { evidenceBudget, ocrWorkerFailure, readOcrPages } from "./ocr-result.js";
import { fileURLToPath } from "node:url";
import { roomForBackground, type RoomOptions } from "../background-load.js";
import { documentWork } from "../document-work.js";
import type { OcrAccelEnvironment } from "./ocr-acceleration.js";
import { ocrCpuEngine } from "./ocr-cpu-engine.js";
import { ocrMeasurement } from "./ocr-measurement.js";
import type {
  OcrEngine,
  OcrPageResult
} from "../document-ingestion.js";

export type LocalPaddleOcrOptions = {
  python?: string;
  workerPath?: string;
  dpi?: number;
  device?: string;
  timeoutMs?: number;
  // Line images for the local vision model; asked for only when the model is installed.
  lineCrops?: () => boolean;
  // Worker processes run at once on a long scan (each with its share of the CPU threads);
  // default from LEX_OCR_WORKERS or the machine (ocrWorkerCount).
  workers?: number;
  // The graphics card (ocr-acceleration.ts): its worker environment while it is on.
  acceleration?: () => OcrAccelEnvironment | null;
  // Long-lived workers with the models loaded (ocr-serve-pool.ts); LEX_OCR_PERSISTENT=off: a
  // new process per pass as before.
  persistent?: boolean;
  // Whether a local text model holds memory (on the card) while this document is read.
  textModelResident?: () => boolean;
  // Reading nobody waits for (old acts and rulings copied in the background): one process below normal
  // priority, before each page given the cores the user's work leaves (background-load.ts), waiting while
  // the computer is busy, memory is short or the user's own document is read.
  quiet?: boolean;
  room?: (options: RoomOptions) => Promise<number>;
};

function lowerPriority(pid: number | undefined): void {
  try {
    if (pid) os.setPriority(pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // The reading goes on at the usual priority.
  }
}

/** The served workers of quiet reading: one at a time, whatever its cores. */
const QUIET_GROUP = "quiet";
const TEMP_PREFIX = "lex-paddle-ocr-";
const LEFTOVER_MS = 24 * 60 * 60 * 1000;
/**
 * Folders of readings that ended without cleaning up (326 of them, 3 GB, in the test report of 0.2.61).
 * Only this engine's own folders, a day old or more.
 */
export async function removeOcrLeftovers(directory = os.tmpdir(), now = Date.now()): Promise<number> {
  let removed = 0;
  for (const name of await readdir(directory).catch(() => [] as string[])) {
    if (!name.startsWith(TEMP_PREFIX)) continue;
    const folder = path.join(directory, name);
    try {
      const info = await lstat(folder);
      if (!info.isDirectory() || now - info.mtimeMs < LEFTOVER_MS) continue;
      await rm(folder, { recursive: true, force: true });
      removed += 1;
    } catch {
      // Still in use, or gone already.
    }
  }
  return removed;
}

type AccelUsage = { used: boolean; failed: boolean; threads?: number; stats?: OcrRunStats[] };

/** Where the last OCR pass spent its time (worker's LEX_OCR_STATS line; no content). */
export type OcrRunStats = {
  at: string;
  loadSeconds: number;
  pageSeconds: number[];
  threads: number | null;
  mkldnn: boolean;
  mkldnnError: string | null;
  accel: string | null;
  // The processor with OpenVINO instead of Paddle (ocr-cpu-engine.ts).
  openvino?: boolean;
  workers: number;
  // The whole document (all passes of all workers): pages and time from start to the last page.
  // pageSeconds is the time of one process per page: with several processes the pages are read
  // at once, so wallSeconds / pages is what the user waits per page.
  pages?: number;
  wallSeconds?: number;
  // Of which the reading waited: for the user's own work, a free processor or memory.
  waitedSeconds?: number;
  // A local text model was loaded when the document finished: it shares the card with OCR.
  textModelResident?: boolean;
};

/** The passes of one document as one run: every worker's pages, the time the user waited. */
export function mergeOcrRunStats(parts: OcrRunStats[], pages: number, wallSeconds: number, workers: number): OcrRunStats {
  return {
    at: parts.at(-1)!.at,
    loadSeconds: Math.max(...parts.map((part) => part.loadSeconds)),
    pageSeconds: parts.flatMap((part) => part.pageSeconds).slice(0, 500),
    threads: parts[0]!.threads,
    mkldnn: parts.every((part) => part.mkldnn),
    mkldnnError: parts.find((part) => part.mkldnnError)?.mkldnnError ?? null,
    accel: parts.find((part) => part.accel)?.accel ?? null,
    ...(parts.some((part) => part.openvino) ? { openvino: true } : {}),
    workers,
    pages,
    wallSeconds: Math.round(wallSeconds * 10) / 10
  };
}

/** One process: its loading and its pages; the rest of the time from start to end was waiting. */
export function readingSeconds(parts: OcrRunStats[]): number {
  return parts.reduce((sum, part) => sum + part.loadSeconds + part.pageSeconds.reduce((all, value) => all + value, 0), 0);
}

let lastOcrRun: OcrRunStats | null = null;

/** Where the last OCR pass's worker output is kept (no page text: codes, timings, library logs). */
export function ocrRunLogPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALAPPDATA
    ? path.join(env.LOCALAPPDATA, "LexMachina", "ocr-last-run.log")
    : path.join(os.tmpdir(), "LexMachina-ocr-last-run.log");
}

function writeOcrRunLog(pages: number[], code: number | null, stderr: string): void {
  try {
    const file = ocrRunLogPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `${new Date().toISOString()} pages ${pages[0]}-${pages.at(-1)} exit ${code ?? "signal"}\n${stderr.slice(-16_000)}\n`
    );
  } catch {
    // The log only helps diagnose; OCR goes on without it.
  }
}

export function lastOcrRunStats(): OcrRunStats | null {
  return lastOcrRun ? { ...lastOcrRun, pageSeconds: [...lastOcrRun.pageSeconds] } : null;
}

export function parseOcrStats(line: string, workers: number, now: Date = new Date()): OcrRunStats | null {
  const match = /^LEX_OCR_STATS (\{.*\})$/mu.exec(line);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[1]!) as Record<string, unknown>;
    const pages = Array.isArray(raw.pageSeconds) ? raw.pageSeconds.filter((value): value is number => typeof value === "number").slice(0, 500) : [];
    return {
      at: now.toISOString(),
      loadSeconds: typeof raw.loadSeconds === "number" ? raw.loadSeconds : 0,
      pageSeconds: pages,
      threads: typeof raw.threads === "number" ? raw.threads : null,
      mkldnn: raw.mkldnn === true,
      mkldnnError: typeof raw.mkldnnError === "string" ? raw.mkldnnError.slice(0, 200) : null,
      accel: typeof raw.accel === "string" ? raw.accel.slice(0, 60) : null,
      ...(raw.openvino === true ? { openvino: true } : {}),
      workers
    };
  } catch {
    return null;
  }
}

// One PaddleOCR process scales poorly past a few CPU threads: on a long scan several processes,
// each with a share of the cores, read pages at once. Each loads its own models (about 1.5 GB),
// so an extra process needs free memory. Background OCR (files read ahead) stays at one process.
// Measured peak of one worker (PP-OCRv6 medium, the latin recognizer, folds and stamps): 3.2 GB.
export const OCR_WORKER_MEMORY_BYTES = 3.5 * 1024 ** 3;
// With OpenVINO: 4.0-4.3 GB with 2 or 4 threads.
export const OCR_OPENVINO_WORKER_MEMORY_BYTES = 4.5 * 1024 ** 3;
export const OCR_PARALLEL_MIN_PAGES = 4;

export function ocrWorkerCount(args: {
  pages: number;
  cpus: number;
  freeMemory: number;
  env?: string | undefined;
  requested?: number;
  background?: boolean;
  workerMemory?: number;
}): number {
  if (args.background || args.pages < OCR_PARALLEL_MIN_PAGES) return 1;
  const raw = args.requested ?? (args.env?.trim() && /^\d+$/u.test(args.env.trim()) ? Number(args.env.trim()) : undefined);
  const each = args.workerMemory ?? OCR_WORKER_MEMORY_BYTES;
  const byMemory = Math.max(1, 1 + Math.floor(Math.max(0, args.freeMemory - each) / each));
  // Measured on 4 cores, 8 scanned pages: 1 process 160 s, 2 -> 127 s, 4 -> 107 s; the text is the
  // same with 1 or 4 threads a process. So one process a core, memory permitting.
  const byCpu = Math.max(1, args.cpus);
  const cap = Math.ceil(args.pages / 2);
  // Set by hand (LEX_OCR_WORKERS or the option): taken as it is, at most one worker per two pages.
  if (raw !== undefined) return Math.max(1, Math.min(raw, cap));
  return Math.max(1, Math.min(6, byCpu, byMemory, cap));
}

// Pages per worker pass (one pass = one process, one timeout).
export const OCR_BATCH_PAGES = 30;
// A quiet reading: a page can take minutes, and the computer's load is measured before each.
const QUIET_BATCH_PAGES = 1;
// Nobody uses the computer: the quiet reading takes three quarters of the cores instead of half.
const QUIET_IDLE_SHARE = 0.75;
/** On the card the processor only prepares the pages: half of the cores for a moment, always the same number (a change loads the models anew). */
export const quietCardThreads = (cpus: number): string => String(Math.max(2, Math.floor(cpus / 2)));
// A page being read stops when the user's programs have less than this left; it is read again later.
const QUIET_LEAST_MEMORY = 0.6 * 1024 ** 3;
const LOW_MEMORY = "OCR_STOPPED_LOW_MEMORY";
const TIMEOUT_TICK_MS = 1_000;

function defaultWorkerPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(
    here,
    "../../../ocr/paddle_worker.py"
  );
}

export const ocrWorkerPath = (): string => process.env.LEX_OCR_WORKER ?? defaultWorkerPath();

/** The worker's process ended by the system (a Windows NTSTATUS code, a signal), not by an error it reported itself. */
export function nativeCrash(error: unknown): boolean {
  const code = /^OCR_ENGINE_FAILED: .*?failed with exit code (\w+)/su.exec(error instanceof Error ? error.message : "")?.[1];
  return code === "null" || Number(code) >= 0xc0000000 || Number(code) < 0;
}

export class LocalPaddleOcrEngine
implements OcrEngine {
  private readonly python: string;
  private readonly workerPath: string;
  private readonly dpi: number;
  private readonly device: string | undefined;
  private readonly timeoutMs: number;
  private readonly lineCrops: () => boolean;
  private readonly workers: number | undefined;
  private readonly acceleration: () => OcrAccelEnvironment | null;
  private readonly persistent: boolean;
  private readonly textModelResident: () => boolean;
  private readonly quiet: boolean;
  /** The last pass ran on the card (true until one did not). */
  private ranOnCard = true;
  private readonly room: (options: RoomOptions) => Promise<number>;

  constructor(options: LocalPaddleOcrOptions = {}) {
    this.python =
      options.python ??
      process.env.LEX_OCR_PYTHON ??
      "python3";
    this.workerPath =
      options.workerPath ??
      process.env.LEX_OCR_WORKER ??
      defaultWorkerPath();
    // 220 dpi: on two real 152 dpi scans 300 dpi dropped spaces ("ul.Pukowca15", "art.270");
    // word accuracy 96.1% at 220 vs 95.9% at 300 (both without UVDoc).
    this.dpi = options.dpi ?? 220;
    this.device =
      (
        options.device ??
        process.env.LEX_OCR_DEVICE?.trim()
      ) || undefined;
    this.timeoutMs =
      options.timeoutMs ?? 30 * 60 * 1000;
    this.lineCrops = options.lineCrops ?? (() => false);
    this.workers = options.workers;
    this.acceleration = options.acceleration ?? (() => null);
    this.persistent = (options.persistent ?? false) && process.env.LEX_OCR_PERSISTENT !== "off";
    this.textModelResident = options.textModelResident ?? (() => false);
    this.quiet = options.quiet ?? false;
    this.room = options.room ?? roomForBackground;
  }

  async recognizePages(
    data: Uint8Array,
    pages: number[],
    onPage?: (done: number) => void
  ): Promise<OcrPageResult[]> {
    const read = () => this.read(data, pages, onPage, this.acceleration() ?? ocrCpuEngine()?.environment() ?? null, { used: false, failed: false }, this.persistent);
    return this.quiet && !documentWork.inBackground() ? documentWork.background(read) : read();
  }

  /** Whose work the reading gives way to: the application's own scans to every task, a file of the case only to other document work. */
  private pauser(): { pauseFile: string; paused(): boolean } {
    return userWork.inBackground() ? userWork : documentWork;
  }

  /** One reading with the card on or off, for the measurement of ocr-acceleration.ts. */
  async benchmarkRead(
    data: Uint8Array,
    pages: number[],
    acceleration: OcrAccelEnvironment | null,
    threads?: number
  ): Promise<{ seconds: number; pages: string[]; used: boolean }> {
    const usage: AccelUsage = { used: false, failed: false, ...(threads ? { threads } : {}) };
    const started = performance.now();
    // The measurement starts its own processes (the card's use is read from their start).
    const results = await this.read(data, pages, undefined, acceleration, usage, false);
    return {
      // The pages themselves: waiting for the user's work and loading the models once are not the speed of reading.
      seconds: usage.stats?.some((part) => part.pageSeconds.length) ? usage.stats.flatMap((part) => part.pageSeconds).reduce((sum, value) => sum + value, 0) : (performance.now() - started) / 1000,
      pages: results.map((result) => result.text),
      used: usage.used && !usage.failed
    };
  }

  private async read(
    data: Uint8Array,
    pages: number[],
    onPage: ((done: number) => void) | undefined,
    acceleration: OcrAccelEnvironment | null,
    usage: AccelUsage,
    persistent = false
  ): Promise<OcrPageResult[]> {
    if (pages.length === 0) return [];
    const started = performance.now();
    const collected: OcrRunStats[] = [];
    usage.stats = collected;
    let onProcessor = acceleration?.env.LEX_OCR_ACCEL === "openvino";

    const tempRoot = await mkdtemp(
      path.join(os.tmpdir(), TEMP_PREFIX)
    );
    const input = path.join(tempRoot, "document.pdf");

    try {
      await writeFile(input, data);
      // Long scans run as worker passes of at most OCR_BATCH_PAGES pages: each pass has its own
      // timeout and evidence directory. With several workers the passes run at once; page images
      // are read into the result in page order afterwards, so the shared byte budget never
      // leaves a gap.
      const budget = evidenceBudget();
      const background = documentWork.inBackground();
      const count = (workerMemory: number) => ocrWorkerCount({
        workerMemory,
        pages: pages.length,
        cpus: os.availableParallelism?.() ?? os.cpus().length,
        freeMemory: os.freemem(),
        env: process.env.LEX_OCR_WORKERS,
        ...(this.workers !== undefined ? { requested: this.workers } : {}),
        background
      });
      let counted = count(OCR_WORKER_MEMORY_BYTES);
      // OpenVINO takes more memory: not at the price of fewer processes (a measurement reads as it was told).
      if (onProcessor && !usage.threads && count(OCR_OPENVINO_WORKER_MEMORY_BYTES) < counted) {
        acceleration = null;
        onProcessor = false;
      }
      const best = acceleration && !onProcessor ? null : ocrCpuEngine()?.threads() ?? null;
      // Processes sharing one graphics card.
      const workers = acceleration ? Math.min(counted, acceleration.maxWorkers) : counted;
      const most = this.quiet ? QUIET_BATCH_PAGES : OCR_BATCH_PAGES;
      const size = workers > 1 ? Math.min(most, Math.ceil(pages.length / workers)) : most;
      const batches: number[][] = [];
      for (let start = 0; start < pages.length; start += size) batches.push(pages.slice(start, start + size));
      const cpus = os.availableParallelism?.() ?? os.cpus().length;
      const threads = process.env.LEX_OCR_THREADS?.trim()
        ? undefined
        : workers > 1
          ? String(Math.max(1, Math.floor(cpus / workers)))
          : usage.threads ? String(usage.threads) : best && best < cpus ? String(best) : undefined;
      // The cores of each page of a quiet reading; its worker's memory counts only while it is not loaded.
      const passThreads = async (): Promise<string | undefined> => {
        if (!this.quiet) return threads;
        const given = await this.room({ idleShare: QUIET_IDLE_SHARE, needs: () => (ocrServePool.holds(QUIET_GROUP) ? 0 : onProcessor ? OCR_OPENVINO_WORKER_MEMORY_BYTES : OCR_WORKER_MEMORY_BYTES), onWait: () => ocrServePool.closeIdle(QUIET_GROUP) });
        // On the card the cores hardly matter: one number, so that a change of the load does not load the models anew.
        // The card failed in the last pass: the page is read on the processor, with the cores that are free.
        if (process.env.LEX_OCR_THREADS?.trim()) return undefined;
        return acceleration?.env.LEX_OCR_ACCEL === "dml" && this.ranOnCard ? quietCardThreads(cpus) : String(Math.min(given, best ?? given));
      };
      const done = batches.map(() => 0);
      const report = onPage ? () => onPage(done.reduce((sum, value) => sum + value, 0)) : undefined;
      const raw: unknown[][] = [];
      const results: OcrPageResult[] = [];
      let next = 0;
      let read = 0;
      const dirOf = (index: number) => path.join(tempRoot, `batch-${index + 1}`);
      // Batches finished out of order wait here; the images are read strictly in page order.
      const drain = async () => {
        while (read < batches.length && raw[read]) {
          results.push(...(await readOcrPages(raw[read]!, path.join(dirOf(read), "evidence"), budget)));
          // Evidence files are read into the result; free the disk as we go.
          await rm(dirOf(read), { recursive: true, force: true });
          raw[read] = [];
          read += 1;
        }
      };
      let draining = Promise.resolve();
      const lane = async () => {
        try {
          await laneLoop();
        } catch (error) {
          // A failed pass: the other lanes start no new pass (the document fails closed).
          next = batches.length;
          throw error;
        }
      };
      const laneLoop = async () => {
        while (next < batches.length) {
          const index = next++;
          // Background OCR: no new pass while the user's own document is being worked on.
          if (documentWork.inBackground()) await documentWork.idle();
          await userWork.idle();
          const pass = async (plain: boolean, given: string | undefined) => this.recognizeBatch(
            input,
            dirOf(index),
            batches[index]!,
            report
              ? (count) => {
                  done[index] = count;
                  report();
                }
              : undefined,
            given,
            plain ? null : acceleration,
            usage,
            workers,
            collected,
            persistent && !plain,
            plain
          );
          const readPass = async (plain = false) => {
            const given = await passThreads();
            return this.quiet ? ocrMeasurement.alone(() => pass(plain, given)) : pass(plain, given);
          };
          raw[index] = await readPass().catch((error: unknown) => {
            // Stopped for the user's programs: the page is read once more when there is room.
            if (this.quiet && error instanceof Error && error.message.startsWith(LOW_MEMORY)) return readPass();
            // The process itself broke (Windows 0xC0000005 in Paddle, CMR p. 8, 2026-12-26): the pages are read once more
            // by a new process without the card and oneDNN, instead of the same crash at every attempt.
            if (nativeCrash(error)) {
              if (onProcessor) ocrCpuEngine()?.engineCrashed();
              return readPass(true);
            }
            throw error;
          });
          draining = draining.then(drain);
          await draining;
        }
      };
      await Promise.all(Array.from({ length: Math.min(workers, batches.length) }, lane));
      await draining;
      // The quiet reading of law scans (lowest priority, 2 threads) is not the user's last OCR: 640 s a page shown in Settings (2026-12-30).
      if (collected.length > 0 && !this.quiet) {
        const wall = (performance.now() - started) / 1000;
        // One process: what is left after its own reading is waiting (it used to count as the time of a page).
        const waited = workers === 1 ? Math.max(0, wall - readingSeconds(collected)) : 0;
        lastOcrRun = {
          ...mergeOcrRunStats(collected, pages.length, waited >= 5 ? wall - waited : wall, workers),
          ...(waited >= 5 ? { waitedSeconds: Math.round(waited) } : {}),
          textModelResident: this.textModelResident()
        };
      }

      const requested = new Set(pages);
      const seen = new Set<number>();
      for (const result of results) {
        if (
          !Number.isInteger(result.page) ||
          !requested.has(result.page) ||
          seen.has(result.page)
        ) {
          throw new Error(
            "OCR_ENGINE_INVALID_RESULT: Local PaddleOCR worker returned an invalid page set."
          );
        }
        seen.add(result.page);
      }

      if (seen.size !== requested.size) {
        throw new Error(
          "OCR_ENGINE_INVALID_RESULT: Local PaddleOCR worker did not account for every requested page."
        );
      }

      return results.sort((a, b) => a.page - b.page);
    } finally {
      // Windows keeps document.pdf locked for a moment after a stopped worker (EBUSY): that must not
      // replace the reading or its own error. What stays is removed by removeOcrLeftovers.
      await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    }
  }

  private async recognizeBatch(
    input: string,
    batchDir: string,
    pages: number[],
    onPage?: (done: number) => void,
    threads?: string,
    acceleration: OcrAccelEnvironment | null = null,
    usage?: AccelUsage,
    workerCount?: number,
    collect?: OcrRunStats[],
    persistent = false,
    plain = false
  ): Promise<unknown[]> {
    await mkdir(batchDir, { recursive: true });
    const output = path.join(batchDir, "result.json");
    const args = [
      this.workerPath,
      "--input",
      input,
      "--output",
      output,
      "--pages",
      pages.join(","),
      "--lang",
      "pl",
      "--dpi",
      String(this.dpi),
      "--evidence-dir",
      path.join(batchDir, "evidence")
    ];
    if (this.device) {
      args.push("--device", this.device);
    }
    if (this.lineCrops()) {
      args.push("--line-crops");
    }

    // Background OCR waits between pages while the user's own document is worked on; the
    // time it waits does not count against the timeout.
    const background = documentWork.inBackground();
    const pauser = this.pauser();
    if (persistent) {
      await this.recognizeBatchServed({ input, output, batchDir, pages, onPage, threads, acceleration, workerCount, collect, background });
      return JSON.parse(await readFile(output, "utf8")) as unknown[];
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        this.python,
        args,
        {
          stdio: ["ignore", "ignore", "pipe"],
          env: {
            ...process.env,
            PYTHONUNBUFFERED: "1",
            // The worker's share of the cores also for the libraries around Paddle (OpenMP,
            // MKL, OpenBLAS): without it each process starts its own threads on every core
            // (3 processes on 4 cores: 45 -> 40 s a page).
            ...(threads ? { LEX_OCR_THREADS: threads, OMP_NUM_THREADS: threads, MKL_NUM_THREADS: threads, OPENBLAS_NUM_THREADS: threads } : {}),
            // The card only when it is on here; never the worker's own guess.
            ...(acceleration ? acceleration.env : { LEX_OCR_ACCEL: "off" }),
            ...(plain ? { LEX_OCR_MKLDNN: "off" } : {}),
            ...(background ? { LEX_OCR_PAUSE_FILE: pauser.pauseFile } : {})
          }
        }
      );
      if (this.quiet) lowerPriority(child.pid);
      let stderr = "";
      let active = 0;
      const timer = setInterval(() => {
        if (!background || !pauser.paused()) active += TIMEOUT_TICK_MS;
        if (active < this.timeoutMs) return;
        clearInterval(timer);
        child.kill("SIGKILL");
        reject(
          new Error(
            `OCR_ENGINE_TIMEOUT: Local PaddleOCR worker exceeded the configured timeout (pages ${pages[0]}-${pages.at(-1)}).`
          )
        );
      }, TIMEOUT_TICK_MS);

      let pagesDone = 0;
      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        const finished = text.match(/^LEX_OCR_PAGE \d+$/gm)?.length ?? 0;
        if (finished && onPage) {
          pagesDone += finished;
          onPage(Math.min(pagesDone, pages.length));
        }
        if (usage) {
          if (/^LEX_OCR_ACCEL \S+ \d+$/mu.test(text)) usage.used = true;
          if (/LEX_OCR_ACCEL_(?:RUN_)?FAILED/u.test(text)) usage.failed = true;
        }
        stderr += text;
        if (stderr.length > 32_000) {
          stderr = stderr.slice(-32_000);
        }
      });
      child.once("error", (error) => {
        clearInterval(timer);
        reject(
          new Error(
            `OCR_ENGINE_START_FAILED: ${error.message}`
          )
        );
      });
      child.once("exit", (code) => {
        clearInterval(timer);
        // From the whole output: a line can arrive split across two chunks.
        const stats = parseOcrStats(stderr, workerCount ?? 1);
        if (stats) {
          if (acceleration && acceleration.env.LEX_OCR_ACCEL !== "openvino") this.ranOnCard = stats.accel !== null;
          if (!this.quiet) lastOcrRun = stats;
          collect?.push(stats);
        }
        writeOcrRunLog(pages, code, stderr);
        if (code === 0) resolve();
        else {
          reject(ocrWorkerFailure(stderr, code, "worker"));
        }
      });
    });

    return JSON.parse(await readFile(output, "utf8")) as unknown[];
  }

  /** One pass on a long-lived worker (ocr-serve-pool.ts): the models are already loaded. */
  private async recognizeBatchServed(args: {
    input: string;
    output: string;
    batchDir: string;
    pages: number[];
    onPage?: ((done: number) => void) | undefined;
    threads?: string | undefined;
    acceleration: OcrAccelEnvironment | null;
    workerCount?: number | undefined;
    collect?: OcrRunStats[] | undefined;
    background: boolean;
  }): Promise<void> {
    const { pages, onPage, threads, acceleration } = args;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONUNBUFFERED: "1",
      ...(threads ? { LEX_OCR_THREADS: threads, OMP_NUM_THREADS: threads, MKL_NUM_THREADS: threads, OPENBLAS_NUM_THREADS: threads } : {}),
      ...(acceleration ? acceleration.env : { LEX_OCR_ACCEL: "off" })
    };
    delete env.LEX_OCR_PAUSE_FILE;
    const key = JSON.stringify({ python: this.python, worker: this.workerPath, threads: threads ?? null, accel: acceleration?.env ?? null, device: this.device ?? null, ...(this.quiet ? { quiet: true } : {}) });
    let stderr = "";
    const pauser = this.pauser();
    let pagesDone = 0;
    const run = ocrServePool.run({
      key,
      python: this.python,
      workerArgs: [this.workerPath, "--serve"],
      env,
      ...(this.quiet ? { onStart: lowerPriority, group: QUIET_GROUP } : {}),
      job: {
        input: args.input,
        output: args.output,
        pages: pages.join(","),
        lang: "pl",
        dpi: this.dpi,
        ...(this.device ? { device: this.device } : {}),
        evidenceDir: path.join(args.batchDir, "evidence"),
        lineCrops: this.lineCrops(),
        mode: "pdf",
        pauseFile: args.background ? pauser.pauseFile : ""
      },
      onStderr: (text) => {
        const finished = text.match(/^LEX_OCR_PAGE \d+$/gm)?.length ?? 0;
        if (finished && onPage) {
          pagesDone += finished;
          onPage(Math.min(pagesDone, pages.length));
        }
        stderr = (stderr + text).slice(-32_000);
      }
    });
    let active = 0;
    let short = 0;
    const timer = setInterval(() => {
      if (!args.background || !pauser.paused()) active += TIMEOUT_TICK_MS;
      short = this.quiet && os.freemem() < QUIET_LEAST_MEMORY ? short + 1 : 0;
      if (active >= this.timeoutMs || short >= 5) run.kill();
    }, TIMEOUT_TICK_MS);
    try {
      await run.done;
    } catch (error) {
      writeOcrRunLog(pages, 1, stderr);
      if (short >= 5) throw new Error(`${LOW_MEMORY} (page ${pages[0]})`);
      if (active >= this.timeoutMs) {
        throw new Error(`OCR_ENGINE_TIMEOUT: Local PaddleOCR worker exceeded the configured timeout (pages ${pages[0]}-${pages.at(-1)}).`);
      }
      const { exitCode } = error as { exitCode?: number | null };
      const code = exitCode === undefined ? 1 : exitCode;
      throw ocrWorkerFailure(stderr, code, "worker");
    } finally {
      clearInterval(timer);
    }
    const stats = parseOcrStats(stderr, args.workerCount ?? 1);
    if (stats) {
      if (acceleration && acceleration.env.LEX_OCR_ACCEL !== "openvino") this.ranOnCard = stats.accel !== null;
      if (!this.quiet) lastOcrRun = stats;
      args.collect?.push(stats);
    }
    writeOcrRunLog(pages, 0, stderr);
  }
}
