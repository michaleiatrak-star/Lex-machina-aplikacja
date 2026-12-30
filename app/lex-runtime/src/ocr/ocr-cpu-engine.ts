import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { IDLE_BUSY, measureLoad, type Load } from "../background-load.js";
import { documentWork } from "../document-work.js";
import { downloadVerified, sizeOf, type FetchLike, type VerifiedFile } from "../verified-download.js";
import { benchmarkFixture, compareReadings, OCR_ACCEL_MIN_GAIN, OCR_ACCEL_MODELS, unpackWheel, type OcrAccelEnvironment } from "./ocr-acceleration.js";
import { ocrMeasurement } from "./ocr-measurement.js";

/**
 * How OCR works on the processor of this computer: the engine (Paddle with oneDNN, or OpenVINO with the same
 * networks) and the number of threads. Nothing is assumed: the same pages are read each way here, once, in the
 * background. OpenVINO is used only when faster with the same text, fewer threads only when faster (processors
 * with fast and economical cores can lose time on all of them).
 */

const PYPI = "https://files.pythonhosted.org/packages";
// The official packages (Apache-2.0) for the Python of the installers and of the server image.
export const OPENVINO_PACKAGES: Record<string, VerifiedFile> = {
  "win32-x64": {
    filename: "openvino-2026.5.1-23908-cp313-cp313-win_amd64.whl",
    url: `${PYPI}/07/45/5d3717a5400f50923584d3ee2c4a18bc637965d2ce535e71f9e29cce94b2/openvino-2026.5.1-23908-cp313-cp313-win_amd64.whl`,
    bytes: 87603846,
    sha256: "1640e3b5c5c9b43c74ad75b6bd04da657b1302f3bab6cdb46372b3a362bb6b6d"
  },
  "linux-x64": {
    filename: "openvino-2026.5.1-23908-cp313-cp313-manylinux_2_28_x86_64.whl",
    url: `${PYPI}/96/64/af9e527e236ab98e420230743bded3dcb059e6d11f244e928982a4b1689a/openvino-2026.5.1-23908-cp313-cp313-manylinux_2_28_x86_64.whl`,
    bytes: 60611128,
    sha256: "8a237a208e312063189f97240c7f706382c6e5044ea5d30a0fc1c0ffe7df2d06"
  }
};
/** Lines that must read the same; the weights and the precision are the same, so nearly all do. */
export const OCR_CPU_MIN_SAME_LINES = 0.98;
/** Fewer threads than all: only for a gain larger than the spread between two readings. */
export const OCR_THREADS_MIN_GAIN = 0.9;
const PAGES = [1, 2];
const REVISION = "openvino-2026.5.1-f32-v1";

export type OcrCpuReader = (
  data: Uint8Array, pages: number[], engine: OcrAccelEnvironment | null, threads: number
) => Promise<{ seconds: number; pages: string[]; used: boolean }>;

type Reading = { seconds: number; pages: string[]; used: boolean };
export type OcrCpuChoice = {
  engine: "paddle" | "openvino";
  threads: number;
  paddleSeconds: number;
  openvinoSeconds: number | null;
  seconds: number;
  lines: number;
  sameLines: number;
  measuredAt: string;
};
type Stored = { revision?: string; cpus?: number; wheel?: string; readings?: Record<string, Reading>; choice?: OcrCpuChoice };
export type OcrCpuStatus = { supported: boolean; state: "IDLE" | "WORKING"; choice: OcrCpuChoice | null; error?: string };

/** The thread counts worth trying: all, half and a quarter of the logical cores, at least four. */
export function threadCandidates(cpus: number): number[] {
  return [...new Set([cpus, Math.floor(cpus / 2), Math.floor(cpus / 4)])].filter((value) => value === cpus || value >= 4);
}

