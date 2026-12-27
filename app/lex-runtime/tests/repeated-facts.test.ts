import { describe, expect, it } from "vitest";
import { repeatedFacts, repeatedFactsNote } from "../src/repeated-facts.js";
import { reviewReportSection } from "../src/independent-review.js";

const letter = (body: string) => `**POZEW O ZAPŁATĘ**\n\n## ŻĄDANIA\n\nWnoszę o zasądzenie odsetek od wydania lokalu, które nastąpiło 27 marca 2025 r. po opóźnieniu prac elektrycznych.\n\n## UZASADNIENIE\n\n${body}`;
const FIRST = "Pozwana udostępniła pomieszczenia 27 marca 2025 r. z powodu przedłużających się prac elektrycznych.";

describe("facts told twice in the prose of a letter", () => {
  it("names the second description of the same event", () => {
    const found = repeatedFacts(letter(`${FIRST}\n\nJak wskazano, pozwana pomieszczenia udostępniła dopiero 27 marca 2025 r. przez prace elektryczne.`));
    expect(found).toHaveLength(1);
    expect(found[0]!.fact).toContain("27 marca 2025");
  });
  it("names a quote repeated in another paragraph", () => {
    const quote = "„Montaż przesuniemy odpowiednio, proszę się nie martwić terminem”";
    expect(repeatedFacts(letter(`Pozwana napisała: ${quote}.\n\nZapewnienie ${quote} wyklucza zarzut opóźnienia.`))[0]?.fact).toBe("ten sam cytat");
  });
  it("leaves the table, the evidence line, the demands and the evidence motions alone", () => {
    const table = "| Data | Zdarzenie |\n|---|---|\n| 27 marca 2025 r. | Pozwana udostępniła pomieszczenia po pracach elektrycznych |";
    const evidence = "Dowód: protokół z 27 marca 2025 r. o udostępnieniu pomieszczeń po pracach elektrycznych.";
    const motions = "## WNIOSKI DOWODOWE\n\nWnoszę o dowód z protokołu na fakt udostępnienia pomieszczeń przez pozwaną 27 marca 2025 r. po pracach elektrycznych.";
    expect(repeatedFacts(letter(`${table}\n\n${FIRST}\n\n${evidence}\n\n${motions}`))).toEqual([]);
  });
  it("leaves a reference back and another event of the same day alone", () => {
    expect(repeatedFacts(letter(`${FIRST}\n\nUdostępnienie lokalu (pkt 1) nastąpiło po terminie, więc opóźnienie obciąża pozwaną.\n\nFakturę doręczono kierownikowi budowy 27 marca 2025 r.`))).toEqual([]);
  });
  it("finds nothing in a letter with no recognised section", () => {
    expect(repeatedFacts(`${FIRST}\n\n${FIRST}`)).toEqual([]);
  });
  it("reaches the reports of the review", () => {
    const note = repeatedFactsNote(letter(`${FIRST}\n\nPonownie: ${FIRST}`));
    expect(note).toContain("FAKTY OPISANE DRUGI RAZ");
    expect(reviewReportSection(JSON.stringify({ verdict: "PEER-OK", repeatedNote: note, reviews: {} }))).toContain("FAKTY OPISANE DRUGI RAZ");
    expect(repeatedFactsNote(letter(FIRST))).toBe("");
  });
});
