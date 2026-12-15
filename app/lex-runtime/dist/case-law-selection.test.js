import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, setSharedCaseLawDatabase } from "./case-law-db.js";
import { actKey, decisionScope, provisionIndexEntries, provisionKey, provisionPattern, provisionReferences, reasoningRoles, referenceKind, rulingOutcome, rulingSections, select, paragraphs } from "./case-law-selection.js";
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
        const roles = reasoningRoles(paragraphs("UZASADNIENIE\nSkarżący zarzucił naruszenie prawa.\nSąd uznał zarzut za trafny."), "Sąd Okręgowy w Krakowie");
        expect(roles.own_reasoning).toBeNull();
        expect(roles.unattributed).toContain("Sąd uznał");
        // A party's report is attributed by its own marker, boundary or not.
        expect(roles.party_arguments).toBe("Skarżący zarzucił naruszenie prawa.");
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
    it("reads the outcome of the operative part", () => {
        const outcome = (operative) => rulingOutcome(`WYROK\nSąd po rozpoznaniu sprawy ze skargi A. B. na decyzję w przedmiocie podatku ${operative}\nUZASADNIENIE\nSkarżący wniósł skargę.`);
        expect(outcome("oddala skargę.")).toBe("dismissed");
        expect(outcome("1. oddala skargę kasacyjną; 2. zasądza od I. K. na rzecz Dyrektora Izby 900 (dziewięćset) złotych tytułem kosztów postępowania kasacyjnego.")).toBe("dismissed");
        expect(outcome("1. uchyla zaskarżoną decyzję; 2. zasądza od organu na rzecz skarżącego 500 zł tytułem zwrotu kosztów.")).toBe("granted");
        expect(outcome("1. uchyla zaskarżony wyrok w punktach I, II; 2. oddala skargę.")).toBe("granted");
        expect(outcome("I. zobowiązuje Koło do rozpoznania wniosku; II. dalej idącą skargę oddala.")).toBe("partly");
        expect(outcome("Ioddala skargę w całości; IIzasądza od Skarbu Państwa na rzecz spółki 7.217,00 zł tytułem zwrotu kosztów zastępstwa procesowego.")).toBe("dismissed");
        expect(outcome("I\nPowództwo oddala;\nII\nZasądza od powoda na rzecz pozwanej Biblioteki w\n\nW. kwotę 960 zł tytułem zwrotu kosztów zastępstwa procesowego.")).toBe("dismissed");
        expect(outcome("postanawia: utrzymać w mocy zaskarżone postanowienie.")).toBe("dismissed");
        expect(outcome("postanawia: zawiesić postępowanie sądowe.")).toBeNull();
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
    it("marks a reference whose act the application settled without the sentence naming it", () => {
        const text = "Skarżąca powołała art. 15 ust. 1 ustawy o podatku dochodowym od osób prawnych. Zgodnie z art. 16 ust. 1 pkt 4 tej ustawy nie uważa się za koszty wydatków na nabycie gruntów. " +
            "Art. 16 ust. 1 pkt 4 u.p.d.o.p. wyłącza te wydatki.";
        const references = provisionReferences(text, "art. 16 ust. 1 pkt 4", COURT, "u.p.d.o.p.");
        expect(references.map((reference) => reference.actFrom ?? "named")).toEqual(["pointer", "named"]);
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
        expect(found.hits[0].outcome).toBe("dismissed");
        expect(found).toMatchObject({ outcomes: { dismissed: 1, granted: 0 }, opposing: false });
        // Another court on the same provision sets the judgment aside: a lead to opposing positions.
        db.upsert(card("A3", "II FSK 3/23", "2023-07-01"), NSA.replace("oddala skargę kasacyjną", "uchyla zaskarżony wyrok i przekazuje sprawę do ponownego rozpoznania"), []);
        const both = JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", act: "u.p.d.o.p." }));
        expect(both).toMatchObject({ outcomes: { granted: 1, dismissed: 1 }, opposing: true });
        expect(JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", act: "u.p.d.o.p.", outcomes: ["granted"] })).hits.map((hit) => hit.signature)).toEqual(["II FSK 3/23"]);
        expect(JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", kinds: ["questions"] })).status).toBe("NOT_FOUND");
        expect(JSON.parse(caseLawForProvision({ provision: "16 ust. 1" })).status).toBe("INVALID_PROVISION");
        db.close();
    });
    it("indexes the provisions a ruling names, with act, kind and the court's own text", () => {
        expect(provisionKey("art. 16 ust. 1 pkt 4")).toBe("16 ust 1 pkt 4 ");
        expect(provisionKey("art. 5 § 2")).toBe("5 par 2 ");
        expect(provisionKey("16 ust. 1")).toBeNull();
        expect(actKey("u.p.d.o.p.")).toBe("updop");
        // One key for the abbreviation and the name (act-identity.ts).
        expect(actKey("ustawa o CIT")).toBe("updop");
        expect(actKey("tej ustawy")).toBeNull();
        const entries = provisionIndexEntries(NSA, COURT);
        const find = (key, act) => entries.find((entry) => entry.key === key && entry.act === act);
        expect(find("16 ust 1 pkt 4 ", "updop")).toMatchObject({ kind: "interprets", own: true });
        expect(find("15 ust 1 ", "updop")).toMatchObject({ own: false });
        expect(find("183 par 1 ", "ppsa")).toMatchObject({ kind: "applies", own: true });
    });
    it("answers by the index on a large database, gives the line and indexes older documents in parts", () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-provisions-"));
        let db = new CaseLawDatabase(dir);
        const card = (sourceId, signature, date, court = COURT) => ({
            source: "CBOSA", sourceId, court, courtType: "ADMINISTRATIVE", division: null, signatures: [signature], date, kind: "Wyrok",
            judges: [], keywords: [], legalBases: [], summary: null, url: `https://orzeczenia.nsa.gov.pl/doc/${sourceId}`, modified: null
        });
        for (let index = 0; index < 5; index += 1)
            db.upsert(card(`B${index}`, `II FSK ${index + 10}/2${index}`, `202${index}-01-01`), NSA, []);
        db.upsert(card("C1", "I SA/Gl 1/24", "2024-03-01", "Wojewódzki Sąd Administracyjny w Gliwicach"), NSA.replaceAll("pkt 4", "pkt 5"), []);
        // A SAOS ruling that cites one of them.
        db.upsert({ ...card("S1", "I C 1/25", "2025-01-01"), source: "SAOS", url: null }, null, [{ kind: "CITES_CASE", target: "II FSK 12/22", label: null }]);
        db.close();
        // The documents stored before the index existed: their index is gone.
        const raw = new DatabaseSync(path.join(dir, "case-law-orzeczenia.sqlite"));
        raw.exec("DELETE FROM provisions; DELETE FROM provisions_done;");
        raw.close();
        db = new CaseLawDatabase(dir);
        setSharedCaseLawDatabase(db);
        expect(db.provisionsIndexed()).toBe(false);
        expect(db.byProvision("16 ust 1 pkt 4 ")).toHaveLength(0);
        let rounds = 0;
        while (db.backfillProvisions(2).remaining)
            rounds += 1;
        expect(rounds).toBeGreaterThanOrEqual(4);
        expect(db.provisionsIndexed()).toBe(true);
        expect(db.byProvision("16 ust 1 pkt 4 ", { act: "updop" }).map((row) => row.card.signatures[0])).toEqual(["II FSK 14/24", "II FSK 13/23", "II FSK 12/22", "II FSK 11/21", "II FSK 10/20"]);
        // The article level holds its points.
        expect(db.byProvision("16 ust 1 ").length).toBe(6);
        const line = db.provisionLine("16 ust 1 pkt 4 ", { act: "updop" });
        expect(line).toMatchObject({ total: 5, inCourtsOwnText: 5, byKind: { interprets: 5 }, byYear: { 2024: 1, 2020: 1 } });
        expect(line.mostCited[0]).toMatchObject({ signature: "II FSK 12/22", citedBy: 1 });
        const answer = JSON.parse(caseLawForProvision({ provision: "art. 16 ust. 1 pkt 4", act: "u.p.d.o.p.", line: true, limit: 2 }));
        expect(answer).toMatchObject({ status: "FOUND", indexComplete: true, line: { total: 5 } });
        expect(answer.hits).toHaveLength(2);
        expect(answer.hits[0]).toMatchObject({ signature: "II FSK 14/24", inOwnReasoning: true });
        db.close();
    });
    it("replaces a held document's full-text entry by its row (no scan of the whole table)", () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-fts-")));
        const card = { source: "CBOSA", sourceId: "F1", court: COURT, courtType: "ADMINISTRATIVE", division: null, signatures: ["II FSK 9/23"], date: "2023-01-01", kind: "Wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://x/F1", modified: "1" };
        db.upsert(card, "Pierwotna treść o przedawnieniu zobowiązania podatkowego.", []);
        db.upsert({ ...card, modified: "2" }, "Nowa treść o zwolnieniu przedmiotowym.", []);
        expect(db.withPhrase("przedawnieniu zobowiązania", ["CBOSA"])).toHaveLength(0);
        expect(db.withPhrase("zwolnieniu przedmiotowym", ["CBOSA"])).toHaveLength(1);
        db.close();
    });
});