export class OcrCpuEngineManager {
  readonly wheel: VerifiedFile | null;
  reader: OcrCpuReader | null = null;
  private working = false;
  private error: string | undefined;
  private failedAt = 0;
  // OpenVINO ended the reading process here: Paddle until the application starts anew.
  private crashed = false;
  private readonly python: string;
  private readonly fixture: string;
  private readonly cpus: number;
  private readonly load: () => Promise<Load>;

  constructor(
    readonly dir: string,
    /** The converted networks, shared with the graphics card (ocr-acceleration.ts). */
    private readonly modelDir: string,
    options: { platform?: string; arch?: string; python?: string; fixture?: string; cpus?: number; load?: () => Promise<Load> } = {}
  ) {
    this.wheel = OPENVINO_PACKAGES[`${options.platform ?? process.platform}-${options.arch ?? process.arch}`] ?? null;
    this.python = options.python ?? process.env.LEX_OCR_PYTHON ?? "python3";
    this.fixture = options.fixture ?? benchmarkFixture();
    this.cpus = options.cpus ?? os.availableParallelism?.() ?? os.cpus().length;
    this.load = options.load ?? measureLoad;
  }

  private get packageDir(): string {
    return path.join(this.dir, "openvino");
  }

  private stored(): Stored {
    try {
      const value = JSON.parse(fs.readFileSync(path.join(this.dir, "ocr-cpu.json"), "utf8")) as Stored;
      // Another version of the engine or another processor: measured anew.
      return value.revision === REVISION && value.cpus === this.cpus ? value : {};
    } catch {
      return {};
    }
  }

