import { describe, expect, it } from "vitest";
import { applyTextEdits } from "../src/process-pleading-draft.js";
import { compareFileWithDraft, draftLines } from "../src/file-consistency.js";

const STORED = "Wnoszę o zapłatę.\n\n(podpis)\n\n**Załączniki:**\n\n1. Umowa.\n2. Faktura.";

describe("a correction that quotes a bold heading replaces it with its bold marks (live pleading 2026-12-26)", () => {
  it("text put before the heading leaves the heading whole and the list readable", () => {
    const { text, missed } = applyTextEdits(STORED, [{ from: "**Załączniki:**", to: "## WNIOSKI DOWODOWE\n\nWnoszę o dowód z umowy.\n\n**Załączniki:**" }]);
    expect(missed).toEqual([]);
    expect(text).toBe("Wnoszę o zapłatę.\n\n(podpis)\n\n## WNIOSKI DOWODOWE\n\nWnoszę o dowód z umowy.\n\n**Załączniki:**\n\n1. Umowa.\n2. Faktura.");
    const file = [{ text: "Załączniki:", listItem: false }, { text: "Umowa.", listItem: true, number: 1 }, { text: "Faktura.", listItem: true, number: 2 }];
    expect(compareFileWithDraft(draftLines(text), file)).toEqual([]);
  });

  it("two bold parts at the edges of the fragment stay paired", () => {
    expect(applyTextEdits("Żądam **kwoty 100 zł** oraz **odsetek od dnia** wniesienia.", [{ from: "**kwoty 100 zł** oraz **odsetek od dnia**", to: "**kwoty 200 zł** oraz **odsetek od daty**" }]).text)
      .toBe("Żądam **kwoty 200 zł** oraz **odsetek od daty** wniesienia.");
  });

  it("a plain new wording of a bold fragment stays bold, as before", () => {
    expect(applyTextEdits(STORED, [{ from: "**Załączniki:**", to: "Załączniki do pozwu:" }]).text).toContain("**Załączniki do pozwu:**");
    expect(applyTextEdits(STORED, [{ from: "Załączniki:", to: "Wykaz załączników:" }]).text).toContain("**Wykaz załączników:**");
  });
});
