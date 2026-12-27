import { describe, expect, it } from "vitest";
import { answerDocumentMarkup, answerLetterLines } from "../src/answer-document.js";
import { placeLegislativeNotes } from "../src/sejm-pending-acts.js";

const NOTE = "Prace legislacyjne: w Sejmie jest projekt zmiany aktu Prawo bankowe — druk nr 1 (10. kadencja). Do uchwalenia obowiązuje brzmienie powołane wyżej.";
const LETTER = [
  "Termin: jutro.", "", "Gniezno, dnia 28 grudnia 2026 r.", "", "Sąd Rejonowy w Gnieźnie", "I Wydział Cywilny", "",
  "**Powód:** Zakład Usług Budowlanych Cegła sp. z o.o.", "", "**Pozwany:** Jan Próbny", "adres: ul. Długa 1, 62-200 Gniezno", "",
  "**WNIOSEK O PRZYWRÓCENIE TERMINU**", "", "Na podstawie art. 168 § 1 k.p.c. wnoszę o przywrócenie terminu.", "", "Jan Próbny"
].join("\n");

describe("the letter's file (live runs 2026-12-27)", () => {
  it("keeps a claimant of one line ending with the company's legal form", () => {
    expect(answerDocumentMarkup(LETTER)!.markup).toMatch(/@STRONA:\n\*\*Powód:\*\* Zakład Usług Budowlanych Cegła sp\. z o\.o\./u);
  });

  it("still leaves out the answer's own sentence above the letter", () => {
    expect(answerDocumentMarkup(LETTER)!.markup).not.toContain("Termin: jutro");
    expect(answerDocumentMarkup(`Przygotowałem pismo dla Cegła sp. z o.o.\n\n${LETTER}`)!.markup).not.toContain("Przygotowałem");
  });

  it("puts the note on a pending bill below the letter, and drops one inside it from the file", () => {
    const notes = [{ anchors: ["art. 168 § 1 k.p.c."], line: NOTE }];
    expect(placeLegislativeNotes(LETTER, notes, answerLetterLines(LETTER)).endsWith(`Jan Próbny\n\n> ${NOTE}`)).toBe(true);
    const inside = placeLegislativeNotes(LETTER, notes);
    expect(inside).toContain(`terminu.\n\n> ${NOTE}`);
    expect(answerDocumentMarkup(inside)!.markup).not.toContain("Prace legislacyjne");
    expect(answerDocumentMarkup(inside)!.markup).toContain("wnoszę o przywrócenie");
  });

  it("drops the note below the letter from the file as well", () => {
    const below = placeLegislativeNotes(LETTER, [{ anchors: ["art. 168 § 1 k.p.c."], line: NOTE }], answerLetterLines(LETTER));
    const markup = answerDocumentMarkup(below)!.markup;
    expect(markup).not.toContain("Prace legislacyjne");
    expect(markup).toMatch(/@PODPIS:\nJan Próbny$/u);
  });

  it("keeps what the letter concerns, also when the line ends with a full stop", () => {
    const letter = LETTER.replace("**WNIOSEK", "Dotyczy: reklamacji nr R-9034, faktury z 24 sierpnia 2026 r.\n\n**WNIOSEK");
    expect(answerDocumentMarkup(letter)!.markup).toContain("@DOTYCZY: reklamacji nr R-9034, faktury z 24 sierpnia 2026 r.");
  });

  it("starts the letter under its label, not with the answer's notes above it", () => {
    for (const label of ["─── TREŚĆ PISMA ───", "=== PISMO ===", "**PROJEKT PISMA**"]) {
      const markup = answerDocumentMarkup(`**Gdzie:** u komornika w Gnieźnie\nulica i pokój w zawiadomieniu\n\n${label}\n\n${LETTER.slice(LETTER.indexOf("Gniezno"))}`)!.markup;
      expect(markup).not.toContain("u komornika");
      expect(markup).toContain("Sąd Rejonowy w Gnieźnie");
    }
  });
});
