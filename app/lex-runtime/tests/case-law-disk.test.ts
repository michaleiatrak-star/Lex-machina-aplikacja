import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { CaseLawDatabase, CaseLawFile, caseLawDisk, hasCaseLawDatabase, setSharedCaseLawDatabase, sharedCaseLawDatabase } from "../src/case-law-db.js";
import { DiskWatch } from "../src/disk-answers.js";

// runtime.log of 2026-12-17..23: the bases on an external disk D:, "disk I/O error", then a sign-in
// that waited over 120 s; only a restart of the application helped.
const made: string[] = [];
const directory = () => {
  const made_ = fs.mkdtempSync(path.join(os.tmpdir(), "lex-disk-"));
  made.push(made_);
  return made_;
};
afterEach(() => {
  setSharedCaseLawDatabase(null);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const item of made.splice(0)) fs.rmSync(item, { recursive: true, force: true });
});

it("a disk that does not answer is known after the wait, asked by one read at a time, and known again when back", async () => {
  let release = () => {};
  const read = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  const watch = new DiskWatch(() => ["x"], read, 30);
  expect(await watch.check()).toBe(false);
  expect(watch.answers).toBe(false);
  expect(await watch.check(60_000)).toBe(false);
  expect(read).toHaveBeenCalledTimes(1);
  release();
  await vi.waitFor(() => expect(watch.answers).toBe(true));
  expect(await watch.check(60_000)).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);
});

it("a missing disk does not answer, a present one does", async () => {
  const file = path.join(directory(), "a.sqlite");
  fs.writeFileSync(file, "x".repeat(10_000));
  expect(await new DiskWatch(() => [file]).check()).toBe(true);
  expect(await new DiskWatch(() => [`${file}.none`]).check()).toBe(false);
});

it("while the disk is silent nothing opens the database on the runtime's thread", () => {
  const home = directory();
  const database = new CaseLawDatabase(home);
  setSharedCaseLawDatabase(database);
  expect(sharedCaseLawDatabase()).toBe(database);
  vi.spyOn(caseLawDisk, "answers", "get").mockReturnValue(false);
  expect(sharedCaseLawDatabase()).toBeNull();
  expect(hasCaseLawDatabase(home)).toBe(false);
  expect(() => new CaseLawDatabase(home)).toThrow("CASE_LAW_DISK_NOT_ANSWERING");
  vi.restoreAllMocks();
  expect(sharedCaseLawDatabase()).toBe(database);
  database.close();
});

it("after a disk error the database is opened anew, without a restart", () => {
  const home = directory();
  vi.stubEnv("LEX_CASE_LAW_DB_DIR", home);
  const database = new CaseLawDatabase(home);
  setSharedCaseLawDatabase(database);
  vi.spyOn(CaseLawFile.prototype, "bySignature");
  const inner = (database as unknown as { catalog: { db: { exec(sql: string): void; prepare(sql: string): unknown } } }).catalog.db;
  // SQLite's own words for a read the disk refused, thrown by a statement.
  inner.exec("CREATE TEMP TABLE t (a); CREATE TEMP TRIGGER g BEFORE INSERT ON t BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END;");
  expect(() => inner.exec("INSERT INTO t VALUES (1)")).toThrow("disk I/O error");
  const again = sharedCaseLawDatabase();
  expect(again).not.toBeNull();
  expect(again).not.toBe(database);
  expect(again!.bySignature("I C 1/20")).toEqual([]);
  expect(sharedCaseLawDatabase()).toBe(again);
  again!.close();
});
