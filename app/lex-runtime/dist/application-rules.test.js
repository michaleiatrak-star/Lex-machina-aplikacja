import { describe, expect, it } from "vitest";
import { amendingArticleFor, applicationRules } from "./temporal-source-freshness.js";
import { amendmentTextLine } from "./amendment-instructions.js";
// The plugin's fixture (isap-eli-example test, Leksio applicationRules), on one line as the app reads it.
const BODY = amendmentTextLine(`Art. 1. W ustawie z dnia 26 lipca 1991 r. o podatku dochodowym od osób fizycznych wprowadza się zmiany:
1) w art. 23 ust. 1 pkt 4 otrzymuje brzmienie: „4) X;”;
Art. 2. W ustawie z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych wprowadza się następujące zmiany:
5) w art. 16:
a) w ust. 1 w pkt 4 lit. b i c otrzymują brzmienie:
„b) 150 000 zł,
c) 100 000 zł;”,
b) po ust. 1c dodaje się ust. 1d i 1e w brzmieniu:
„1d. Przepisy ust. 1 pkt 13e stosuje się odpowiednio.
1e. Inny.”;
Art. 3. 1. Przepisy ustaw zmienianych w art. 1, w brzmieniu nadanym niniejszą ustawą, stosuje się do dochodów uzyskanych od dnia 1 stycznia 2027 r., z wyjątkiem:
1) art. 23 ust. 1 pkt 4 ustawy zmienianej w art. 1, który stosuje się od dnia 1 stycznia 2026 r.
2. Przepisy ustawy zmienianej w art. 2, w brzmieniu nadanym niniejszą ustawą, stosuje się do dochodów (przychodów)
uzyskanych w roku podatkowym rozpoczynającym się po dniu 31 grudnia 2026 r., z wyjątkiem:
1) art. 11g ust. 1 pkt 1 ustawy zmienianej w art. 2, który stosuje się do transakcji;
2) art. 16 ust. 1 pkt 4 lit. b i c ustawy zmienianej w art. 2, w brzmieniu nadanym niniejszą ustawą, które stosuje się do
dochodów (przychodów) uzyskanych od dnia 1 stycznia 2026 r.
Art. 4. W przypadku podatnika, który przed dniem wejścia w życie niniejszej ustawy wybrał ryczałt na podstawie art. 28j ust. 5 ustawy zmienianej w art. 2, warunek uznaje się za spełniony.
Art. 5. Ustawa wchodzi w życie z dniem 1 stycznia 2027 r., z wyjątkiem art. 2 pkt 5 lit. a, który wchodzi w życie z dniem ogłoszenia.
Prezydent Rzeczypospolitej Polskiej: K. Nawrocki
`);
describe("reguły zastosowania nowel w aplikacji (user 2026-12-09)", () => {
    it("artykuł noweli zmieniający akt", () => {
        expect(amendingArticleFor(BODY, "Ustawa z dnia 15 lutego 1992 r. o podatku dochodowym od osób prawnych")).toBe("2");
        expect(amendingArticleFor(BODY, "Ustawa z dnia 26 lipca 1991 r. o podatku dochodowym od osób fizycznych")).toBe("1");
    });
    it("tylko reguły o ustawie zmienianej w tym artykule i o tym przepisie", () => {
        const rules = applicationRules(BODY, "2", "16");
        expect(rules.map((rule) => [rule.article, rule.ust, rule.pkt, rule.scope])).toEqual([["3", "2", null, "ACT"], ["3", "2", "2", "PROVISION"]]);
        expect(rules[1].text).toMatch(/art\. 16 ust\. 1 pkt 4 lit\. b i c .*od dnia 1 stycznia 2026 r\.$/u);
        expect(applicationRules(BODY, "2", "28j").map((rule) => [rule.article, rule.scope])).toEqual([["3", "ACT"], ["4", "PROVISION"]]);
        expect(applicationRules(BODY, "1", "16").map((rule) => [rule.article, rule.ust, rule.scope])).toEqual([["3", "1", "ACT"]]);
    });
});
describe("reguła o innej jednostce artykułu", () => {
    it("art. 16 ust. 1 pkt 4 lit. b i c nie dotyczy pkt 11", async () => {
        const { changeReachesUnit, claimUnitPath } = await import("./amendment-instructions.js");
        expect(changeReachesUnit("art. 16 ust. 1 pkt 4 lit. b i c", "16", claimUnitPath("art. 16 ust. 1 pkt 11 CIT"))).toBe(false);
        expect(changeReachesUnit("art. 16 ust. 1 pkt 4 lit. b i c", "16", claimUnitPath("art. 16 ust. 1 pkt 4 lit. c CIT"))).toBe(true);
    });
});
