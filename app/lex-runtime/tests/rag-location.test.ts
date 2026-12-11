import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyPendingRagMoves, checkOldRagCopy, chosenRagDir, keptRagCopy, listRagDirectories, readRagLocation, removeOldRagCopy, requestRagLocation } from "../src/rag-location.js";
import { defaultCaseLawDbDir } from "../src/case-law-db.js";
import { defaultCoreLawDir } from "../src/core-law-index.js";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-rag-"));
  const env = { LOCALAPPDATA: path.join(root, "app"), LEX_DATA_DIR: path.join(root, "data") } as NodeJS.ProcessEnv;
  const current = defaultCaseLawDbDir(env);
  fs.mkdirSync(path.join(current, "texts"), { recursive: true });
  fs.writeFileSync(path.join(current, "case-law.sqlite"), "db");
  fs.writeFileSync(path.join(current, "texts", "a.txt"), "tekst");
  return { root, env, current };
}

describe("RAG location: move and point (Settings)", () => {
  it("moves at the next start: copies, checks, switches, removes the old directory", () => {
    const { root, env, current } = setup();
    const target = path.join(root, "drugi-dysk", "baza");
    requestRagLocation("caseLaw", current, target, "move", env);
    expect(defaultCaseLawDbDir(env)).toBe(current);
    const [result] = applyPendingRagMoves(env);
    expect(result).toMatchObject({ kind: "caseLaw", ok: true });
    expect(defaultCaseLawDbDir(env)).toBe(target);
    expect(fs.readFileSync(path.join(target, "texts", "a.txt"), "utf8")).toBe("tekst");
    expect(fs.existsSync(current)).toBe(false);
    expect(readRagLocation(env).pending).toEqual([]);
  });

  it("copies at the next start: switches to the copy, keeps the old directory until removed after a check", async () => {
    const { root, env, current } = setup();
    const target = path.join(root, "drugi-dysk", "kopia");
    requestRagLocation("caseLaw", current, target, "copy", env);
    expect(readRagLocation(env).pending?.[0]).toMatchObject({ keep: true });
    const [result] = applyPendingRagMoves(env);
    expect(result).toMatchObject({ ok: true });
    expect(result!.detail).toContain("dotychczasowy katalog zachowany");
    expect(defaultCaseLawDbDir(env)).toBe(target);
    expect(fs.readFileSync(path.join(current, "texts", "a.txt"), "utf8")).toBe("tekst");
    expect(keptRagCopy("caseLaw", env)).toMatchObject({ path: current, files: 2 });

    // The base in use lost a file of the old copy: the old one is not deleted.
    fs.rmSync(path.join(target, "texts", "a.txt"));
    expect(() => checkOldRagCopy("caseLaw", target, env)).toThrow("RAG_OLD_CURRENT_INCOMPLETE:");
    await expect(removeOldRagCopy("caseLaw", target, env)).rejects.toThrow("RAG_OLD_CURRENT_INCOMPLETE");
    expect(fs.existsSync(current)).toBe(true);
    // Nor while the old one is the place in use.
    expect(() => checkOldRagCopy("caseLaw", current, env)).toThrow("RAG_OLD_IN_USE");

    // Restored (and grown since the copy: sizes are not compared): checked and removed.
    fs.writeFileSync(path.join(target, "texts", "a.txt"), "tekst dłuższy");
    const removed = await removeOldRagCopy("caseLaw", target, env);
    expect(removed).toMatchObject({ path: current, files: 2 });
    expect(fs.existsSync(current)).toBe(false);
    expect(keptRagCopy("caseLaw", env)).toBeNull();
    await expect(removeOldRagCopy("caseLaw", target, env)).rejects.toThrow("RAG_OLD_NONE");
  });

  it("a plain move leaves nothing to remove", () => {
    const { root, env, current } = setup();
    requestRagLocation("caseLaw", current, path.join(root, "nowa"), "move", env);
    applyPendingRagMoves(env);
    expect(keptRagCopy("caseLaw", env)).toBeNull();
  });

  it("lists folders to choose from: subdirectories without hidden ones, the parent and the roots", () => {
    const { root } = setup();
    fs.mkdirSync(path.join(root, ".ukryty"));
    fs.mkdirSync(path.join(root, "$RECYCLE.BIN"));
    fs.writeFileSync(path.join(root, "plik.txt"), "x");
    const listing = listRagDirectories(root, "linux");
    expect(listing.path).toBe(root);
    expect(listing.parent).toBe(path.dirname(root));
    expect(listing.directories.map((entry) => entry.name)).toEqual(["data"]);
    expect(listing.roots).toContain("/");
    expect(listRagDirectories("/", "linux").parent).toBeNull();
    expect(listRagDirectories(null, "win32", (file) => file === "C:\\" || file === "D:\\").roots).toEqual(["C:\\", "D:\\"]);
  });

  it("points at a database already in another place; refuses a directory without one", () => {
    const { root, env, current } = setup();
    const other = path.join(root, "kopia");
    fs.mkdirSync(other);
    expect(() => requestRagLocation("caseLaw", current, other, "use", env)).toThrow("RAG_LOCATION_NO_DATABASE");
    fs.writeFileSync(path.join(other, "case-law.sqlite"), "db");
    requestRagLocation("caseLaw", current, other, "use", env);
    expect(chosenRagDir("caseLaw", env)).toBe(other);
    expect(fs.existsSync(current)).toBe(true);
  });

  it("refuses a relative, nested or non-empty target", () => {
    const { root, env, current } = setup();
    expect(() => requestRagLocation("caseLaw", current, "baza", "move", env)).toThrow("RAG_LOCATION_NOT_ABSOLUTE");
    expect(() => requestRagLocation("caseLaw", current, path.join(current, "pod"), "move", env)).toThrow("RAG_LOCATION_NESTED");
    const full = path.join(root, "pelny");
    fs.mkdirSync(full);
    fs.writeFileSync(path.join(full, "x"), "x");
    expect(() => requestRagLocation("caseLaw", current, full, "move", env)).toThrow("RAG_LOCATION_NOT_EMPTY");
  });

  it("a failed move keeps the old database in use", () => {
    const { root, env, current } = setup();
    requestRagLocation("caseLaw", current, path.join(root, "nowa"), "move", env);
    fs.rmSync(current, { recursive: true, force: true });
    const [result] = applyPendingRagMoves(env);
    expect(result).toMatchObject({ ok: false, detail: "RAG_MOVE_SOURCE_MISSING" });
    expect(chosenRagDir("caseLaw", env)).toBeNull();
  });

  it("the ELI copy has its own location", () => {
    const { root, env } = setup();
    const eli = defaultCoreLawDir(env);
    fs.mkdirSync(eli, { recursive: true });
    fs.writeFileSync(path.join(eli, "index.json"), "{}");
    requestRagLocation("coreLaw", eli, path.join(root, "eli"), "move", env);
    applyPendingRagMoves(env);
    expect(defaultCoreLawDir(env)).toBe(path.join(root, "eli"));
  });

  it("a move into an existing folder does not mkdir it (Windows: mkdir 'D:\\' gives EPERM)", () => {
    const { root, env, current } = setup();
    const disk = path.join(root, "dysk-d");
    fs.mkdirSync(disk);
    const real = fs.mkdirSync;
    // Windows answers mkdir of an existing drive root with EPERM, even with recursive (user 2026-12-09).
    const spy = vi.spyOn(fs, "mkdirSync").mockImplementation(((dir: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      if (path.resolve(String(dir)) === disk) throw Object.assign(new Error(`EPERM: operation not permitted, mkdir '${disk}'`), { code: "EPERM" });
      return real(dir, options);
    }) as typeof fs.mkdirSync);
    try {
      requestRagLocation("caseLaw", current, path.join(disk, "baza"), "move", env);
      const [result] = applyPendingRagMoves(env);
      expect(result).toMatchObject({ ok: true });
      expect(defaultCaseLawDbDir(env)).toBe(path.join(disk, "baza"));
    } finally {
      spy.mockRestore();
    }
  });

  it("a whole drive as the target becomes a LexMachina folder on it; a root move is never run or cleaned up", () => {
    const { env, current } = setup();
    const drive = path.parse(current).root;
    requestRagLocation("caseLaw", current, drive, "move", env);
    expect(readRagLocation(env).pending?.[0]?.to).toBe(path.join(drive, "LexMachina", "case-law-db"));
    // A pending root move left by an older version fails before touching anything.
    fs.writeFileSync(path.join(env.LOCALAPPDATA!, "LexMachina", "rag-location.json"), JSON.stringify({ pending: [{ kind: "caseLaw", from: current, to: drive }] }));
    const rm = vi.spyOn(fs, "rmSync");
    try {
      const [result] = applyPendingRagMoves(env);
      expect(result).toMatchObject({ ok: false, detail: "RAG_LOCATION_ROOT" });
      expect(rm).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(current, "case-law.sqlite"))).toBe(true);
    } finally {
      rm.mockRestore();
    }
  });
});

