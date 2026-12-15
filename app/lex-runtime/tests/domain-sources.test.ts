import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, setSharedCaseLawDatabase } from "../src/case-law-db.js";
import { CaseLawSearchService } from "../src/case-law-search.js";
import "../src/case-law-sync.js";
import { CASE_LAW_SOURCES } from "../src/case-law-db.js";
import { LEX_MCP_SERVER_IDS } from "../src/lex-mcp-connectors.js";
import { DOMAIN_BASES, DOMAIN_CONNECTORS, runWithSourceScope, sourceGraph, sourceScope } from "../src/domain-sources.js";

const card = (source: "SN" | "KIO" | "EUREKA", id: string, signature: string) => ({ source, sourceId: id, court: source, courtType: source === "SN" ? "SUPREME" : "AUTHORITY", division: null, signatures: [signature], date: "2024-01-10", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: `https://example.gov.pl/${id}`, modified: null });

describe("case-law sources by the matter's domains", () => {
  afterEach(() => setSharedCaseLawDatabase(null));

  it("leaves KIO and tax interpretations out of a criminal matter, every source to dr-16 or no domain", () => {
    const criminal = sourceScope(["dr-03-prawo-karne-wykroczenia-egzekucja"])!;
    expect(criminal.bases).toEqual(expect.arrayContaining(["SN", "SP", "TK"]));
    expect(criminal.bases).not.toContain("KIO");
    expect(criminal.bases).not.toContain("EUREKA");
    expect(criminal.connectors).not.toContain("kio");
    expect(criminal.connectors).not.toContain("eureka");
    expect(sourceScope(["dr-07-zamowienia-publiczne-fundusze-ue"])!.bases).toContain("KIO");
    expect(sourceScope(["dr-03", "dr-06"])!.bases).toContain("EUREKA");
    expect(sourceScope(["dr-16-pisma-strategia-dowody-orzecznictwo"])).toBeNull();
    expect(sourceScope([])).toBeNull();
    expect(Object.keys(DOMAIN_BASES).sort()).toEqual(Object.keys(DOMAIN_CONNECTORS).sort());
  });

  it("the graph reaches every base and connector from some domain (none is cut off)", () => {
    const graph = sourceGraph();
    expect(graph.domains).toHaveLength(15);
    expect(graph.bases).toEqual([...CASE_LAW_SOURCES].sort());
    expect(graph.connectors).toEqual([...LEX_MCP_SERVER_IDS].sort());
  });

  it("searches the domain's bases first and all of them when those have nothing", async () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-scope-")));
    db.upsert(card("SN", "1", "III KK 10/24"), "kradzież z włamaniem do samochodu, kwalifikacja czynu ".repeat(5), []);
    db.upsert(card("KIO", "2", "KIO 100/24"), "odrzucenie oferty wykonawcy, rażąco niska cena ".repeat(5), []);
    db.upsert(card("EUREKA", "3", "0111-KDIB1-1.4010.1.2024"), "kradzież środków trwałych a koszty uzyskania przychodu ".repeat(5), []);
    setSharedCaseLawDatabase(db);
    const service = new CaseLawSearchService();
    const criminal = sourceScope(["dr-03"]);
    const theft = await runWithSourceScope(criminal, () => service.search({ source: "BAZA", query: "kradzież" }));
    expect(theft.candidates.map((item) => item.caseNumbers[0])).toEqual(["III KK 10/24"]);
    expect(theft.scope).toMatchObject({ domains: ["dr-03"], widened: false });
    const tender = await runWithSourceScope(criminal, () => service.search({ source: "BAZA", query: "rażąco niska cena" }));
    expect(tender.candidates.map((item) => item.caseNumbers[0])).toEqual(["KIO 100/24"]);
    expect(tender.scope).toMatchObject({ widened: true });
    // Bases named by the model, or no domain: no scope.
    const named = await runWithSourceScope(criminal, () => service.search({ source: "BAZA", query: "kradzież", bases: ["EUREKA"] }));
    expect(named.scope).toBeUndefined();
    const all = await runWithSourceScope(null, () => service.search({ source: "BAZA", query: "kradzież" }));
    expect(all.candidates).toHaveLength(2);
    expect(all.scope).toBeUndefined();
  });
});
