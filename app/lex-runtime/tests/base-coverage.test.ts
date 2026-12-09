import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "../src/case-law-db.js";
import { COVERAGE_NOTE, searchLocalDatabase } from "../src/case-law-search.js";
import "../src/case-law-sync.js";

const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-coverage-")));
const card = (source: "UODO" | "KIO", id: string, signature: string) => ({ source, sourceId: id, court: source, courtType: "AUTHORITY", division: null, signatures: [signature], date: "2024-01-10", kind: "decyzja", judges: [], keywords: [], legalBases: [], summary: null, url: `https://example.gov.pl/${id}`, modified: null });

describe("zasięg przeszukanych baz (Leksio researchCoverage)", () => {
  it("wynik BAZA podaje bazy, liczbę dokumentów, trafienia i kompletność; brak trafień też", () => {
    const db = database();
    db.upsert(card("UODO", "1", "DKN.5112.1.2024"), "decyzja o przetwarzaniu danych osobowych pracowników ".repeat(5), []);
    db.upsert(card("KIO", "2", "KIO 100/24"), "wyrok w sprawie odwołania wykonawcy od odrzucenia oferty ".repeat(5), []);
    const found = searchLocalDatabase({ source: "BAZA", query: "danych osobowych", bases: ["UODO", "KIO"] }, "danych osobowych", 5, db)!;
    expect(found.status).toBe("FOUND");
    expect(found.coverage).toEqual(expect.arrayContaining([
      { base: "UODO", held: 1, hits: 1, complete: false },
      { base: "KIO", held: 1, hits: 0, complete: false }
    ]));
    expect(found.coverage).toHaveLength(2);
    expect(found.note).toContain(COVERAGE_NOTE);
    const none = searchLocalDatabase({ source: "BAZA", query: "klauzula abuzywna", bases: ["UODO"] }, "klauzula abuzywna", 5, db)!;
    expect(none).toMatchObject({ status: "NOT_FOUND", reason: "LOCAL_DATABASE_NO_HITS", coverage: [{ base: "UODO", held: 1, hits: 0, complete: false }] });
  });
});
