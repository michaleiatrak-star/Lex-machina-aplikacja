import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, setSharedCaseLawDatabase } from "./case-law-db.js";
import { decisionScope, provisionPattern, provisionReferences, reasoningRoles, referenceKind, rulingSections, select } from "./case-law-selection.js";
import { caseLawForProvision, caseTextSelection } from "./case-law-texts.js";
const NSA = `WYROK
Naczelny Sąd Administracyjny po rozpoznaniu skargi kasacyjnej oddala skargę kasacyjną.
UZASADNIENIE
Wyrokiem z dnia 10 marca 2022 r. Wojewódzki Sąd Administracyjny w Gliwicach oddalił skargę.
WSA uznał, że wydatki nie były kosztem w rozumieniu art. 15 ust. 1 u.p.d.o.p.
Skarżąca spółka zarzuciła naruszenie art. 16 ust. 1 pkt 4 u.p.d.o.p. przez błędną wykładnię.
Naczelny Sąd Administracyjny zważył, co następuje.
Skarga kasacyjna nie zasługuje na uwzględnienie.
Zgodnie z art. 183 § 1 p.p.s.a. Naczelny Sąd Administracyjny rozpoznaje sprawę w granicach skargi kasacyjnej.
Pojęcie wydatków użyte w art. 16 ust. 1 pkt 4 u.p.d.o.p. należy rozumieć szeroko.
Na podstawie art. 184 p.p.s.a. orzeczono jak w sentencji.`;
const COURT = "Naczelny Sąd Administracyjny";
describe("reading a ruling by parts (Leksio read_document_text)", () => {
    afterEach(() => setSharedCaseLawDatabase(null));
    it("splits the reasoning by author at the explicit boundary", () => {
        const sections = rulingSections(NSA, COURT);
        expect(sections.operative).toContain("oddala skargę kasacyjną");
        expect(sections.lower_court).toContain("Wojewódzki Sąd Administracyjny");
        expect(sections.lower_court).toContain("WSA uznał");
        expect(sections.party_arguments).toContain("Skarżąca spółka zarzuciła");
        expect(sections.own_reasoning?.startsWith("Naczelny Sąd Administracyjny zważył")).toBe(true);
        expect(sections.own_reasoning).not.toContain("Skarżąca");
    });
    it("attributes nothing to the court without a boundary", () => {
        const roles = reasoningRoles("UZASADNIENIE\nSkarżący zarzucił naruszenie prawa.\nSąd uznał zarzut za trafny.", "Sąd Okręgowy w Krakowie");
        expect(roles.own_reasoning).toBeNull();
        expect(roles.unattributed).toContain("Sąd uznał");
    });
    it("states the limits of review from the court's own reasoning only", () => {
        const scope = decisionScope(NSA, COURT);
        expect(scope.operative).toContain("oddala skargę kasacyjną");
        expect(scope.limits).toHaveLength(1);
        expect(scope.limits[0].text).toContain("w granicach skargi kasacyjnej");
    });
    it("finds phrases with neighbours and marks the gaps", () => {
        const selection = select(NSA, { find: ["należy rozumieć", "brak frazy"], context: 0 });
        expect(selection.phrases).toEqual([
            { phrase: "należy rozumieć", paragraphs: [10], matchedAs: "exact" },
            { phrase: "brak frazy", paragraphs: [], matchedAs: null }
        ]);
        expect(selection.excerpts[0]).toMatchObject({ from: 10, to: 10, gapBefore: true });
        expect(select(NSA, { find: ["należyrozumieć"], findMode: "normalized" }).phrases?.[0]?.matchedAs).toBe("normalized");
        expect(select(NSA, { paragraphs: "x-1" }).error).toContain("Malformed");
    });
    it("matches provision units exactly and reads the kind of reference", () => {
        const pattern = provisionPattern("art. 16 ust. 1 pkt 4");
        expect(pattern.test("art. 16 ust. 1 pkt 4 u.p.d.o.p.")).toBe(true);
        pattern.lastIndex = 0;
        expect(pattern.test("art. 16 ust. 1 pkt 40")).toBe(false);
        expect(provisionPattern("§ 5")).toBeNull();
        expect(referenceKind("Pojęcie wydatków należy rozumieć szeroko.")).toBe("interprets");
        expect(referenceKind("Sąd przedstawił zagadnienie prawne budzące poważne wątpliwości.")).toBe("questions");
        expect(referenceKind("Na podstawie art. 184 p.p.s.a. orzeczono.")).toBe("applies");
        const references = provisionReferences(NSA, "art. 16 ust. 1 pkt 4", COURT, "u.p.d.o.p.");
        expect(references.map((reference) => [reference.role, reference.kind])).toEqual([["own_reasoning", "interprets"], ["other", "interprets"]]);
    });
    it("reads sections and provision references from the server's database", () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-selection-")));
        setSharedCaseLawDatabase(db);
        const card = (sourceId, signature, date) => ({
            source: "CBOSA", sourceId, court: COURT, courtType: "ADMINISTRATIVE", division: null, signatures: [signature], date, kind: "Wyrok",
            judges: [], keywords: [], legalBases: [], summary: null, url: `https://orzeczenia.nsa.gov.pl/doc/${sourceId}`, modified: null
        });
        db.upsert(card("A1", "II FSK 1/23", "2023-05-01"), NSA, []);
        db.upsert(card("A2", "II FSK 2/23", "2023-06-01"), NSA.replaceAll("pkt 4", "pkt 40"), []);
        const own = JSON.parse(caseTextSelection("II FSK 1/23", { section: "own_reasoning", find: ["szeroko"] }));
        expect(own).toMatchObject({ status: "OK", section: "own_reasoning", attributed: true });
        expect(own.selection.excerpts[0].text).toContain("należy rozumieć szeroko");
        expect(JSON.parse(caseTextSelection("II FSK 1/23", { scope: true })).decisionScope.limits).toHaveLength(1);
        expect(caseTextSelection("II FSK 1/23", {})).toBeNull();
        const found = JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", act: "u.p.d.o.p." }));
        expect(found.status).toBe("FOUND");
        expect(found.hits.map((hit) => hit.signature)).toEqual(["II FSK 1/23"]);
        expect(found.hits[0]).toMatchObject({ inOwnReasoning: true, kinds: ["interprets"] });
        expect(JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", kinds: ["questions"] })).status).toBe("NOT_FOUND");
        expect(JSON.parse(caseLawForProvision({ provision: "16 ust. 1" })).status).toBe("INVALID_PROVISION");
        db.close();
    });
});
