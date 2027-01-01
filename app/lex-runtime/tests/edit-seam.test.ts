import { describe, expect, it } from "vitest";
import { applyPointEdits } from "../src/answer-corrections.js";
import { afterSeam } from "../src/edit-seam.js";
import { applyTextEdits } from "../src/process-pleading-draft.js";
import { applyRemarks } from "../src/second-review.js";

const text = "Podstawa wniosków: art. 278 § 1 i art. 293 k.p.c. Wniosek jest potrzebny teraz.";
const from = "Podstawa wniosków: art. 278 § 1 i art. 293";
const to = "Podstawa wniosków: art. 278 § 1, art. 292 i art. 293 k.p.c.";
const fixed = "Podstawa wniosków: art. 278 § 1, art. 292 i art. 293 k.p.c. Wniosek jest potrzebny teraz.";

describe("the seam of an edit", () => {
  it("does not repeat words the new wording brought", () => {
    expect(applyPointEdits(text, JSON.stringify({ bylo: from, ma_byc: to })).text).toBe(fixed);
    expect(applyTextEdits(text, [{ from, to }]).text).toBe(fixed);
    expect(applyRemarks(text, [{ from, to }], "art. 292 k.p.c.").text).toBe(fixed);
  });
  it("keeps one full stop", () => {
    expect(applyTextEdits("Umowa z 7 maja 2025 r. wygasła.", [{ from: "Umowa z 7 maja 2025 r. wygasła", to: "Umowa wygasła." }]).text).toBe("Umowa wygasła.");
  });
  it("leaves a repetition that was there, figures, table cells and longer words", () => {
    expect(afterSeam("a k.p.c.", "b k.p.c.", " k.p.c. c")).toBe(" k.p.c. c");
    expect(afterSeam("kwota", "kwota 100", " 100 zł")).toBe(" 100 zł");
    expect(afterSeam("x", "| Powód |", " Powód | y")).toBe(" Powód | y");
    expect(afterSeam("x", "jest sąd", " sądowy")).toBe(" sądowy");
  });
});
