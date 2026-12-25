import { describe, expect, it } from "vitest";
import { applyPointEdits, POINT_EDITS_ROUND } from "../src/answer-corrections.js";

describe("a round that only edits by the findings", () => {
  it("has a short prompt of its own, without the skills", () => {
    expect(POINT_EDITS_ROUND.length).toBeLessThan(1_000);
    expect(POINT_EDITS_ROUND).toContain("[[LEXDOC:…]]");
  });

  it("changes only the named place", () => {
    const answer = "Termin wynosi 3 lata (art. 118 KC).\n\nKwota: 122 040 zł [[LEXDOC:1:0]].";
    const edited = applyPointEdits(answer, '{"bylo": "Termin wynosi 3 lata (art. 118 KC)", "ma_byc": "Termin wynosi dwa lata (art. 646 KC)"}');
    expect(edited.applied).toBe(1);
    expect(edited.text).toBe("Termin wynosi dwa lata (art. 646 KC).\n\nKwota: 122 040 zł [[LEXDOC:1:0]].");
  });
});
