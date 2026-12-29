import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Compiled Python modules of the installed application, outside its own folder. The installers leave out
 * __pycache__ (the files are locked by checksum) and the sidecar forbids writing them, so every start of
 * the OCR and name-recognition processes compiled Paddle, Torch and Stanza from source again (measured
 * 2026-12-29: 13.8 s before the first page against 2.5 s). One folder per application version.
 */
export function pythonCacheRoot(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "pyc") : path.join(os.homedir(), ".lex-machina", "pyc");
}

/** Set before the first Python process starts; only in the installed application. Returns the folder in use. */
export function configurePythonCache(version: string, env: NodeJS.ProcessEnv = process.env, root = pythonCacheRoot(env)): string | null {
  if (!env.LEX_RUNTIME_ROOT || env.LEX_PYTHON_CACHE === "off") return null;
  const dir = path.join(root, version);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch {
    return null;
  }
  for (const name of fs.readdirSync(root)) {
    // Only this function's own folders, named by a version.
    if (name !== version && /^\d+\.\d+\.\d+$/u.test(name)) fs.rm(path.join(root, name), { recursive: true, force: true }, () => undefined);
  }
  env.PYTHONPYCACHEPREFIX = dir;
  delete env.PYTHONDONTWRITEBYTECODE;
  return dir;
}

/** The OCR models need this much; with less free the first document fills the cache instead. */
const PRIME_FREE_MEMORY = 5 * 1024 ** 3;

/**
 * Loads the OCR modules and models once per version, at low priority, and ends: the first document finds
 * them compiled and in the system's file cache. Nothing stays in memory.
 */
export function primeOcr(
  dir: string,
  worker: string,
  options: { python?: string; env?: NodeJS.ProcessEnv; freeMemory?: number } = {}
): Promise<boolean> {
  const marker = path.join(dir, "ocr-ready");
  if (fs.existsSync(marker) || (options.freeMemory ?? os.freemem()) < PRIME_FREE_MEMORY) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(options.python ?? process.env.LEX_OCR_PYTHON ?? "python3", [worker, "--prime"], {
      stdio: "ignore",
      windowsHide: true,
      env: { ...(options.env ?? process.env), LEX_OCR_ACCEL: "off", LEX_OCR_THREADS: "1", OMP_NUM_THREADS: "1" }
    });
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
    } catch {
      // At the usual priority.
    }
    const stop = () => child.kill();
    process.once("exit", stop);
    const timer = setTimeout(stop, 10 * 60_000);
    timer.unref();
    const end = (ok: boolean) => {
      clearTimeout(timer);
      process.off("exit", stop);
      if (ok) {
        try {
          fs.writeFileSync(marker, "");
        } catch {
          // Tried again at the next start.
        }
      }
      resolve(ok);
    };
    child.once("error", () => end(false));
    child.once("exit", (code) => end(code === 0));
  });
}
