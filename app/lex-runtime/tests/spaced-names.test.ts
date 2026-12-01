import { describe, expect, it } from "vitest";
import { detectSpacedNames } from "../src/privacy/spaced-names.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

describe("names in spaced letters (letterhead, OCR)", () => {
  it("finds a given name and surname set apart letter by letter, with or without a wider gap", () => {
    const text = "M I C H A Ł W I A T R A K\nadwokat\nA N N A   N O W A K";
    const found = detectSpacedNames(text).map((span) => [span.value, span.uncertain ?? null]);
    expect(found).toEqual([["M I C H A Ł W I A T R A K", null], ["A N N A   N O W A K", null]]);
  });

  it("leaves spaced headings and ordinary words alone (legal utility)", () => {
    expect(detectSpacedNames("U Z A S A D N I E N I E\nW Y R O K\nP O S T A N O W I E N I E\nS p r a w a")).toEqual([]);
  });

  it("one person, one token: the spaced header and the name in the text", async () => {
    const text = "M I C H A Ł W I A T R A K\nPowód Michał Wiatrak wnosi o zasądzenie.";
    // The dictionary recognizer (Stanza, SGJP) finds the name in running text, as in the app.
    const plain = text.indexOf("Michał Wiatrak");
    const recognizer = { recognize: async () => [{ start: plain, end: plain + 14, kind: "PERSON" as const, value: "Michał Wiatrak" }] };
    const result = await new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer).pseudonymize(text);
    expect(result.text).not.toMatch(/M I C H A Ł|Wiatrak/u);
    const tokens = [...result.text.matchAll(/\[PII:PERSON:(\d{4})/gu)].map((match) => match[1]);
    expect(tokens.length).toBe(2);
    expect(new Set(tokens).size).toBe(1);
  });
});
