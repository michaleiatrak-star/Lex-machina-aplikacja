import { describe, expect, it } from "vitest";
import { joinLines } from "../src/privacy/line-joins.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

// A recognizer that knows one name, written whole: it finds "Jana Kowalskiego" only when the
// hyphenated line end ("Kowal-⏎skiego") is read as one word.
const recognizer = {
  recognize: async (text: string) =>
    [...text.matchAll(/Jana Kowalskiego|Anny Watracz/gu)].map((match) => ({
      start: match.index!,
      end: match.index! + match[0].length,
      kind: "PERSON" as const,
      value: match[0],
      confidence: 0.9,
      source: "AUTO" as const
    }))
};
const pseudonymize = (text: string) => new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer).pseudonymize(text);

describe("personal data split by a line break (user report 2026-12-15)", () => {
  const cases: Array<[string, string, string[]]> = [
    ["PESEL", "Pozwany, PESEL 440514\n01359, zamieszkały", ["440514", "01359"]],
    ["PESEL without label", "Pozwany 440514\n01359 zamieszkały", ["440514", "01359"]],
    ["bank account", "na rachunek 57 8717 1123 3010\n1000 8973 0001 w terminie", ["3010", "8973"]],
    ["NIP", "Wykonawca, NIP 526-025-\n02-74, oświadcza", ["526-025", "02-74"]],
    ["e-mail", "kontakt: jan.kowal\nski@example.com w dni robocze", ["jan.kowal", "example.com"]],
    ["address", "zamieszkały przy ul. Wojska\nPolskiego 3, 23-300 Janów\nLubelski, wnosi", ["Wojska", "Polskiego 3", "Lubelski"]],
    ["hyphenated name", "pełnomocnik powoda Jana Kowal-\nskiego wniósł", ["Kowal", "skiego"]]
  ];
  for (const [name, text, hidden] of cases) {
    it(`masks ${name}`, async () => {
      const result = await pseudonymize(text);
      for (const part of hidden) expect(result.text, result.text).not.toContain(part);
    });
  }

  it("keeps the words around the data and the line structure", async () => {
    const result = await pseudonymize("Pozwany, PESEL 440514\n01359, zamieszkały");
    expect(result.text).toMatch(/^Pozwany, PESEL \[[^\]]+\], zamieszkały$/u);
  });

  it("does not join a blank line or make numbers of separate lines one identifier", async () => {
    expect(joinLines("a\n\nb", "spaced")).toBeNull();
    const result = await pseudonymize("Kwota 440514\n\n01359 zł");
    expect(result.text).toContain("440514");
  });

  it("keeps a double surname's hyphen and drops a word's", () => {
    expect(joinLines("Brzezińska-\nKról i Kowal-\nski", "spaced")!.text).toBe("Brzezińska-Król i Kowalski");
    expect(joinLines("jan.kowal\nski@x.pl i dalej \n tekst", "glued")!.text).toBe("jan.kowalski@x.pl i dalej \n tekst");
  });
});
