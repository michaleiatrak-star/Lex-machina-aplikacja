import { describe, expect, it } from "vitest";
import { firmLegendPrompt, firmTokens, identityLegendPrompt, sameFirmGroups, personTokens, samePersonGroups } from "../src/privacy/identity-legend.js";

// a live case: the user in the question, the acquitted in the verdict (another case form), the
// attorney in full in one document and by surname alone in another; a second Kowalski and a
// Kowalska are not joined to anybody.
const names: Record<string, string> = {
  "[PII:PERSON:0001]": "Michał Kowalczyk",
  "[LMPII:D02:PERSON:0003]": "Michała Kowalczyka",
  "[LMPII:D04:PERSON:0001]": "Andrzej Zawadzki",
  "[LMPII:D05:PERSON:0002]": "Zawadzki",
  "[LMPII:D05:PERSON:0007]": "Jan Kowalski",
  "[LMPII:D06:PERSON:0001]": "Anna Kowalska",
  "[LMPII:D06:PERSON:0002]": "Kowalski"
};

describe("the same person under the symbols of different documents", () => {
  const tokens = personTokens([
    "Działam jako pokrzywdzony [PII:PERSON:0001].",
    "uniewinnia obwinionego [LMPII:D02:PERSON:0003]; adw. [LMPII:D04:PERSON:0001]",
    "adw. [LMPII:D05:PERSON:0002] i [LMPII:D05:PERSON:0007]; [LMPII:D06:PERSON:0001], [LMPII:D06:PERSON:0002]"
  ]);
  const groups = samePersonGroups(tokens, (token) => names[token] ?? null);

  it("joins case forms and a surname alone to the one full name", () => {
    expect(groups).toContainEqual(["[PII:PERSON:0001]", "[LMPII:D02:PERSON:0003]"]);
    expect(groups).toContainEqual(["[LMPII:D04:PERSON:0001]", "[LMPII:D05:PERSON:0002]"]);
  });

  it("never joins different persons: Jan Kowalski is not Anna Kowalska; the surname alone stays with Jan only when unique", () => {
    expect(groups.flat()).not.toContain("[LMPII:D06:PERSON:0001]");
    expect(groups.some((group) => group.includes("[LMPII:D05:PERSON:0007]") && group.includes("[LMPII:D06:PERSON:0001]"))).toBe(false);
  });

  it("the legend names symbols only and marks the user's", () => {
    const prompt = identityLegendPrompt(groups, new Set(["[PII:PERSON:0001]"]));
    expect(prompt).toContain("[PII:PERSON:0001] = [LMPII:D02:PERSON:0003] (osoba wymieniona w pytaniu użytkownika)");
    expect(prompt).not.toMatch(/Kowalczyk|Zawadzki/u);
  });

  it("tells the model which symbols of different documents are one firm, without its name (2026-12-24)", () => {
    const names: Record<string, string> = {
      "[LMPII:D01:FIRM:0001]": "Stolarnia Jarzębina", "[LMPII:D02:FIRM:0002]": "STOLARNIA JARZĘBINA",
      "[LMPII:D02:FIRM:0001]": "Stolarnia Kalina", "[LMPII:D03:FIRM:0001]": "Biurowe Przestrzenie Sowa"
    };
    const tokens = firmTokens([Object.keys(names).join(" "), "[LMPII:D01:PERSON:0001]"]);
    expect(tokens).toEqual(Object.keys(names));
    const groups = sameFirmGroups(tokens, (token) => names[token] ?? null);
    expect(groups).toEqual([["[LMPII:D01:FIRM:0001]", "[LMPII:D02:FIRM:0002]"]]);
    expect(firmLegendPrompt(groups)).toContain("- [LMPII:D01:FIRM:0001] = [LMPII:D02:FIRM:0002]");
    expect(firmLegendPrompt(groups)).not.toMatch(/Jarz/iu);
    expect(firmLegendPrompt([])).toBe("");
  });

  it("joins a firm kept in another case form by an older vault, through its base form (live pleading 2026-12-25)", () => {
    const names: Record<string, string> = { "[PII:FIRM:0001]": "Stolarnia Jarzębina", "[PII:FIRM:0003]": "Stolarnię Jarzębina", "[PII:FIRM:0004]": "Stolarnia Kalina" };
    const restore = (token: string) => names[token] ?? null;
    expect(sameFirmGroups(Object.keys(names), restore)).toEqual([]);
    expect(sameFirmGroups(Object.keys(names), restore, new Map([["Stolarnię Jarzębina", "Stolarnia Jarzębina"]]))).toEqual([["[PII:FIRM:0001]", "[PII:FIRM:0003]"]]);
  });
});
