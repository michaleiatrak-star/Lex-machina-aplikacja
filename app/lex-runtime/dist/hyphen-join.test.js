import { describe, expect, it } from "vitest";
import { joinLineBreakHyphens } from "./core-law-index.js";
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
});
