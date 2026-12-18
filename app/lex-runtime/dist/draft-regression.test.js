import { describe, expect, it } from "vitest";
import { lostAnchors, lostAnchorsNotice } from "./draft-regression.js";
const V1 = [
    "Pozwany działał „w imieniu klienta celem zrealizowania jego uprawnień” (k. 212).",
    "Pogląd ten potwierdza wyrok z 12 marca 2019 r., I ACa 682/18, i art. 24 § 1 k.c.",
    "| Lp. | Fakt przyznany | Miejsce |",
    "| 1 | spotkanie 9 października 2024 r. | k. 207 |",
    "Kara wynosi 20 000 zł."
].join("\n");
describe("lostAnchors (RT-5)", () => {
    it("finds nothing when the text is only reworded around the anchors", () => {
        const v2 = V1.replace("Pogląd ten potwierdza", "Tak samo przyjął").replace("Kara wynosi", "Łączna kara to");
        expect(lostAnchors(V1, v2)).toEqual([]);
    });
    it("names a dropped judgment, quotation and table", () => {
        const v2 = "Pozwany działał w interesie klienta (k. 212). Kara wynosi 20 000 zł. Zob. art. 24 § 1 k.c.";
        const kinds = lostAnchors(V1, v2).map((anchor) => anchor.kind);
        expect(kinds).toContain("SYGNATURA");
        expect(kinds).toContain("CYTAT");
        expect(kinds.filter((kind) => kind === "TABELA")).toHaveLength(2);
        expect(kinds).not.toContain("KWOTA");
    });
    it("ignores typography: quotes, spaces and diacritics", () => {
        const v2 = V1.replace("20 000 zł", "20 000 zł").replace("I ACa 682/18", "I ACa  682/18");
        expect(lostAnchors(V1, v2)).toEqual([]);
    });
    it("keeps an edited table row", () => {
        const v2 = V1.replace("| 1 | spotkanie 9 października 2024 r. | k. 207 |", "| 1 | spotkanie 9 października 2024 r. (5 osób) | k. 207 |");
        expect(lostAnchors(V1, v2)).toEqual([]);
    });
    it("says the losses with the version numbers", () => {
        const notice = lostAnchorsNotice(5, [
            { kind: "SYGNATURA", text: "I ACa 682/18" },
            { kind: "TABELA", text: " 1 | spotkanie | k. 207 " }
        ]);
        expect(notice).toContain("Wersja 5");
        expect(notice).toContain("wersji 4");
        expect(notice).toContain("I ACa 682/18");
    });
});
