import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { OcrServePool } from "../src/ocr/ocr-serve-pool.js";
import { configurePythonCache, primeOcr } from "../src/python-cache.js";

const roots: string[] = [];
const temp = () => {
  roots.push(fs.mkdtempSync(path.join(os.tmpdir(), "lex-pyc-")));
  return roots.at(-1)!;
};
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("skompilowane moduły Pythona poza folderem aplikacji (2026-12-29)", () => {
  it("zainstalowana aplikacja: Python zapisuje je w folderze wersji, folder aplikacji zostaje bez zmian", () => {
    const root = temp();
    const app = temp();
    fs.writeFileSync(path.join(app, "modul.py"), "X = 1\n");
    const env: NodeJS.ProcessEnv = { ...process.env, LEX_RUNTIME_ROOT: app, PYTHONDONTWRITEBYTECODE: "1" };
    const dir = configurePythonCache("1.2.3", env, root)!;
    expect(spawnSync("python3", ["-c", "import modul"], { cwd: app, env }).status).toBe(0);
    expect(fs.readdirSync(app)).toEqual(["modul.py"]);
    expect(fs.readdirSync(dir, { recursive: true }).some((name) => /modul\..*\.pyc$/u.test(String(name)))).toBe(true);
  });

  it("zostaje tylko folder bieżącej wersji; cudzych folderów nie rusza; poza instalacją bez zmian", async () => {
    const root = temp();
    fs.mkdirSync(path.join(root, "1.2.2"));
    fs.mkdirSync(path.join(root, "inne"));
    configurePythonCache("1.2.3", { LEX_RUNTIME_ROOT: root }, root);
    await expect.poll(() => fs.readdirSync(root).sort()).toEqual(["1.2.3", "inne"]);
    const env = { PYTHONDONTWRITEBYTECODE: "1" };
    expect(configurePythonCache("1.2.3", env, root)).toBeNull();
    expect(env).toEqual({ PYTHONDONTWRITEBYTECODE: "1" });
  });

  it("przygotowanie OCR raz na wersję; po błędzie ponawiane, przy małej pamięci pomijane", async () => {
    const dir = temp();
    const worker = path.join(dir, "worker.py");
    const log = path.join(dir, "log");
    const run = (code: number, freeMemory = 8 * 1024 ** 3) => {
      fs.writeFileSync(worker, `import sys\nopen(${JSON.stringify(log)}, "a").write(sys.argv[1])\nsys.exit(${code})\n`);
      return primeOcr(dir, worker, { python: "python3", freeMemory });
    };
    expect(await run(0, 1024 ** 3)).toBe(false);
    expect(fs.existsSync(log)).toBe(false);
    expect(await run(3)).toBe(false);
    expect(await run(0)).toBe(true);
    expect(await run(0)).toBe(false);
    expect(fs.readFileSync(log, "utf8")).toBe("--prime--prime");
  });

  it("modele OCR zostają dłużej tylko przy wolnej pamięci", async () => {
    const dir = temp();
    const worker = path.join(dir, "serve.py");
    fs.writeFileSync(worker, 'import json, sys\nfor line in sys.stdin:\n    i = json.loads(line)["id"]\n    print("LEX_OCR_JOB_END", i, file=sys.stderr, flush=True)\n    print("LEX_OCR_JOB_DONE", i, flush=True)\n');
    const pool = new OcrServePool(180_000);
    await pool.run({ key: "a", python: "python3", workerArgs: [worker], env: process.env, job: {}, onStderr: () => undefined }).done;
    pool.reap(Date.now() + 300_000, 12 * 1024 ** 3);
    expect(pool.size).toBe(1);
    pool.reap(Date.now() + 300_000, 3 * 1024 ** 3);
    expect(pool.size).toBe(0);
  });
});
