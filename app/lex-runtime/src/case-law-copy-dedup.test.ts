import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-copy-dedup-")));
const now = () => new Date("2026-12-15T12:00:00Z");
const TEXT = "Sygn. akt II GSK 100/24 WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ Dnia 5 marca 2025 r. Naczelny Sąd Administracyjny oddala skargę kasacyjną wojewódzkiego funduszu ochrony środowiska.";
const card = (source: "CBOSA" | "SP", sourceId: string, origin?: string) => ({
  source, sourceId, court: "Naczelny Sąd Administracyjny", courtType: "ADMINISTRATIVE" as const, division: null,
  signatures: ["II GSK 100/24"], date: "2025-03-05", kind: "Wyrok", judges: [], keywords: [], legalBases: [],
  summary: null, url: null, modified: null, ...(origin ? { origin } : {})
});

describe("one text of a ruling across bases and copies", () => {
  it("a copy yields to another base's copy of the same ruling", () => {
    const db = database();
    db.upsert(card("SP", "copy-a", "hf:JuDDGES/pl-court-raw@abc"), TEXT, []);
    expect(db.otherCopies("CBOSA", ["II GSK 100/24"], "2025-03-05", "Wyrok", TEXT.replace("WYROK", "W Y R O K"))).toEqual(["SP:copy-a"]);
    // Another ruling under the same signature (other text) is not a copy of it.
    expect(db.otherCopies("CBOSA", ["II GSK 100/24"], "2025-03-05", "Wyrok", "Zupełnie inny wyrok innego sądu w sprawie podatku od nieruchomości i jego zwrotu.")).toEqual([]);
  });

  it("an original read from its source removes the other base's copy", async () => {
    const db = database();
    db.upsert(card("SP", "copy-a", "hf:JuDDGES/pl-court-raw@abc"), TEXT, []);
    const { SyncContext } = await import("./case-law-sync.js");
    const ctx = new SyncContext(db, async () => new Response(""), 1, 0, now);
    expect(ctx.store(card("CBOSA", "ORIG1"), TEXT)).toBe(true);
    expect(db.holds("SP", "copy-a")).toBe(false);
    expect(db.holds("CBOSA", "ORIG1")).toBe(true);
  });
});
