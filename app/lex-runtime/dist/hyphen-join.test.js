import { describe, expect, it } from "vitest";
import { documentWords, joinLineBreakHyphens } from "./core-law-index.js";
describe("line-end hyphen of the act's text (connector test 01.11.2026)", () => {
    it("keeps the hyphen of a compound, joins a carried-over word", () => {
        expect(joinLineBreakHyphens("starorzeczy oraz obszarów wodno-\nbłotnych")).toBe("starorzeczy oraz obszarów wodno-błotnych");
        expect(joinLineBreakHyphens("organ zna-\nleziony")).toBe("organ znaleziony");
        expect(joinLineBreakHyphens("wydaje postano-\nwienie")).toBe("wydaje postanowienie");
    });
    it("follows the document's own spelling", () => {
        expect(joinLineBreakHyphens("rozwój społeczno-gospodarczy i dalej społeczno-\ngospodarczy")).toBe("rozwój społeczno-gospodarczy i dalej społeczno-gospodarczy");
        expect(joinLineBreakHyphens("wodnobłotnych tu i wodno-\nbłotnych")).toBe("wodnobłotnych tu i wodnobłotnych");
    });
    it("repeated hyphen at the start of the next line and a split hyphen inside a line (Dz.U. 2026 poz. 1315)", () => {
        expect(joinLineBreakHyphens("oraz obszarów wodno-\n- błotnych;")).toBe("oraz obszarów wodno-błotnych;");
        expect(joinLineBreakHyphens("warunki wodne lub wodno-\n-glebowe.")).toBe("warunki wodne lub wodno-glebowe.");
        expect(joinLineBreakHyphens("starorzeczy i obszarów wodno- błotnych;")).toBe("starorzeczy i obszarów wodno-błotnych;");
        expect(joinLineBreakHyphens("wersja polsko- i angielskojęzyczna")).toBe("wersja polsko- i angielskojęzyczna");
    });
    it("solid form elsewhere in the document joins a compound carried over (u.r.p. t.j. 2024/499, art. 36²)", () => {
        expect(joinLineBreakHyphens("umów cywilno-\nprawnych")).toBe("umów cywilno-prawnych");
        expect(joinLineBreakHyphens("umów cywilno-\nprawnych", documentWords(["umowy cywilnoprawnej"]))).toBe("umów cywilnoprawnych");
    });
});
