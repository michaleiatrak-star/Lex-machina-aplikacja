import { describe, expect, it } from "vitest";
import { daysBetweenOnLine, evidenceHasAmount, interestKeysOnLine } from "../src/amount-references.js";

describe("interest counted on the line", () => {
  const line = "należą się od 16 maja do 16 czerwca 2025 r. Przy stawce 8,75% (M.P. 2025 poz. 539) to 1 396,47 zł za 32 dni.";
  it("confirms the days between the line's dates and the interest for them", () => {
    expect(daysBetweenOnLine(line)).toContain("32D");
    expect(interestKeysOnLine(line, ["182040Z", "8,75P"])).toContain("1396,47Z");
  });
  it("adds the periods of a changed rate", () => {
    const row = "| Odsetki od wpłaconych 60 000 zł, 17 czerwca – 14 lipca 2025 r. | 14 dni × 15,75% + 14 dni × 15,25% | 713,43 zł |";
    expect(interestKeysOnLine(row, ["60000Z", "15,75P", "15,25P"])).toContain("713,43Z");
    expect(interestKeysOnLine(row, ["60000Z", "15,75P"])).not.toContain("713,43Z");
  });
  it("confirms nothing from a rate or a sum read nowhere", () => {
    expect(interestKeysOnLine(line, ["182040Z", "9P"])).not.toContain("1396,47Z");
    expect(interestKeysOnLine(line, ["8,75P"])).toEqual([]);
  });
  it("knows the length of the year, not another period", () => {
    expect(daysBetweenOnLine("Liczę dni włącznie, rok ma 365 dni.")).toContain("365D");
    expect(daysBetweenOnLine("Termin wynosi 365 dni.")).not.toContain("365D");
  });
  it("counts the days left to a date written with its year", () => {
    const left = "Pozew najbezpieczniej wnieść przed 14 kwietnia 2027 r., czyli w ciągu 104 dni.";
    expect(daysBetweenOnLine(left, "2026-12-31")).toEqual(["103D", "104D", "105D"]);
    expect(daysBetweenOnLine(left)).toEqual([]);
    expect(daysBetweenOnLine("Do 14 stycznia 2027 r. zostało 14 dni.", "2026-12-31")).not.toContain("14D");
  });
  it("reads a sum an act writes in words", () => {
    expect(evidenceHasAmount("wartość przedmiotu sporu przewyższa sto tysięcy złotych, oprócz spraw", "100000Z")).toBe(true);
    expect(evidenceHasAmount("nie przekracza dwudziestu pięciu tysięcy złotych", "25000Z")).toBe(true);
    expect(evidenceHasAmount("grzywna do pięciuset złotych", "500Z")).toBe(true);
    expect(evidenceHasAmount("kara do dwóch milionów złotych", "2000000Z")).toBe(true);
    expect(evidenceHasAmount("przewyższa sto tysięcy złotych", "1000Z")).toBe(false);
  });
});
