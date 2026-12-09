import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CaseLawDatabase, setSharedCaseLawDatabase } from "./case-law-db.js";
import { interpretationSections } from "./case-law-selection.js";
import { caseTextSelection } from "./case-law-texts.js";
// The KIS template (EUREKA 643013, 643213 shortened): the applicant's own "Uzasadnienie" under its position.
const KIS = "Interpretacja indywidualna - stanowisko prawidłowe Szanowny Panie, stwierdzam, że Pana stanowisko w sprawie oceny skutków podatkowych jest prawidłowe. " +
    "Zakres wniosku o wydanie interpretacji indywidualnej Wniosek dotyczy VAT. Treść wniosku jest następująca: Opis zdarzenia przyszłego Wnioskodawca wynajmie lokal. " +
    "Pytania zgodnie z numeracją wskazaną we wniosku 1) Czy najem jest zwolniony? Pana stanowisko w sprawie Ad. 1. Najem jest zwolniony. " +
    "Uzasadnienie stanowiska Wnioskodawcy. Zdaniem Wnioskodawcy art. 43 ma zastosowanie. Ocena stanowiska Stanowisko, które przedstawił Pan we wniosku jest prawidłowe. " +
    "Uzasadnienie interpretacji indywidualnej Zgodnie z art. 43 ust. 1 pkt 36 ustawy zwalnia się najem. Dodatkowe informacje Interpretacja dotyczy tylko sprawy Pana.";
// A municipality's interpretation (EUREKA 717125 shortened): no heading of the authority's part.
const JST = "INTERPRETACJA INDYWIDUALNA Burmistrz Miasta stwierdza, że stanowisko X. przedstawione we wniosku z dnia 14 marca 2025 r. – uzupełnione w zakresie braków formalnych – jest nieprawidłowe. " +
    "UZASADNIENIE Wnioskodawca opisał grunt. Stanowisko Wnioskodawcy w sprawie oceny prawnej stanu faktycznego Grunt nie podlega podatkowi. Organ podatkowy wskazuje, iż grunt podlega podatkowi.";
describe("interpretations by part (Leksio facts, applicant_position, authority_reasoning)", () => {
    afterEach(() => setSharedCaseLawDatabase(null));
    it("KIS: the authority's part from \"Ocena stanowiska\", not the applicant's own reasons", () => {
        const parts = interpretationSections(KIS);
        expect(parts.verdict).toBe("prawidłowe");
        expect(parts.facts).toMatch(/^Opis zdarzenia przyszłego/u);
        expect(parts.question).toMatch(/^Pytania zgodnie z numeracją/u);
        expect(parts.applicant_position).toContain("Uzasadnienie stanowiska Wnioskodawcy");
        expect(parts.authority_reasoning).toMatch(/^Ocena stanowiska/u);
        expect(parts.authority_reasoning).toContain("art. 43 ust. 1 pkt 36");
        expect(parts.authority_reasoning).not.toContain("Dodatkowe informacje");
        expect(parts.unattributed).toBeNull();
    });
    it("no heading of the authority's part: nothing is called the applicant's or the authority's", () => {
        const parts = interpretationSections(JST);
        expect(parts.verdict).toBe("nieprawidłowe");
        expect(parts.applicant_position).toBeNull();
        expect(parts.authority_reasoning).toBeNull();
        expect(parts.unattributed).toContain("Organ podatkowy wskazuje");
    });
    it("read_case_law_text: sections and scope of an interpretation from the server's database", () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-interp-")));
        setSharedCaseLawDatabase(db);
        const card = (id, signature) => ({ source: "EUREKA", sourceId: id, court: "EUREKA (Ministerstwo Finansów)", courtType: "TAX", division: null, signatures: [signature], date: "2025-06-02", kind: "Interpretacja indywidualna", judges: [], keywords: [], legalBases: [], summary: null, url: `https://eureka.mf.gov.pl/informacje/podglad/${id}`, modified: null });
        db.upsert(card("1", "0114-KDIP4-1.4012.1.2025.1.AB"), KIS, []);
        db.upsert(card("2", "FN.3120.1.2025"), JST, []);
        const authority = JSON.parse(caseTextSelection("0114-KDIP4-1.4012.1.2025.1.AB", { section: "authority_reasoning" }));
        expect(authority).toMatchObject({ status: "OK", verdict: "prawidłowe", authorityBounded: true });
        expect(authority.text).toMatch(/^Ocena stanowiska/u);
        expect(JSON.parse(caseTextSelection("0114-KDIP4-1.4012.1.2025.1.AB", { scope: true })).interpretationScope).toMatchObject({ verdict: "prawidłowe" });
        const missing = JSON.parse(caseTextSelection("FN.3120.1.2025", { section: "applicant_position" }));
        expect(missing.status).toBe("NO_SECTION");
        expect(missing.instruction).toContain("section=unattributed");
        expect(JSON.parse(caseTextSelection("FN.3120.1.2025", { section: "unattributed" })).text).toContain("Organ podatkowy wskazuje");
        db.close();
    });
});
