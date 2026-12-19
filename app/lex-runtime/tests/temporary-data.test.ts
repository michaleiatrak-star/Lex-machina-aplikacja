import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeScanned, scanTemporary, temporaryEnv, TEMP_MIN_AGE_MS } from "../src/temporary-data.js";

const made: string[] = [];
function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tempdata-test-"));
  made.push(dir);
  return dir;
}
function write(file: string, bytes = 10, ageMs = 0): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes));
  if (ageMs) {
    const at = (Date.now() - ageMs) / 1000;
    fs.utimesSync(file, at, at);
  }
  return file;
}
function age(target: string, ageMs: number): void {
  const at = (Date.now() - ageMs) / 1000;
  fs.utimesSync(target, at, at);
}
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const base = tmp();
  const root = path.join(base, "training");
  const system = path.join(base, "systemtmp");
  const hf = path.join(base, "hf");
  write(path.join(root, "2026-12-01", "state.json"));
  write(path.join(root, "2026-12-01", "tmp", "datasets", "json", "cache.arrow"), 1000);
  write(path.join(root, "2026-12-01", "state.json.tmp"), 5);
  write(path.join(root, "2026-12-02", "state.json"));
  write(path.join(root, "2026-12-02", "tmp", "sys", "x"), 300);
  write(path.join(root, "tmp-prep", "sys", "pip-build", "a"), 50);
  write(path.join(root, "models", "Bielik", ".cache", "huggingface", "download", "model-1.safetensors.0a1b2c3d.incomplete"), 400, 2 * 3600e3);
  write(path.join(root, "models", "Bielik", ".cache", "huggingface", "download", "model-2.safetensors.incomplete"), 400, 2 * 3600e3);
  write(path.join(hf, "hub", "models--x", "blobs", "abc.deadbeef.incomplete"), 20, 60e3);
  write(path.join(hf, "datasets", "json", "default", "data.arrow"), 2000);
  write(path.join(system, "lex-stt-old", "a.wav"), 70);
  age(path.join(system, "lex-stt-old"), TEMP_MIN_AGE_MS + 1000);
  write(path.join(system, "lex-stt-new", "a.wav"), 70);
  write(path.join(system, "torchinductor_user", "k"), 90);
  age(path.join(system, "torchinductor_user"), TEMP_MIN_AGE_MS + 1000);
  write(path.join(system, "other-program", "k"), 90);
  age(path.join(system, "other-program"), TEMP_MIN_AGE_MS + 1000);
  write(path.join(system, "LexMachinaOpen", "open_x.pdf"), 30);
  age(path.join(system, "LexMachinaOpen"), TEMP_MIN_AGE_MS + 1000);
  return { root, system, env: { HF_HOME: hf } as NodeJS.ProcessEnv };
}

describe("temporary data", () => {
  it("finds the leftovers of runs, preparations, downloads, the datasets cache and the system temp", () => {
    const { root, system, env } = fixture();
    const scan = scanTemporary({ trainingRoot: root, systemTemp: system, env });
    const found = scan.items.map((item) => `${item.kind}:${path.relative(path.dirname(root), item.path)}:${item.own}`).sort();
    expect(found).toEqual([
      "APP_TEMP:systemtmp/lex-stt-old:true",
      "DATASETS_CACHE:hf/datasets/json:false",
      "DOWNLOAD_PART:training/models/Bielik/.cache/huggingface/download/model-1.safetensors.0a1b2c3d.incomplete:true",
      "PREP_TEMP:training/tmp-prep:true",
      "RUN_TEMP:training/2026-12-01/tmp:true",
      "RUN_TEMP:training/2026-12-02/tmp:true",
      "STATE_PART:training/2026-12-01/state.json.tmp:true",
      "TORCH_CACHE:systemtmp/torchinductor_user:false"
    ]);
    expect(scan.bytes).toBe(1000 + 5 + 300 + 50 + 400 + 2000 + 70 + 90);
    expect(scan.ownBytes).toBe(1000 + 5 + 300 + 50 + 400 + 70);
  });

  it("never lists a folder in use", () => {
    const { root, system, env } = fixture();
    const scan = scanTemporary({ trainingRoot: root, systemTemp: system, env, busy: [path.join(root, "2026-12-02", "tmp"), path.join(root, "tmp-prep")] });
    expect(scan.items.some((item) => item.path.includes("2026-12-02"))).toBe(false);
    expect(scan.items.some((item) => item.kind === "PREP_TEMP")).toBe(false);
  });

  it("the automatic sweep removes only the application's own, the button everything found", () => {
    const { root, system, env } = fixture();
    const own = removeScanned(scanTemporary({ trainingRoot: root, systemTemp: system, env }), true);
    expect(own.removed).toBe(6);
    expect(fs.existsSync(path.join(root, "2026-12-01", "state.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, "models", "Bielik", ".cache", "huggingface", "download", "model-2.safetensors.incomplete"))).toBe(true);
    expect(fs.existsSync(path.join(system, "lex-stt-new"))).toBe(true);
    expect(fs.existsSync(path.join(system, "torchinductor_user"))).toBe(true);
    const left = scanTemporary({ trainingRoot: root, systemTemp: system, env });
    expect(left.items.map((item) => item.kind).sort()).toEqual(["DATASETS_CACHE", "TORCH_CACHE"]);
    removeScanned(left, false);
    expect(scanTemporary({ trainingRoot: root, systemTemp: system, env }).items).toEqual([]);
    expect(fs.existsSync(path.join(system, "other-program"))).toBe(true);
    expect(fs.existsSync(path.join(system, "LexMachinaOpen"))).toBe(true);
  });

  it("gives a process every temporary path under one folder", () => {
    const dir = path.join(tmp(), "run", "tmp");
    const env = temporaryEnv(dir);
    for (const key of ["TMPDIR", "TEMP", "TMP", "HF_DATASETS_CACHE", "TORCHINDUCTOR_CACHE_DIR", "TRITON_CACHE_DIR"]) {
      expect(env[key]!.startsWith(dir)).toBe(true);
      expect(fs.existsSync(env[key]!)).toBe(true);
    }
  });
});
