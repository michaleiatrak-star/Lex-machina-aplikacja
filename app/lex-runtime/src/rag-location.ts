import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Where the local RAG lives (case-law database, ELI copy) and moving it (user 2026-12-01: "opcja
 * przenoszenia bazy RAG i wskazania jej nowej lokalizacji"). A move runs at the next start, before
 * anything opens the SQLite files: copy, compare every file's size, switch, then delete the old.
 * "Use" points at a database already there (another disk, a copy from another computer).
 */
// training: the Bielik training folder (downloaded base weights, runs with checkpoints, the trained
// GGUF, the ledger of what was learned); localAi: the local AI (GGUF models, llama.cpp). User
// 2026-12-11: "miejsce zapisu wag i modelu, przeniesienie na inna lokalizacje lub instalacja w innym
// jak domyslnym miejscu".
export type RagKind = "caseLaw" | "coreLaw" | "training" | "localAi";
export const RAG_KINDS: RagKind[] = ["caseLaw", "coreLaw", "training", "localAi"];
export const isRagKind = (value: unknown): value is RagKind => typeof value === "string" && (RAG_KINDS as string[]).includes(value);
// keep: a copy (user 2026-12-08: "przez kopiowanie do miejsca docelowego"): the old directory stays.
export type RagMove = { kind: RagKind; from: string; to: string; keep?: boolean };
export type RagLocationMode = "move" | "copy" | "use";
export type RagLocationFile = {
  caseLawDir?: string;
  coreLawDir?: string;
  trainingDir?: string;
  localAiDir?: string;
  pending?: RagMove[];
  lastResult?: { at: string; kind: RagKind; ok: boolean; detail: string };
  // The old directory left after a copy (or a move that could not delete it), until the user
  // removes it in Settings (user 2026-12-08: "po sprawdzeniu i walidacji opcja usunięcia starej bazy").
  kept?: Partial<Record<RagKind, string>>;
};

// What shows the data is there (any one of the names).
const MARKER: Record<RagKind, string[]> = {
  // The catalogue and the files of each kind of document (case-law-db.ts CASE_LAW_GROUPS).
  caseLaw: ["case-law.sqlite", "case-law-orzeczenia.sqlite", "case-law-interpretacje.sqlite", "case-law-prawo-miejscowe.sqlite", "case-law-organy.sqlite", "case-law-sejm.sqlite"],
  coreLaw: ["index.json"],
  training: ["settings.json", "runs", "models", "learned"],
  localAi: ["config.json", "models"]
};
const DIR_KEY = { caseLaw: "caseLawDir", coreLaw: "coreLawDir", training: "trainingDir", localAi: "localAiDir" } as const satisfies Record<RagKind, keyof RagLocationFile>;
// Models and training data can start in a new, empty place: what is downloaded or trained later goes there.
const FRESH_ALLOWED: RagKind[] = ["training", "localAi"];
const hasData = (dir: string, kind: RagKind) => MARKER[kind].some((name) => fs.existsSync(path.join(dir, name)));
const isEmptyDir = (dir: string) => !fs.existsSync(dir) || (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0);
// A whole drive ("D:\\") is never the directory itself: the base goes to a folder on it (user 2026-12-09:
// a move to D: failed with "EPERM: operation not permitted, mkdir 'D:\\'").
const ROOT_SUBDIR: Record<RagKind, string> = {
  caseLaw: path.join("LexMachina", "case-law-db"),
  coreLaw: path.join("LexMachina", "core-law"),
  training: path.join("LexMachina", "bielik-training"),
  localAi: path.join("LexMachina", "local-ai")
};
const isRoot = (dir: string) => path.parse(dir).root === dir;

export function ragLocationFile(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "rag-location.json") : path.join(os.homedir(), ".lex-machina", "rag-location.json");
}

export function readRagLocation(env: NodeJS.ProcessEnv = process.env): RagLocationFile {
  try {
    return JSON.parse(fs.readFileSync(ragLocationFile(env), "utf8")) as RagLocationFile;
  } catch {
    return {};
  }
}

