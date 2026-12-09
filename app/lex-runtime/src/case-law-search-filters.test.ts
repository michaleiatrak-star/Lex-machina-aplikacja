import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase, type CaseLawSource } from "./case-law-db.js";
import { searchLocalDatabase } from "./case-law-search.js";

const card = (source: CaseLawSource, id: string, date: string, kind: string) => ({
  source, sourceId: id, court: source, courtType: "X", division: null, signatures: [`${source} ${id}`], date, kind,
  judges: [], keywords: [], legalBases: [], summary: null, url: `https://example.org/${source}/${id}`, modified: null
});

describe("local database search: filters in the query (Leksio search_legal)", () => {
  it("a source asked for is found under the top hits of another; dates, form, excluded words and newest first", () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-filters-")));
    // 80 CBOSA rulings rank above the one KIO ruling (the phrase repeated).
    for (let index = 0; index < 80; index += 1) db.upsert(card("CBOSA", String(index), `2020-01-${String((index % 28) + 1).padStart(2, "0")}`, "Wyrok"), "kara umowna kara umowna kara umowna za zwłokę", []);
    db.upsert(card("KIO", "1", "2023-05-01", "Wyrok"), "kara umowna w zamówieniu publicznym", []);
    db.upsert(card("KIO", "2", "2024-05-01", "Postanowienie"), "kara umowna odrzucenie odwołania", []);
    const search = (local: Record<string, unknown>, bases = ["KIO"]) =>
      searchLocalDatabase({ source: "BAZA", query: "kara umowna", bases, local }, "kara umowna", 5, db)?.candidates.map((hit) => hit.caseNumbers[0]) ?? [];
    expect(search({}).sort()).toEqual(["KIO 1", "KIO 2"]);
    expect(search({ from: "2024-01-01" })).toEqual(["KIO 2"]);
    expect(search({ kind: "postanowienie" })).toEqual(["KIO 2"]);
    expect(search({ exclude: ["odwołania"] })).toEqual(["KIO 1"]);
    expect(search({ newest: true })).toEqual(["KIO 2", "KIO 1"]);
    expect(search({ to: "2020-01-10", newest: true }, ["CBOSA"])).toHaveLength(5);
    expect(search({ to: "2020-01-10", newest: true }, ["CBOSA"]).every((signature) => Number(signature!.split(" ")[1]) % 28 < 10)).toBe(true);
    db.close();
  });
});
