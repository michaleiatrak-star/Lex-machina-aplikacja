import { describe, expect, it } from "vitest";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { isRomanNumeral, personPart } from "../src/privacy/generic-words.js";
import { surnameMentions } from "../src/privacy/surname-propagation.js";

const span = (text: string, value: string) => ({ start: text.indexOf(value), end: text.indexOf(value) + value.length, value });

describe("a roman numeral is no name (replica 2026-12-22)", () => {
  it("\"Tom III\" is a volume; a name next to a numeral stays a name", () => {
    expect(personPart("Komentarz, Tom III, red. M. Habdas", span("Komentarz, Tom III, red. M. Habdas", "Tom III"))).toBeNull();
    expect(personPart("III. Istotność", span("III. Istotność", "III"))).toBeNull();
    const text = "Jan Testowy II wniósł pozew";
    expect(personPart(text, span(text, "Jan Testowy II"))?.value).toBe("Jan Testowy II");
    expect(personPart("JAN XI", span("JAN XI", "JAN XI"))?.value).toBe("JAN XI");
    expect(personPart("Świadek Tom Testowy", span("Świadek Tom Testowy", "Tom Testowy"))?.value).toBe("Tom Testowy");
    expect(personPart("I. Testowa", span("I. Testowa", "I. Testowa"))?.value).toBe("I. Testowa");
    for (const word of ["III", "IV", "XII"]) expect(isRomanNumeral(word)).toBe(true);
    for (const word of ["I", "Mill", "Li", "LI", "DIM", "IIII"]) expect(isRomanNumeral(word), word).toBe(false);
  });

  it("the headings of a pleading are not masked after the volume was read", async () => {
    const recognizer = { recognize: async (text: string) => [...text.matchAll(/Tom III|Jan Testowy/gu)].map((match) => ({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON" as const, value: match[0], confidence: 0.9, source: "AUTO" as const })) };
    const pseudonymizer = new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer as never);
    await pseudonymizer.pseudonymize("Kodeks cywilny. Komentarz. Tom III. Powód Jan Testowy.");
    const heading = await pseudonymizer.pseudonymize("III. Istotność wniosków dowodowych\n\nJan Testowy wnosi o oddalenie.");
    expect(heading.text).toContain("III. Istotność");
    expect(heading.text).not.toContain("Testowy");
  });

  it("an older case key with such a person does not spread it", () => {
    const form = (text: string) => ({ text, source: "rule", confidence: 1 });
    const entity = { type: "person", canonical: "Tom III", gender: "m1", number: "sg", forms: { NOM: form("Tom III"), GEN: form("Toma III") } };
    expect(surnameMentions("III. Istotność wniosków. Pozwany III.", [entity] as never, () => false)).toEqual([]);
  });

  it("a heading's number and a common word that is also a surname are no person (live lawsuit 2027-01-01)", async () => {
    const recognizer = { recognize: async (text: string) => [...text.matchAll(/I\. Pożyczka|I\. Nowak|Pożyczka(?= ze)/gu)].map((match) => ({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON" as const, value: match[0], confidence: 0.9, source: "AUTO" as const })) };
    const pseudonymizer = new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer as never);
    const draft = "### I. Pożyczka z 10 marca 2025 r.\n\nPozwany nie zwrócił pożyczki.\n\n### II. Pożyczka ze stycznia 2026 r.";
    expect((await pseudonymizer.pseudonymize(draft)).text).toBe(draft);
    expect((await pseudonymizer.pseudonymize("I. Nowak zeznał, że zapłacił. II część zeznań dalej.")).text).not.toContain("Nowak");
  });
});