function writeRagLocation(next: RagLocationFile, env: NodeJS.ProcessEnv = process.env): void {
  const file = ragLocationFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 1));
  fs.renameSync(`${file}.tmp`, file);
}

/** The chosen directory of one kind, when the user set one (an environment variable still wins). */
export function chosenRagDir(kind: RagKind, env: NodeJS.ProcessEnv = process.env): string | null {
  const value = readRagLocation(env)[DIR_KEY[kind]];
  return value?.trim() ? path.resolve(value) : null;
}

function files(root: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!fs.existsSync(root)) return out;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.set(path.relative(root, full), fs.statSync(full).size);
    }
  };
  walk(root);
  return out;
}

export function directorySize(root: string): { files: number; bytes: number } {
  const all = files(root);
  return { files: all.size, bytes: [...all.values()].reduce((sum, size) => sum + size, 0) };
}

const inside = (child: string, parent: string) => {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

/** Checks a request; throws RAG_LOCATION_* with the reason. Returns the resolved target. */
export function validateRagTarget(kind: RagKind, current: string, target: string, mode: RagLocationMode): string {
  if (!target.trim() || !path.isAbsolute(target.trim())) throw new Error("RAG_LOCATION_NOT_ABSOLUTE");
  const chosen = path.resolve(target.trim());
  const fresh = FRESH_ALLOWED.includes(kind);
  const resolved = (mode !== "use" || fresh) && isRoot(chosen) ? path.join(chosen, ROOT_SUBDIR[kind]) : chosen;
  if (resolved === path.resolve(current)) throw new Error("RAG_LOCATION_SAME");
  if (mode === "use") {
    // Training data and local models may also start in an empty folder (installation elsewhere).
    if (hasData(resolved, kind) || (fresh && isEmptyDir(resolved))) {
      if (inside(resolved, current) || inside(current, resolved)) throw new Error("RAG_LOCATION_NESTED");
      return resolved;
    }
    throw new Error(fresh ? "RAG_LOCATION_NOT_EMPTY" : "RAG_LOCATION_NO_DATABASE");
  }
  if (inside(resolved, current) || inside(current, resolved)) throw new Error("RAG_LOCATION_NESTED");
  if (fs.existsSync(resolved) && fs.readdirSync(resolved).length) throw new Error("RAG_LOCATION_NOT_EMPTY");
  return resolved;
}

/**
 * Records the change; a move or a copy waits for the next start, "use" switches the path for the
 * next start. A copy leaves the old directory in place (a backup, or the same base on another disk).
 */
export function requestRagLocation(kind: RagKind, current: string, target: string, mode: RagLocationMode, env: NodeJS.ProcessEnv = process.env): RagLocationFile {
  const resolved = validateRagTarget(kind, current, target, mode);
  const state = readRagLocation(env);
  const pending = (state.pending ?? []).filter((move) => move.kind !== kind);
  const next: RagLocationFile = mode === "use"
    ? { ...state, pending, [DIR_KEY[kind]]: resolved }
    : { ...state, pending: [...pending, { kind, from: path.resolve(current), to: resolved, ...(mode === "copy" ? { keep: true } : {}) }] };
  writeRagLocation(next, env);
  return next;
}

export function cancelRagMove(kind: RagKind, env: NodeJS.ProcessEnv = process.env): RagLocationFile {
  const state = readRagLocation(env);
  const next = { ...state, pending: (state.pending ?? []).filter((move) => move.kind !== kind) };
  writeRagLocation(next, env);
  return next;
}

/**
 * At start, before the databases open: each pending move is copied, checked file by file
 * (same names and sizes), switched, and only then the old directory is removed. A failed
 * copy leaves the old one in use and removes the partial copy.
 */
export function applyPendingRagMoves(env: NodeJS.ProcessEnv = process.env): Array<{ kind: RagKind; ok: boolean; detail: string }> {
  const state = readRagLocation(env);
  const results: Array<{ kind: RagKind; ok: boolean; detail: string }> = [];
  if (!state.pending?.length) return results;
  let next: RagLocationFile = { ...state, pending: [] };
  for (const move of state.pending) {
    // Only what this move created is removed after a failure, never a drive root or a directory that was there.
    let created = false;
    try {
      if (isRoot(path.resolve(move.to))) throw new Error("RAG_LOCATION_ROOT");
      if (!fs.existsSync(move.from)) throw new Error("RAG_MOVE_SOURCE_MISSING");
      // An empty target directory (allowed by validateRagTarget) is removed first: cpSync with
      // errorOnExist refuses an existing directory on some Node versions (EEXIST in CI on Node 22).
      if (fs.existsSync(move.to)) {
        if (fs.readdirSync(move.to).length) throw new Error("RAG_LOCATION_NOT_EMPTY");
        fs.rmdirSync(move.to);
      }
      // The parent is created only when missing: mkdir of an existing drive root fails on Windows with
      // EPERM (not EEXIST), also with recursive, so a move to "D:\\baza" never started.
      const parent = path.dirname(move.to);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      created = true;
      fs.cpSync(move.from, move.to, { recursive: true, errorOnExist: true, force: false });
      const before = files(move.from), after = files(move.to);
      const mismatch = [...before].find(([name, size]) => after.get(name) !== size);
      if (mismatch) throw new Error(`RAG_MOVE_VERIFY_FAILED:${mismatch[0]}`);
      // Training and local AI keep absolute paths in their JSON files (the base weights folder, the
      // adapter a "tylko nowe" run continues from, the model files): they now point at the new place.
      if (FRESH_ALLOWED.includes(move.kind)) rewritePaths(move.to, move.from);
      next = { ...next, [DIR_KEY[move.kind]]: move.to };
      next = { ...next, kept: { ...next.kept, [move.kind]: move.from } };
      writeRagLocation(next, env);
      // The new place is already in use: a failure to delete the old copy (for example a
      // write-protected program folder) must not undo the move, only be reported.
      let leftOld = move.keep ? `; kopia: dotychczasowy katalog zachowany (${move.from})` : "";
      if (!move.keep) {
        try {
          fs.rmSync(move.from, { recursive: true, force: true });
          const kept = { ...next.kept };
          delete kept[move.kind];
          next = { ...next, kept };
        } catch {
          leftOld = `; stary katalog nie został usunięty: ${move.from}`;
        }
      }
      const size = directorySize(move.to);
      results.push({ kind: move.kind, ok: true, detail: `${size.files} plików, ${(size.bytes / 1024 ** 2).toFixed(0)} MB${leftOld}` });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (created && !isRoot(path.resolve(move.to))) fs.rmSync(move.to, { recursive: true, force: true });
      results.push({ kind: move.kind, ok: false, detail });
    }
  }
  const last = results.at(-1);
  writeRagLocation({ ...next, ...(last ? { lastResult: { at: new Date().toISOString(), ...last } } : {}) }, env);
  for (const result of results) process.stderr.write(`RAG_MOVE:${result.kind}:${result.ok ? "OK" : "FAILED"}:${result.detail.slice(0, 200)}\n`);
  return results;
}

/** In every JSON file under `root` (skipping model weights), the old directory becomes the new one. */
export function rewritePaths(root: string, from: string): number {
  const to = path.resolve(root), old = path.resolve(from);
  // As written in JSON: backslashes doubled on Windows.
  const pairs: Array<[string, string]> = [[JSON.stringify(old).slice(1, -1), JSON.stringify(to).slice(1, -1)]];
  if (old.includes("\\")) pairs.push([old.replaceAll("\\", "/"), to.replaceAll("\\", "/")]);
  let changed = 0;
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /\.json$/iu.test(entry.name) && fs.statSync(full).size < 64 * 1024 ** 2) {
        const text = fs.readFileSync(full, "utf8");
        let next = text;
        for (const [a, b] of pairs) next = next.split(a).join(b);
        if (next !== text) {
          fs.writeFileSync(full, next);
          changed += 1;
        }
      }
    }
  };
  walk(to);
  return changed;
}

