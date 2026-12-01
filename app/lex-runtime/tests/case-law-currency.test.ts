import { describe, expect, it } from "vitest";
import { gradeChange, overallCurrency, wordDiff } from "../src/case-law-currency.js";

describe("currency of a ruling against later changes of the law", () => {
  it("identical wording: the ruling keeps its value", () => {
    expect(gradeChange("Art. 5. Nie można czynić ze swego prawa użytku,  który byłby sprzeczny", "Art. 5. Nie można czynić ze swego prawa użytku, który byłby sprzeczny")).toBe("SAME");
  });

  it("words split by a PDF are the same words", () => {
    expect(gradeChange(
      "Art. 5.\nNie można czynić ze swego prawa użytku, który by był sprzeczny ze społeczno-gospodarczym przeznaczeniem",
      "Art. 5. Nie można czynić ze swego prawa użytku, który by był sprzeczny ze społeczno -gospodarczym przeznacze-\nniem"
    )).toBe("SAME");
  });

  it("renumbered references and publications are editorial", () => {
    expect(gradeChange(
      "Art. 10. W sprawach, o których mowa w art. 5 ust. 2, stosuje się przepisy ustawy (Dz. U. z 2019 r. poz. 1145).",
      "Art. 10. W sprawach, o których mowa w art. 5a ust. 3, stosuje się przepisy ustawy (Dz. U. z 2024 r. poz. 572)."
    )).toBe("EDITORIAL");
  });

  it("a changed term, negation or alternative is substantive", () => {
    expect(gradeChange("Art. 7. Termin wynosi 14 dni od doręczenia.", "Art. 7. Termin wynosi 30 dni od doręczenia.")).toBe("SUBSTANTIVE");
    expect(gradeChange("Art. 8. Organ może odmówić wydania zezwolenia.", "Art. 8. Organ nie może odmówić wydania zezwolenia.")).toBe("SUBSTANTIVE");
    expect(gradeChange("Art. 9. Wniosek składa właściciel lub użytkownik wieczysty.", "Art. 9. Wniosek składa właściciel.")).toBe("SUBSTANTIVE");
    // A new matter regulated (SN IV CSK 120/13: przedawnienie added to provisions that did not regulate it).
    expect(gradeChange(
      "Art. 3. Roszczenie przysługuje poszkodowanemu.",
      "Art. 3. Roszczenie przysługuje poszkodowanemu. Roszczenie przedawnia się z upływem trzech lat."
    )).toBe("SUBSTANTIVE");
  });

  it("repeal after the ruling, and an unknown wording", () => {
    expect(gradeChange("Art. 4. Treść.", "Art. 4. (uchylony)", true)).toBe("REPEALED");
    expect(gradeChange(null, "Art. 4. Treść.")).toBe("UNKNOWN");
  });

  it("the worst grade decides for the ruling", () => {
    expect(overallCurrency([{ grade: "SAME" }, { grade: "EDITORIAL" }])).toBe("EDITORIAL");
    expect(overallCurrency([{ grade: "SAME" }, { grade: "SUBSTANTIVE" }, { grade: "UNKNOWN" }])).toBe("SUBSTANTIVE");
    expect(overallCurrency([{ grade: "SUBSTANTIVE" }, { grade: "REPEALED" }])).toBe("REPEALED");
  });

  it("shows the words added and removed", () => {
    expect(wordDiff("Termin wynosi 14 dni.", "Termin wynosi 30 dni.")).toEqual({ added: ["30"], removed: ["14"] });
  });
});
