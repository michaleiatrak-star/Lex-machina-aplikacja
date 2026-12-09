import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CaseLawDatabase, type CaseLawCard } from "../src/case-law-db.js";
import { searchLocalDatabase } from "../src/case-law-search.js";

const dir = mkdtempSync(join(tmpdir(), "paging-"));
const db = new CaseLawDatabase(dir);
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const card = (n: number, source: CaseLawCard["source"], extra: Partial<CaseLawCard> = {}) => ({
  source, sourceId: `${source}-${n}`, signatures: [`${source} ${n}/24`], date: `2024-01-${String(n).padStart(2, "0")}`, court: "Dyrektor KIS", courtType: "", kind: "interpretacja indywidualna",
  url: `https://example.invalid/${source}/${n}`, division: null, keywords: [], legalBases: [], summary: null, judges: [], modified: null, ...extra
}) as unknown as Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">;
const rating = (tax: string) => `Szanowni Państwo, stwierdzam, że Państwa stanowisko w sprawie oceny skutków podatkowych opisanego stanu faktycznego w ${tax} jest prawidłowe. Samochód osobowy w leasingu.`;
for (let n = 1; n <= 12; n += 1) db.upsert(card(n, "EUREKA"), rating(n % 3 === 0 ? "podatku dochodowym od osób prawnych" : "podatku od towarów i usług"), []);

describe("local database paging", () => {
  it("pages newest first without repeating or skipping a hit", () => {
    const seen: string[] = [];
    let offset: number | undefined = 0;
    for (let page = 0; page < 6 && offset !== undefined; page += 1) {
      const result = searchLocalDatabase({ source: "BAZA", query: "samochód leasingu", local: { newest: true, offset } }, "samochód leasingu", 5, db);
      if (!result) break;
      seen.push(...result.candidates.map((candidate) => candidate.caseNumbers[0]!));
      offset = result.nextOffset;
    }
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
    expect(seen[0]).toBe("EUREKA 12/24");
  });
});

describe("tax of EUREKA hits", () => {
  it("annotates each interpretation and filters by tax", () => {
    const all = searchLocalDatabase({ source: "BAZA", query: "samochód leasingu", local: { newest: true } }, "samochód leasingu", 10, db)!;
    expect(all.candidates[0]).toMatchObject({ tax: ["CIT"], caseNumbers: ["EUREKA 12/24"] });
    const cit = searchLocalDatabase({ source: "BAZA", query: "samochód leasingu", local: { newest: true, tax: "CIT" } }, "samochód leasingu", 10, db)!;
    expect(cit.candidates.map((candidate) => candidate.caseNumbers[0])).toEqual(["EUREKA 12/24", "EUREKA 9/24", "EUREKA 6/24", "EUREKA 3/24"]);
    expect(cit.candidates.every((candidate) => candidate.tax?.includes("CIT"))).toBe(true);
  });
});