/**
 * Checks the old directory before it is deleted. It must not be the place in use and must not hold
 * or sit in it. The place in use must hold the database marker and every file of the old copy.
 * Sizes are not compared, because the base in use keeps growing after the copy. The copy itself
 * was compared file by file when it was made. Throws RAG_OLD_* with the reason.
 */
export function checkOldRagCopy(kind: RagKind, current: string, env: NodeJS.ProcessEnv = process.env): { path: string; files: number; bytes: number } {
  const old = readRagLocation(env).kept?.[kind];
  if (!old || !fs.existsSync(old)) throw new Error("RAG_OLD_NONE");
  const resolved = path.resolve(old), inUse = path.resolve(current);
  if (resolved === inUse) throw new Error("RAG_OLD_IN_USE");
  if (inside(resolved, inUse) || inside(inUse, resolved)) throw new Error("RAG_OLD_NESTED");
  if (!hasData(inUse, kind)) throw new Error("RAG_OLD_CURRENT_NO_DATABASE");
  const now = files(inUse);
  const missing = [...files(resolved).keys()].find((name) => !now.has(name));
  if (missing) throw new Error(`RAG_OLD_CURRENT_INCOMPLETE:${missing}`);
  return { path: resolved, ...directorySize(resolved) };
}

/** Deletes the old directory after checkOldRagCopy and forgets it. */
export async function removeOldRagCopy(kind: RagKind, current: string, env: NodeJS.ProcessEnv = process.env): Promise<{ path: string; files: number; bytes: number }> {
  const checked = checkOldRagCopy(kind, current, env);
  await fs.promises.rm(checked.path, { recursive: true, force: true });
  const state = readRagLocation(env);
  const kept = { ...state.kept };
  delete kept[kind];
  writeRagLocation({ ...state, kept }, env);
  return checked;
}