describe("Training folder and local AI models: move and install elsewhere (Settings)", () => {
  it("moves the training folder at the next start and points its saved paths at the new place", async () => {
    const { trainingRoot } = await import("../src/bielik-training.js");
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-loc-"));
    const env = { LOCALAPPDATA: path.join(root, "app") } as NodeJS.ProcessEnv;
    const current = trainingRoot(env);
    const weights = path.join(current, "models", "Bielik-11B-v3.2-Instruct");
    fs.mkdirSync(weights, { recursive: true });
    fs.writeFileSync(path.join(weights, "model-00001-of-00005.safetensors"), "wagi");
    fs.writeFileSync(path.join(current, "settings.json"), JSON.stringify({ baseModelDir: weights }));
    fs.mkdirSync(path.join(current, "learned"));
    fs.writeFileSync(path.join(current, "learned", "speakleash--Bielik.json"), JSON.stringify({ adapterDir: path.join(current, "runs", "r1", "lora") }));
    const target = path.join(root, "D", "trening");
    requestRagLocation("training", current, target, "move", env);
    expect(trainingRoot(env)).toBe(current);
    const [result] = applyPendingRagMoves(env);
    expect(result).toMatchObject({ kind: "training", ok: true });
    expect(trainingRoot(env)).toBe(target);
    expect(fs.existsSync(current)).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(target, "settings.json"), "utf8")).baseModelDir).toBe(path.join(target, "models", "Bielik-11B-v3.2-Instruct"));
    expect(JSON.parse(fs.readFileSync(path.join(target, "learned", "speakleash--Bielik.json"), "utf8")).adapterDir).toBe(path.join(target, "runs", "r1", "lora"));
  });

  it("points the local AI at an empty folder (installation elsewhere), not at a folder with other files", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-ai-loc-"));
    const env = { LOCALAPPDATA: path.join(root, "app") } as NodeJS.ProcessEnv;
    const current = path.join(root, "app", "LexMachina", "local-ai");
    const fresh = path.join(root, "E", "modele");
    requestRagLocation("localAi", current, fresh, "use", env);
    expect(chosenRagDir("localAi", env)).toBe(fresh);
    const other = path.join(root, "E", "inne");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "zdjecie.jpg"), "x");
    expect(() => requestRagLocation("localAi", fresh, other, "use", env)).toThrow("RAG_LOCATION_NOT_EMPTY");
    // The case-law base still needs its database to be pointed at.
    expect(() => requestRagLocation("caseLaw", path.join(root, "c"), path.join(root, "pusty"), "use", env)).toThrow("RAG_LOCATION_NO_DATABASE");
  });
});
