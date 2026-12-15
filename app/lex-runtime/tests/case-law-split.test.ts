import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseLawDatabase, CaseLawFile, caseLawFiles, readCaseLawRows, type CaseLawSource } from "../src/case-law-db.js";
import { citationCounts } from "../src/bielik-case-law-canon.js";

const card = (source: CaseLawSource, sourceId: string, signature: string, court: string, date = "2024-05-01") => ({
  source, sourceId, court, courtType: "COMMON", division: null, signatures: [signature], date,
  kind: "wyrok", judges: [], keywords: ["podatek"], legalBases: [], summary: `teza ${signature}`, url: null, modified: null
});
const TEXT = `WYROK
Sąd Najwyższy oddala skargę kasacyjną.
UZASADNIENIE
Sąd Najwyższy zważył, co następuje.
Pojęcie wydatków użyte w art. 16 ust. 1 pkt 4 u.p.d.o.p. należy rozumieć szeroko, podatek nie przysługuje.`;

/** A database made before the split: every document in case-law.sqlite. */
function legacy(dir: string): void {
  const old = new CaseLawFile(path.join(dir, "case-law.sqlite"));
  old.upsert(card("SN", "1", "III CZP 1/24", "Sąd Najwyższy"), TEXT, []);
  old.upsert(card("SN", "2", "III CZP 2/24", "Sąd Najwyższy", "2024-06-01"), TEXT, []);
  old.upsert(card("CBOSA", "n1", "II FSK 5/23", "Naczelny Sąd Administracyjny"), TEXT, []);
  old.upsert(card("EUREKA", "e1", "0114-KDIP.1", "Dyrektor KIS"), `${TEXT} Por. III CZP 1/24.`, [{ kind: "CITES_CASE", target: "III CZP 1/24", label: null }]);
  old.upsert(card("DZU", "d1", "DZU-1", "Rada Gminy"), "uchwała w sprawie podatku od nieruchomości", []);
  old.upsert(card("KIO", "k1", "KIO 1/24", "Krajowa Izba Odwoławcza"), "odwołanie podatek", [{ kind: "CITES_CASE", target: "III CZP 1/24", label: null }]);
  old.saveState("SN", { page: 9 });
  old.close();
}

afterEach(() => vi.restoreAllMocks());