/** The old directory the user may remove, if one is left (a stale entry is dropped). */
export function keptRagCopy(kind: RagKind, env: NodeJS.ProcessEnv = process.env): { path: string; files: number; bytes: number } | null {
  const old = readRagLocation(env).kept?.[kind];
  if (!old) return null;
  if (!fs.existsSync(old)) {
    const state = readRagLocation(env);
    const kept = { ...state.kept };
    delete kept[kind];
    writeRagLocation({ ...state, kept }, env);
    return null;
  }
  return { path: old, ...directorySize(old) };
}

/**
 * Directories for choosing a new place in Settings (the app has no system folder dialog, and in
 * server mode the place is on the server's disks, not the browser's computer): the subdirectories
 * of `dir`, its parent and the roots (drives on Windows). Hidden and unreadable entries are left out.
 */
export type RagDirectoryListing = { path: string; parent: string | null; directories: Array<{ name: string; path: string }>; roots: string[] };

export function listRagDirectories(dir: string | null, platform: NodeJS.Platform = process.platform, exists: (file: string) => boolean = fs.existsSync): RagDirectoryListing {
  const roots = platform === "win32"
    ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `${letter}:\\`).filter((root) => exists(root))
    : ["/", os.homedir()];
  const start = dir?.trim() && path.isAbsolute(dir.trim()) ? path.resolve(dir.trim()) : roots[0] ?? os.homedir();
  let directories: Array<{ name: string; path: string }> = [];
  try {
    directories = fs.readdirSync(start, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("$"))
      .map((entry) => ({ name: entry.name, path: path.join(start, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, "pl"))
      .slice(0, 500);
  } catch {
    // no access: the user goes up or to another root
  }
  const parent = path.dirname(start);
  return { path: start, parent: parent === start ? null : parent, directories, roots };
}
