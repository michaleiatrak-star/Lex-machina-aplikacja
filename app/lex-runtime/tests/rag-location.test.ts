import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyPendingRagMoves, chosenRagDir, readRagLocation, requestRagLocation } from "../src/rag-location.js";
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
});