// User 2026-12-15: "podział bazy orzecznictwa i interpretacji", then "Dziel bazę po wydaniu".
describe("case-law database split into files by kind of document", () => {
  it("reads a database made before the split, moves it in portions and answers the same after", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-split-"));
    legacy(dir);
    const sizeBefore = fs.statSync(path.join(dir, "case-law.sqlite")).size;
    const db = new CaseLawDatabase(dir);
    expect(db.splitStatus()).toEqual({ done: false, remaining: 6, blocked: null });
    const before = {
      counts: db.documentCounts(),
      search: db.search("podatek", 20).map((item) => item.id).sort(),
      line: db.provisionLine("16 ust 1 pkt 4 ").total,
      citedBy: db.related("SN:1").citedBy.map((item) => item.id).sort()
    };
    expect(before.counts).toEqual({ CBOSA: 1, SN: 2, EUREKA: 1, KIO: 1, DZU: 1 });
    expect(before.citedBy).toEqual(["EUREKA:e1", "KIO:k1"]);

    // A document stored before the split, read again unchanged: moved to its file, not stored twice.
    expect(db.upsert(card("SN", "1", "III CZP 1/24", "Sąd Najwyższy"), TEXT, [])).toBe(false);
    expect(db.splitStatus().remaining).toBe(5);
    expect(db.count("SN")).toBe(2);
    // Read across the old file and the new one meanwhile.
    expect(db.list("SN", null, 0, 10).cards.map((item) => item.id)).toEqual(["SN:2", "SN:1"]);
    expect(db.list("SN", null, 1, 1)).toEqual({ total: 2, cards: [expect.objectContaining({ id: "SN:1" })] });

    let steps = 0;
    while (db.splitStep(1)) steps += 1;
    expect(steps).toBeGreaterThanOrEqual(5);
    expect(db.splitStatus()).toEqual({ done: true, remaining: 0, blocked: null });
    // The old file gives its space back (VACUUM and the checkpoint of its log).
    expect(fs.statSync(path.join(dir, "case-law.sqlite")).size).toBeLessThan(sizeBefore);
    expect(caseLawFiles(dir).map((file) => path.basename(file)).sort()).toEqual([
      "case-law-interpretacje.sqlite", "case-law-orzeczenia.sqlite", "case-law-prawo-miejscowe.sqlite", "case-law.sqlite"
    ]);
    // The catalogue keeps the state and no document.
    const raw = new DatabaseSync(path.join(dir, "case-law.sqlite"), { readOnly: true });
    expect((raw.prepare("SELECT COUNT(*) AS n FROM documents").get() as { n: number }).n).toBe(0);
    raw.close();
    expect(db.state("SN")).toEqual({ page: 9 });

    expect(db.documentCounts()).toEqual(before.counts);
    expect(db.search("podatek", 20).map((item) => item.id).sort()).toEqual(before.search);
    expect(db.search("podatek", 20, { sources: ["DZU"] }).map((item) => item.id)).toEqual(["DZU:d1"]);
    expect(db.provisionLine("16 ust 1 pkt 4 ").total).toBe(before.line);
    // An interpretation and a KIO ruling cite an SN ruling held in another file.
    expect(db.related("SN:1").citedBy.map((item) => item.id).sort()).toEqual(before.citedBy);
    expect(db.provisionLine("16 ust 1 pkt 4 ", { sources: ["SN"] }).mostCited[0]).toEqual(expect.objectContaining({ signature: "III CZP 1/24", citedBy: 2 }));
    expect(db.byProvision("16 ust 1 pkt 4 ").map((item) => item.card.id)).toEqual(["SN:2", "CBOSA:n1", "EUREKA:e1", "SN:1"]);
    expect(db.bySignature("II FSK 5/23").map((item) => item.card.id)).toEqual(["CBOSA:n1"]);
    expect(db.semanticCount("BASE")).toBe(3);
    expect([...db.passages("", "BASE")].map((item) => item.id)).toEqual(["CBOSA:n1", "SN:1", "SN:2"]);
    expect(db.searchHybrid("podatek", 3, ["DZU:d1", "SN:2"]).map((item) => item.id)).toContain("DZU:d1");
    expect([...db.exportLines()].length).toBe(1 + 6 + 1);
    expect(db.courts("SN")).toEqual([{ court: "Sąd Najwyższy", documents: 2 }]);

    // New documents go to their file; a reset removes a source from it and its state.
    db.upsert(card("SEJM", "s1", "SEJM-1", "Sejm"), "opinia", []);
    expect(fs.existsSync(path.join(dir, "case-law-sejm.sqlite"))).toBe(true);
    expect(db.resetSource("SN")).toBe(2);
    expect(db.count("SN")).toBe(0);
    expect(db.state("SN")).toBeNull();
    db.close();

    // Opened again: the split is done, every file is read.
    const again = new CaseLawDatabase(dir);
    expect(again.splitStatus().done).toBe(true);
    expect(again.count()).toBe(5);
    expect([...readCaseLawRows<{ id: string }>(dir, "SELECT id FROM documents ORDER BY id")].map((row) => row.id)).toEqual(["CBOSA:n1", "DZU:d1", "EUREKA:e1", "KIO:k1", "SEJM:s1"]);
    again.close();
  });

  it("waits for room on the disk before moving a source, and says how much it needs", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-split-"));
    legacy(dir);
    const db = new CaseLawDatabase(dir);
    const statfs = vi.spyOn(fs, "statfsSync").mockReturnValue({ bavail: 0, bsize: 4096 } as unknown as fs.StatsFs);
    expect(db.splitStep(10)).toBe(true);
    expect(db.splitStatus()).toEqual({ done: false, remaining: 6, blocked: expect.objectContaining({ freeBytes: 0 }) });
    expect(db.splitStatus().blocked!.neededBytes).toBeGreaterThan(0);
    statfs.mockRestore();
    while (db.splitStep(10));
    expect(db.splitStatus()).toEqual({ done: true, remaining: 0, blocked: null });
    expect(db.count()).toBe(6);
    db.close();
  });

  it("replaces the old catalogue only once no reading of it is open, and finishes a replacement cut short", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-split-"));
    legacy(dir);
    const db = new CaseLawDatabase(dir);
    const reading = db.passages("", "FULL");
    expect(reading.next().done).toBe(false);
    for (let step = 0; step < 50; step += 1) db.splitStep(10);
    expect(db.splitStatus()).toEqual({ done: false, remaining: 0, blocked: null });
    reading.return(undefined);
    expect(db.splitStep(10)).toBe(false);
    expect(db.splitStatus().done).toBe(true);
    expect(db.state("SN")).toEqual({ page: 9 });
    db.close();
    // The old catalogue deleted, the new one not yet renamed (the application ended in between).
    fs.renameSync(path.join(dir, "case-law.sqlite"), path.join(dir, "case-law.sqlite.next"));
    const again = new CaseLawDatabase(dir);
    expect(again.state("SN")).toEqual({ page: 9 });
    expect(again.count()).toBe(6);
    expect(fs.existsSync(path.join(dir, "case-law.sqlite.next"))).toBe(false);
    again.close();
  });

  it("counts citations in the texts of every file, again from the start while the documents move", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-split-"));
    legacy(dir);
    const cache = path.join(dir, "cache", "cited.sqlite");
    await citationCounts(dir, cache);
    const cited = () => {
      const db = new DatabaseSync(cache, { readOnly: true });
      try {
        return (db.prepare("SELECT n FROM cited WHERE target = 'III CZP 1/24'").get() as { n: number } | undefined)?.n ?? 0;
      } finally {
        db.close();
      }
    };
    expect(cited()).toBe(1);
    const db = new CaseLawDatabase(dir);
    db.splitStep(1);
    await citationCounts(dir, cache);
    expect(cited()).toBe(1);
    while (db.splitStep(10));
    await citationCounts(dir, cache);
    await citationCounts(dir, cache);
    expect(cited()).toBe(1);
    db.close();
  });
});
