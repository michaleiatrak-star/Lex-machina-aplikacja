import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { documentWork } from "../src/document-work.js";
import { OCR_ACCEL_MODELS } from "../src/ocr/ocr-acceleration.js";
import { OcrCpuEngineManager, setOcrCpuEngine, threadCandidates } from "../src/ocr/ocr-cpu-engine.js";
import { OneAtATime } from "../src/ocr/ocr-measurement.js";
import { LocalPaddleOcrEngine, lastOcrRunStats, ocrWorkerCount, OCR_OPENVINO_WORKER_MEMORY_BYTES } from "../src/ocr/paddle-ocr-engine.js";

const GB = 1024 ** 3;
const TEXT = Array.from({ length: 60 }, (_, index) => `wiersz ${index}`);
let dir: string;
let fixture: string;
const models = [...OCR_ACCEL_MODELS];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-ocr-cpu-test-"));
  fixture = path.join(dir, "bench.pdf");
  fs.writeFileSync(fixture, "%PDF");
  OCR_ACCEL_MODELS.splice(0, OCR_ACCEL_MODELS.length, { filename: "m.onnx", url: "u", sha256: "s", bytes: 1 });
});
afterEach(() => {
  OCR_ACCEL_MODELS.splice(0, OCR_ACCEL_MODELS.length, ...models);
  setOcrCpuEngine(null);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A manager whose package and networks are already in place; `speed(engine, threads)` in seconds. */
function manager(cpus: number, speed: (engine: string, threads: number) => number, text: (engine: string) => string[] = () => TEXT, busy = () => 0) {
  const root = path.join(dir, "cpu");
  const made = new OcrCpuEngineManager(root, path.join(dir, "models"), { platform: "win32", arch: "x64", fixture, cpus, load: async () => ({ cpus, busy: busy(), freeMemory: 16 * GB }) });
  fs.mkdirSync(path.join(root, "openvino", "openvino"), { recursive: true });
  fs.writeFileSync(path.join(root, "openvino", "openvino", "__init__.py"), "");
  fs.mkdirSync(path.join(dir, "models"), { recursive: true });
  fs.writeFileSync(path.join(dir, "models", "m.onnx"), "x");
  fs.writeFileSync(path.join(root, "ocr-cpu.json"), JSON.stringify({ revision: "openvino-2026.5.1-f32-v1", cpus, wheel: made.wheel!.sha256 }));
  const reads: string[] = [];
  made.reader = async (_data, _pages, engine, threads) => {
    const name = engine ? "openvino" : "paddle";
    reads.push(`${name}:${threads}`);
    return { seconds: speed(name, threads), pages: [text(name).join("\n")], used: engine !== null };
  };
  return { made, reads };
}

describe("OCR on the processor: engine and threads measured on this computer", () => {
  it("OpenVINO faster with the same text, and half of the cores faster still", async () => {
    const { made, reads } = manager(28, (engine, threads) => (engine === "paddle" ? 100 : { 28: 60, 14: 40, 7: 45 }[threads]!));
    expect(await made.autoSetup()).toBe("DONE");
    expect(made.status().choice).toMatchObject({ engine: "openvino", threads: 14, paddleSeconds: 100, openvinoSeconds: 60, seconds: 40 });
    expect(made.environment()?.env.LEX_OCR_ACCEL).toBe("openvino");
    expect(made.threads()).toBe(14);
    expect(reads).toEqual(["paddle:28", "openvino:28", "openvino:14", "openvino:7"]);
    expect(await made.autoSetup()).toBe("SKIPPED");
    made.engineCrashed();
    expect(made.environment()).toBeNull();
  });

  it("another text, no real gain or a broken engine: Paddle stays; a small gain keeps all threads", async () => {
    const other = manager(8, (engine) => (engine === "paddle" ? 100 : 40), (engine) => (engine === "paddle" ? TEXT : TEXT.map((line, index) => (index < 5 ? "inny" : line))));
    await other.made.autoSetup();
    expect(other.made.status().choice).toMatchObject({ engine: "paddle", threads: 8 });
    expect(other.made.environment()).toBeNull();
    fs.rmSync(path.join(dir, "cpu"), { recursive: true });
    const slow = manager(8, (engine, threads) => (engine === "openvino" ? 95 : threads === 4 ? 93 : 100));
    await slow.made.autoSetup();
    expect(slow.made.status().choice).toMatchObject({ engine: "paddle", threads: 8 });
    fs.rmSync(path.join(dir, "cpu"), { recursive: true });
    const broken = manager(4, () => 10);
    const read = broken.made.reader!;
    broken.made.reader = async (data, pages, engine, threads) => { if (engine) throw new Error("OCR_ENGINE_FAILED"); return read(data, pages, engine, threads); };
    expect(await broken.made.autoSetup()).toBe("DONE");
    expect(broken.made.status().choice).toMatchObject({ engine: "paddle", openvinoSeconds: null });
  });

  it("stopped by the user's work or a busy computer: the readings made so far stay, the next call goes on", async () => {
    let busy = 0;
    const { made, reads } = manager(8, (engine) => (engine === "paddle" ? 100 : 50), () => TEXT, () => busy);
    const read = made.reader!;
    let interrupt = true;
    made.reader = async (data, pages, engine, threads) => {
      if (engine && interrupt) await documentWork.foreground(async () => undefined);
      return read(data, pages, engine, threads);
    };
    expect(await made.autoSetup()).toBe("FAILED");
    interrupt = false;
    busy = 0.9;
    expect(await made.autoSetup()).toBe("FAILED");
    expect(made.threads()).toBeNull();
    busy = 0;
    expect(await made.autoSetup()).toBe("DONE");
    expect(reads.filter((name) => name === "paddle:8")).toHaveLength(1);
  });

  it("thread counts, memory of an OpenVINO process, and one reading at a time", async () => {
    expect([28, 8, 4, 2].map(threadCandidates)).toEqual([[28, 14, 7], [8, 4], [4], [2]]);
    const room = { pages: 20, cpus: 8, freeMemory: 14 * GB };
    expect([ocrWorkerCount(room), ocrWorkerCount({ ...room, workerMemory: OCR_OPENVINO_WORKER_MEMORY_BYTES })]).toEqual([4, 3]);
    const gate = new OneAtATime();
    const order: string[] = [];
    const step = (name: string, fail = false) => gate.alone(async () => {
      order.push(`+${name}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`-${name}`);
      if (fail) throw new Error(name);
    });
    await Promise.allSettled([step("a", true), step("b")]);
    expect(order).toEqual(["+a", "-a", "+b", "-b"]);
  });

  it("a document gets the chosen engine and threads; after a crash of the process Paddle reads it; waiting is not reading", async () => {
    const worker = path.join(dir, "worker.cjs");
    const log = path.join(dir, "log");
    fs.writeFileSync(worker, `
const fs = require("node:fs"); const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
fs.appendFileSync(${JSON.stringify(log)}, process.env.LEX_OCR_ACCEL + ":" + process.env.LEX_OCR_THREADS + "\\n");
if (process.env.CRASH && process.env.LEX_OCR_ACCEL === "openvino") process.kill(process.pid, "SIGKILL");
process.stderr.write('LEX_OCR_STATS {"loadSeconds":0,"pageSeconds":[0.1],"threads":1,"mkldnn":true,"accel":null,"openvino":true}\\n');
fs.writeFileSync(arg("--output"), JSON.stringify(arg("--pages").split(",").map((page) => ({ page: Number(page), text: "x" }))));
`);
    let crashed = 0;
    setOcrCpuEngine({ environment: () => (crashed ? null : { env: { LEX_OCR_ACCEL: "openvino" }, maxWorkers: 6 }), threads: () => 1, engineCrashed: () => { crashed += 1; } });
    const engine = new LocalPaddleOcrEngine({ python: process.execPath, workerPath: worker });
    await engine.recognizePages(new Uint8Array([37]), [1]);
    expect(lastOcrRunStats()).toMatchObject({ openvino: true, accel: null });
    process.env.CRASH = "1";
    try {
      expect(await engine.recognizePages(new Uint8Array([37]), [1])).toHaveLength(1);
    } finally {
      delete process.env.CRASH;
    }
    expect(crashed).toBe(1);
    if (!process.env.LEX_OCR_THREADS && os.availableParallelism() > 1) expect(fs.readFileSync(log, "utf8").trim().split("\n")).toEqual(["openvino:1", "openvino:1", "off:1"]);
    expect((await engine.benchmarkRead(new Uint8Array([37]), [1], null, 1)).seconds).toBeCloseTo(0.1);
  });
});
