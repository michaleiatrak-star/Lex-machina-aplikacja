import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { SemanticIndex } from "../src/case-law-semantic.js";
import { resetCaseLawSource } from "../src/case-law-sync.js";

const card = (source: "KIO" | "UODO", sourceId: string, signature: string) => ({
  source, sourceId, court: "Organ", courtType: "AUTHORITY", division: null, signatures: [signature], date: "2026-11-02",
  kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: `orzeczenie ${signature}`, url: null, modified: null
});

// User 2026-12-03: "opcja resetu źródła (w razie np. awarii i konieczności budowy od nowa)".
describe("reset of one case-law source", () => {
  it("removes the source's documents, signatures, full-text rows, state and vectors, and nothing of another source", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-reset-"));
    const db = new CaseLawDatabase(dir);
    db.upsert(card("KIO", "1", "KIO 101/26"), "tekst zamówienie publiczne", [{ kind: "CITES_ACT", target: "DU/2026/793", label: null }]);
    db.upsert(card("KIO", "2", "KIO 102/26"), "tekst drugi", []);
    db.upsert(card("UODO", "1", "DKN.5110.1.2026"), "tekst ochrona danych", []);
    db.saveState("KIO", { page: 7 });
    db.saveState("KIO:extra", { at: "x" });
    db.saveState("KIOSK", { keep: true });
    db.saveState("UODO", { page: 3 });
    const index = new SemanticIndex(path.join(dir, "sem"), { embed: async () => [] } as never);
    const vectors = (index as unknown as { db: { prepare: (sql: string) => { run: (...args: unknown[]) => void } } }).db;
    for (const id of ["KIO:1", "KIO:2", "UODO:1"]) vectors.prepare("INSERT INTO vectors (id, vec) VALUES (?, ?)").run(id, new Uint8Array(4));

    expect(db.resetSource("KIO")).toBe(2);
    expect(index.forgetSource("KIO")).toBe(2);

    expect(db.count("KIO")).toBe(0);
    expect(db.count("UODO")).toBe(1);
    expect(db.bySignature("KIO 101/26")).toEqual([]);
    expect(db.search("zamówienie")).toEqual([]);
    expect(db.search("ochrona").map((item) => item.id)).toEqual(["UODO:1"]);
    expect(db.related("KIO:1").cites).toEqual([]);
    expect(db.state("KIO")).toBeNull();
    expect(db.state("KIO:extra")).toBeNull();
    expect(db.state("KIOSK")).toEqual({ keep: true });
    expect(db.state("UODO")).toEqual({ page: 3 });
    expect(index.count()).toBe(1);
    db.close();
    index.close();
  });

  it("an unknown source is refused", () => {
    expect(resetCaseLawSource("NIEMA")).toEqual({ status: "UNKNOWN" });
  });
});
