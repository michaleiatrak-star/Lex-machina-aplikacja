import { describe, expect, it } from "vitest";
import { answerDocumentMarkup, answerLetterMarkup } from "../src/answer-document.js";
import { letterMarkupAst } from "../src/letter-markup.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { restoreWithReport } from "../src/privacy/restoration-report.js";

const letter = (debtor: string) => [
  "## OSTATECZNE PRZEDSĄDOWE WEZWANIE DO ZAPŁATY", "",
  "**[Miejscowość], dnia [data]**", "",
  "**Od:**  ", "Jan Kowalski  ", "ul. Próbna 1, 00-001 Warszawa", "",
  "**Do:**  ", `${debtor}  `, "ul. Zmyślona 2, 30-002 Kraków", "",
  "Wzywam do zapłaty **10 000 zł** w terminie 14 dni od doręczenia wezwania.", "",
  "W razie braku zapłaty skieruję sprawę na drogę postępowania sądowego.", "",
  "**[Miejscowość], dnia [data]**", "",
  "____________________________  ", "Jan Kowalski  ", "[podpis]"
].join("\n");

// Live test 2026-12-23.
describe("the file of a letter written in the chat", () => {
  it("has the place and date once and the signer without the word for a signature", () => {
    const markup = answerLetterMarkup(letter("Anna Nowak"))!;
    expect(markup.split("[Miejscowość], dnia [data]")).toHaveLength(2);
    expect(markup).toContain("@PODPIS:\nJan Kowalski");
    expect(markup).not.toContain("[podpis]");
  });

  it("a full address before the date is dropped the same way", () => {
    const line = "ul. Próbna 1, 00-001 Warszawa, dnia 23 grudnia 2026 r.";
    const markup = answerLetterMarkup(letter("Anna Nowak").replaceAll("**[Miejscowość], dnia [data]**", line))!;
    expect(markup.split(line)).toHaveLength(2);
  });

  it("another date above the signature stays, and so does a lone field for the signature", () => {
    const text = letter("Anna Nowak").replace(/\*\*\[Miejscowość\], dnia \[data\]\*\*(?=\n\n_)/u, "Kraków, dnia 5 listopada 2026 r.").replace("Jan Kowalski  \n[podpis]", "[podpis]");
    const markup = answerLetterMarkup(text)!;
    expect(markup).toContain("Kraków, dnia 5 listopada 2026 r.");
    expect(markup).toContain("[podpis]");
  });

  it("a symbol the key does not know is a field to fill in, and the file is made", () => {
    const answer = restoreWithReport(letter("[PII:PERSON:0002]"), new PseudonymizationVault());
    const { markup } = answerDocumentMarkup(answer.text)!;
    expect(markup).toContain("[⬛ UZUPEŁNIJ: imię i nazwisko]");
    expect(answer.unresolved).toEqual(["[PII:PERSON:0002]"]);
    expect(() => letterMarkupAst(markup, { documentType: "letter", styleProfile: "lex-office-tnr-v1" })).not.toThrow();
  });
});