  private store(change: Stored): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const file = path.join(this.dir, "ocr-cpu.json");
    fs.writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...this.stored(), ...change, revision: REVISION, cpus: this.cpus }, null, 2)}\n`);
    fs.renameSync(`${file}.tmp`, file);
  }

  installed(): boolean {
    return this.wheel !== null && this.stored().wheel === this.wheel.sha256 &&
      fs.existsSync(path.join(this.packageDir, "openvino", "__init__.py")) &&
      OCR_ACCEL_MODELS.every((file) => sizeOf(path.join(this.modelDir, file.filename)) === file.bytes);
  }

  private openvino(): OcrAccelEnvironment {
    return { env: { LEX_OCR_ACCEL: "openvino", LEX_OCR_ONNX_DIR: this.modelDir, LEX_OCR_OV_DIR: this.packageDir }, maxWorkers: 6 };
  }

  /** The worker environment while OpenVINO is the engine chosen here. */
  environment(): OcrAccelEnvironment | null {
    return !this.crashed && this.stored().choice?.engine === "openvino" && this.installed() ? this.openvino() : null;
  }

  /** The threads of one process alone; null until measured. */
  threads(): number | null {
    return this.stored().choice?.threads ?? null;
  }

  engineCrashed(): void {
    this.crashed = true;
  }

  status(): OcrCpuStatus {
    return { supported: this.wheel !== null, state: this.working ? "WORKING" : "IDLE", choice: this.stored().choice ?? null, ...(this.error ? { error: this.error } : {}) };
  }

  /** Once per computer; an interrupted measurement keeps the readings it has and goes on at the next call. */
  async autoSetup(fetchImpl?: FetchLike, now = Date.now()): Promise<"SKIPPED" | "DONE" | "FAILED"> {
    if (!this.wheel || !this.reader || this.working || this.stored().choice || process.env.LEX_OCR_ACCEL_AUTO === "off") return "SKIPPED";
    if (this.failedAt && now - this.failedAt < 24 * 60 * 60_000) return "SKIPPED";
    this.working = true;
    this.error = undefined;
    try {
      if (!this.installed()) await this.install(fetchImpl);
      await this.measure();
      return "DONE";
    } catch (error) {
      this.error = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      // The user's work came first: tried again at the next call, not a day later.
      if (!this.error.startsWith("OCR_CPU_MEASURE_INTERRUPTED")) this.failedAt = now;
      return "FAILED";
    } finally {
      this.working = false;
    }
  }

  private async install(fetchImpl?: FetchLike): Promise<void> {
    fs.mkdirSync(this.modelDir, { recursive: true });
    fs.mkdirSync(this.dir, { recursive: true });
    for (const file of OCR_ACCEL_MODELS) await downloadVerified(file, path.join(this.modelDir, file.filename), "OCR_CPU", undefined, fetchImpl);
    const wheel = path.join(this.dir, this.wheel!.filename);
    await downloadVerified(this.wheel!, wheel, "OCR_CPU", undefined, fetchImpl);
    fs.rmSync(this.packageDir, { recursive: true, force: true });
    await unpackWheel(this.python, wheel, this.packageDir);
    fs.rmSync(wheel, { force: true });
    this.store({ wheel: this.wheel!.sha256 });
  }

  private async reading(engine: "paddle" | "openvino", threads: number): Promise<Reading> {
    const name = `${engine}:${threads}`;
    const known = this.stored().readings?.[name];
    if (known) return known;
    const data = new Uint8Array(fs.readFileSync(this.fixture));
    const result = await documentWork.background(() => ocrMeasurement.alone(async () => {
      if ((await this.load()).busy > IDLE_BUSY * 2) throw new Error("OCR_CPU_MEASURE_INTERRUPTED:BUSY");
      const before = documentWork.foregroundStarts;
      const read = await this.reader!(data, PAGES, engine === "openvino" ? this.openvino() : null, threads)
        // OpenVINO that does not work here is an answer, not a failed measurement.
        .catch((error: unknown) => {
          if (engine === "paddle") throw error;
          return { seconds: 0, pages: [], used: false };
        });
      if (documentWork.foregroundStarts !== before) throw new Error("OCR_CPU_MEASURE_INTERRUPTED");
      return read;
    }));
    this.store({ readings: { ...this.stored().readings, [name]: result } });
    return result;
  }

  private async measure(): Promise<void> {
    const paddle = await this.reading("paddle", this.cpus);
    const openvino = await this.reading("openvino", this.cpus);
    const { lines, same } = compareReadings(paddle.pages, openvino.pages);
    const sameText = (pages: string[]) => {
      const compared = compareReadings(paddle.pages, pages);
      return compared.lines > 0 && compared.same / compared.lines >= OCR_CPU_MIN_SAME_LINES;
    };
    const engine = openvino.used && sameText(openvino.pages) && openvino.seconds <= paddle.seconds * OCR_ACCEL_MIN_GAIN ? "openvino" : "paddle";
    const all = engine === "openvino" ? openvino : paddle;
    let best = { threads: this.cpus, seconds: all.seconds };
    for (const threads of threadCandidates(this.cpus).slice(1)) {
      const read = await this.reading(engine, threads);
      const works = engine === "paddle" || read.used;
      if (works && sameText(read.pages) && read.seconds <= all.seconds * OCR_THREADS_MIN_GAIN && read.seconds < best.seconds) best = { threads, seconds: read.seconds };
    }
    const round = (value: number) => Math.round(value * 10) / 10;
    this.store({ choice: {
      engine, threads: best.threads, seconds: round(best.seconds), paddleSeconds: round(paddle.seconds),
      openvinoSeconds: openvino.used ? round(openvino.seconds) : null, lines, sameLines: same, measuredAt: new Date().toISOString()
    }, readings: {} });
    // Paddle stays: the unused package gives its space back (hundreds of MB).
    if (engine === "paddle") fs.rmSync(this.packageDir, { recursive: true, force: true });
  }
}

let chosen: Pick<OcrCpuEngineManager, "environment" | "threads" | "engineCrashed"> | null = null;
/** What every OCR engine of this process uses while it reads on the processor. */
export const setOcrCpuEngine = (manager: typeof chosen): void => { chosen = manager; };
export const ocrCpuEngine = (): typeof chosen => chosen;
