import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Temporary data the application leaves behind (user 2026-12-19: "oczyszczenie z pamięci w tmp przy
 * treningu i wyszukiwanie zbędnych danych tymczasowych w systemie"). Each training run and preparation
 * gets its own temporary folder (TMP/TEMP/TMPDIR, the datasets cache, torch/triton caches), removed when
 * it ends; what a crash or a killed process leaves is found here and removed automatically (OWN) or
 * from Settings (SHARED: caches other programs may also use, rebuilt when needed).
 */
export type TemporaryKind =
  | "RUN_TEMP" // <training root>/<run>/tmp of a run not running
  | "PREP_TEMP" // <training root>/tmp-prep of a preparation not running
  | "STATE_PART" // <run>/state.json.tmp of an interrupted write
  | "DOWNLOAD_PART" // "<name>.<8 hex>.incomplete" of an interrupted Hugging Face download
  | "APP_TEMP" // lex-* folders in the system temp of a process that did not finish
  | "DATASETS_CACHE" // datasets' json cache of runs before 0.2.87 (load_dataset wrote it to the HF cache)
  | "TORCH_CACHE"; // torchinductor_* / pip-* in the system temp

export type TemporaryItem = { kind: TemporaryKind; path: string; bytes: number; own: boolean };
export type TemporaryScan = { items: TemporaryItem[]; bytes: number; ownBytes: number };

// Left by a process of this application in the system temp (mkdtemp prefixes in the runtime).
// LexMachinaOpen cleans itself (workspace-routes cleanupOpenCopies); lex-tools-*.sock belongs to the running runtime.
const APP_PREFIXES = /^(lex-stt-|lex-check-browser-|lex-account-|lex-grok-auth-)/u;
const SHARED_PREFIXES = /^(torchinductor_|pip-(?:build|install|req|unpack|ephem|target|modern|wheel)-)/u;
const ORPHAN_PART = /\.[0-9a-f]{8}\.incomplete$/u;
// Not touched while possibly in use: folders in the system temp younger than a day, downloads younger than an hour.
export const TEMP_MIN_AGE_MS = 24 * 3600 * 1000;
export const PART_MIN_AGE_MS = 3600 * 1000;

/** The environment a training or preparation process runs with: every temporary file under `dir`. */
export function temporaryEnv(dir: string): Record<string, string> {
  const sub = (name: string) => {
    const target = path.join(dir, name);
    fs.mkdirSync(target, { recursive: true });
    return target;
  };
  const tmp = sub("sys");
  return {
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    HF_DATASETS_CACHE: sub("datasets"),
    TORCHINDUCTOR_CACHE_DIR: sub("torchinductor"),
    TRITON_CACHE_DIR: sub("triton"),
    PIP_NO_CACHE_DIR: "1"
  };
}

/** Removes a temporary folder; a file still held (Windows, a process just killed) stays for the next scan. */
export function removeTemporary(target: string): boolean {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    return !fs.existsSync(target);
  } catch {
    return false;
  }
}

export function folderBytes(target: string): number {
  let total = 0;
  const stack = [target];
  while (stack.length) {
    const current = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (!stat.isDirectory()) {
      total += stat.size;
      continue;
    }
    try {
      for (const name of fs.readdirSync(current)) stack.push(path.join(current, name));
    } catch {
      // unreadable: not counted
    }
  }
  return total;
}

function entries(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function olderThan(target: string, ms: number, now: number): boolean {
  try {
    return now - fs.statSync(target).mtimeMs >= ms;
  } catch {
    return false;
  }
}

function hfHome(env: NodeJS.ProcessEnv): string {
  return env.HF_HOME?.trim() || path.join(env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache"), "huggingface");
}

export type ScanOptions = {
  trainingRoot: string;
  // Folders in use now (the running run's folder, the preparation's): never listed.
  busy?: string[];
  env?: NodeJS.ProcessEnv;
  systemTemp?: string;
  now?: number;
};

export function scanTemporary(options: ScanOptions): TemporaryScan {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const busy = (options.busy ?? []).map((item) => path.resolve(item));
  const inUse = (target: string) => busy.some((dir) => path.resolve(target) === dir || path.resolve(target).startsWith(dir + path.sep));
  const items: TemporaryItem[] = [];
  const add = (kind: TemporaryKind, target: string, own: boolean, bytes?: number) => {
    if (inUse(target)) return;
    items.push({ kind, path: target, own, bytes: bytes ?? folderBytes(target) });
  };
  const root = options.trainingRoot;
  for (const run of entries(root).filter((entry) => entry.isDirectory())) {
    const dir = path.join(root, run.name);
    if (run.name === "tmp-prep") {
      add("PREP_TEMP", dir, true);
      continue;
    }
    if (fs.existsSync(path.join(dir, "tmp"))) add("RUN_TEMP", path.join(dir, "tmp"), true);
    if (fs.existsSync(path.join(dir, "state.json.tmp"))) add("STATE_PART", path.join(dir, "state.json.tmp"), true);
  }
  // Interrupted downloads: the models/ folders and the Hugging Face cache.
  const downloads = [
    ...entries(path.join(root, "models")).filter((entry) => entry.isDirectory()).map((entry) => path.join(root, "models", entry.name, ".cache", "huggingface", "download")),
    path.join(hfHome(env), "hub")
  ];
  for (const top of downloads) {
    const stack = [top];
    while (stack.length) {
      const current = stack.pop()!;
      for (const entry of entries(current)) {
        const target = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(target);
        else if (entry.isFile() && ORPHAN_PART.test(entry.name) && olderThan(target, PART_MIN_AGE_MS, now)) {
          // "<name>.incomplete" (no hex) is resumed by bielik_prepare.py and stays.
          add("DOWNLOAD_PART", target, true, fs.statSync(target).size);
        }
      }
    }
  }
  const datasets = env.HF_DATASETS_CACHE?.trim() || path.join(hfHome(env), "datasets");
  if (fs.existsSync(path.join(datasets, "json"))) add("DATASETS_CACHE", path.join(datasets, "json"), false);
  const temp = options.systemTemp ?? os.tmpdir();
  for (const entry of entries(temp)) {
    const target = path.join(temp, entry.name);
    if (!olderThan(target, TEMP_MIN_AGE_MS, now)) continue;
    if (APP_PREFIXES.test(entry.name)) add("APP_TEMP", target, true);
    else if (entry.isDirectory() && SHARED_PREFIXES.test(entry.name)) add("TORCH_CACHE", target, false);
  }
  const bytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const ownBytes = items.filter((item) => item.own).reduce((sum, item) => sum + item.bytes, 0);
  return { items, bytes, ownBytes };
}

/** Removes the items found; `ownOnly` (automatic sweep) leaves the shared caches. */
export function removeScanned(scan: TemporaryScan, ownOnly: boolean): { removed: number; bytes: number } {
  let removed = 0;
  let bytes = 0;
  for (const item of scan.items) {
    if (ownOnly && !item.own) continue;
    if (removeTemporary(item.path)) {
      removed += 1;
      bytes += item.bytes;
    }
  }
  return { removed, bytes };
}
