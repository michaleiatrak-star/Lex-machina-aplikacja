import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it } from "vitest";
import { CaseLawFile } from "../src/case-law-db.js";

// The runtime answers on one thread: a write that reads a whole table of millions of rows stops the
// window, the sign-in included (user 2026-12-23: os error 10060 after 120 s on the sign-in screen).
let directory = "", file = "";
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-slow-"));
  file = path.join(directory, "a.sqlite");
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
const card = (id: string) => ({ source: "SAOS", sourceId: id, court: "Sąd", courtType: "COMMON", division: null, signatures: [`I C ${id}/20`], date: "2020-01-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "x", modified: null }) as never;

it("no statement by a document's id reads a whole table", () => {
  new CaseLawFile(file).close();
  const db = new DatabaseSync(file);
  for (const table of ["signatures", "links", "provisions", "provisions_done", "publication_votes", "doc_facts", "fts_rows", "documents"]) {
    const plan = (db.prepare(`EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE id = 'a'`).all() as Array<{ detail: string }>).map((row) => row.detail).join(" ");
    expect(plan, table).not.toMatch(/\bSCAN\b/u);
  }
  db.close();
});

it("full-text rows stored before their names were kept are named, then deleted by number", () => {
  const first = new CaseLawFile(file);
  for (const id of ["1", "2", "3"]) first.upsert(card(id), `przedawnienie roszczenia numer ${id} `.repeat(4), []);
  first.close();
  // As an older version left it.
  const old = new DatabaseSync(file);
  old.exec("DELETE FROM fts_rows; DELETE FROM case_law_meta WHERE key LIKE 'fts_rows%'");
  old.close();
  const held = new CaseLawFile(file);
  expect(held.ftsRowsReady()).toBe(false);
  let parts = 0;
  while (held.backfillFtsRows(2)) parts += 1;
  expect(parts).toBeGreaterThan(0);
  expect(held.ftsRowsReady()).toBe(true);
  expect(held.searchRanked("przedawnienie", 10, {})).toHaveLength(3);
  expect(held.removeDocument("SAOS:2")).toBe(true);
  held.upsert({ ...(card("1") as object), kind: "postanowienie" } as never, "zupełnie inny tekst orzeczenia o zachowku", []);
  held.close();
  const after = new DatabaseSync(file);
  expect((after.prepare("SELECT id FROM documents_fts ORDER BY id").all() as Array<{ id: string }>).map((row) => row.id)).toEqual(["SAOS:1", "SAOS:3"]);
  expect(after.prepare("SELECT id FROM documents_fts WHERE documents_fts MATCH 'zachowku'").all()).toHaveLength(1);
  after.close();
});

it("a new database needs no naming", () => {
  const held = new CaseLawFile(file);
  expect(held.ftsRowsReady()).toBe(true);
  held.close();
});
