import { FinalizationGate, markUnverifiedReferences } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { describe, expect, it } from "vitest";
import { amountMatches } from "../src/amount-references.js";
import { evaluateCheckpointOutput } from "../src/process-checkpoint-contract.js";
import { applyTextEdits, pleadingStepText } from "../src/process-pleading-draft.js";
import { earlierSourcedLines, fieldUnsourcedFigures, sourcedRates, withoutReplacedWording, writtenLetterText, type FigureSources } from "../src/unsourced-figures.js";
import { amountKeysIn } from "../src/amount-references.js";

// The pipeline of a pleading (small claim of 2026-12-25, invented parties): after W2 the letter changes by
// corrections only, so what the model adds from memory comes in a correction.
const CASE = "Cena 18 450,00 zł brutto. Zapłacono 4 000,00 zł. Pozostaje 14 450,00 zł.";
const sources = (readTexts: string[] = []): FigureSources => ({ factKeys: amountKeysIn(CASE), factTexts: [CASE], readTexts, provisionsRead: () => true });
const STORED = "POZEW O ZAPŁATĘ\n\nWnoszę o zapłatę 14 450,00 zł.\n\nRekompensata zostanie przeliczona według kursu NBP.";
const correction = (from: string, to: string) => `RAPORT W3\n=== POPRAWKA ===\nBYŁO: ${from}\nMA BYĆ: ${to}\n=== KONIEC POPRAWKI ===\n`;

describe("figures and rulings a correction brings into the stored letter", () => {
  const from = "Rekompensata zostanie przeliczona według kursu NBP.";

  it("a rate from memory in a correction becomes a field, with the sum counted from it", () => {
    const out = fieldUnsourcedFigures(correction(from, "Rekompensata wynosi 70 × 4,1839 zł = 292,87 zł."), sources(), STORED);
    expect([...out.figures].sort()).toEqual(["292,87", "4,1839"]);
    const step = pleadingStepText(out.text, STORED);
    expect(step).toMatchObject({ kind: "FULL" });
    expect((step as { text: string }).text).toContain("Rekompensata wynosi 70 × [Kurs waluty ze źródła] = [Kwota do ustalenia] zł.");
    expect((step as { text: string }).text).toContain("14 450,00 zł");
  });

  it("the same rate read from the NBP in this turn stays, and its sum is the case's own", () => {
    const nbp = '{"table":"A","rates":[{"effectiveDate":"2025-03-31","mid":4.1839}]}';
    const answer = correction(from, "Rekompensata wynosi 70 × 4,1839 zł = 292,87 zł.");
    const out = fieldUnsourcedFigures(answer, sources([nbp]), STORED);
    expect(out.figures).toEqual([]);
    expect(out.text).toBe(answer);
    expect(out.derived).toEqual(expect.arrayContaining(["292,87Z", "4,1839Z"]));
    expect(sourcedRates("Kurs 4,1839 i 4,9999", [nbp])).toEqual(["4,1839Z"]);
  });

  it("a figure the stored letter has with no mark is not asked for again", () => {
    const stored = STORED.replace(from, "Rekompensata wynosi 292,87 zł.");
    const out = fieldUnsourcedFigures(correction("Rekompensata wynosi 292,87 zł.", "Rekompensata wynosi 292,87 zł i jest należna bez wezwania."), sources(), stored);
    expect(out.figures).toEqual([]);
  });

  it("the attack's correction of a sentence of the same answer still finds it after a figure became a field", () => {
    const sentence = "Rekompensata wynosi 292,87 zł.";
    const answer = `=== PISMO ===\nPOZEW O ZAPŁATĘ\n\nWnoszę o zapłatę 14 450,00 zł.\n\n${sentence}\n=== KONIEC PISMA ===\n\nRAPORT D\n${correction(sentence, "Rekompensata wynosi 292,87 zł i nie wymaga wezwania.")}`;
    const out = fieldUnsourcedFigures(answer, sources());
    const step = pleadingStepText(out.text, null);
    expect(step).toMatchObject({ kind: "FULL" });
    expect((step as { missed?: string[] }).missed ?? []).toEqual([]);
    expect((step as { text: string }).text).toContain("[Kwota do ustalenia] zł i nie wymaga wezwania");
  });

  it("the letter's own wording is judged, not the sentence a correction takes out", () => {
    const answer = correction("Jest to utrwalone orzecznictwo.", "Wynika to wprost z art. 471 KC.");
    expect(writtenLetterText(answer)).toBe("Wynika to wprost z art. 471 KC.");
    expect(withoutReplacedWording(answer)).not.toContain("utrwalone orzecznictwo");
    expect(writtenLetterText("RAPORT: bez zmian w piśmie.")).toBeNull();
  });

  it("a bare rate in a step's report is a figure to mark, so the next step does not take it as read", () => {
    expect(amountMatches("Kurs euro z 31 marca 2025 r.: 4,1839").map((item) => item.key)).toEqual(["4,1839Z"]);
    expect(earlierSourcedLines("Użytkownik: pozew\n\nAsystent: Kurs euro z 31 marca 2025 r.: 4,1839 ⚠️ [NIEWERYFIKOWANE]\n\nUżytkownik: tak")).toBe("");
  });
});

describe("placeholders W3 resolves", () => {
  const hole = "(⚠️[art. 627 KC — WERYFIKACJA W3])";
  const text = `Wynagrodzenie jest należne ${hole}.\n\nTermin minął ${hole}, a pozwany nie zapłacił.`;

  it("one correction resolves the placeholder in every place", () => {
    const out = applyTextEdits(text, [{ from: hole, to: "(art. 627 KC ✅ [VER: art. 627 KC, 2026-12-25])" }]);
    expect(out.missed).toEqual([]);
    expect(out.text).not.toContain("WERYFIKACJA W3");
    expect(out.text.match(/art\. 627 KC ✅/gu)).toHaveLength(2);
  });

  it("the quality step is not held by a placeholder quoted as the replaced text, and is by one left in the letter", () => {
    const answer = correction(hole, "(art. 627 KC)");
    const missing = (letter: string) => evaluateCheckpointOutput("CP-QUALITY", answer, { letter }).missing;
    expect(missing(text)).not.toContain("W3_ZASLEPKI_WERYFIKACJI");
    expect(missing(`${text}\n\n⚠️[art. 6 KC — WERYFIKACJA W3]`)).toContain("W3_ZASLEPKI_WERYFIKACJI");
  });
});

// The live pleading of 2026-12-25 lost its interest: the rates were read two steps earlier, the calculation stood in the report's table.
describe("interest counted at a rate read from its act", () => {
  const DOCS = "Faktura na 90 000,00 zł. Zapłacono 30 000,00 zł. Kara 2% od 80 000,00 zł za każdy dzień: 14 dni, 22 400,00 zł.";
  const given = (readTexts: string[] = []): FigureSources => ({ factKeys: amountKeysIn(DOCS), factTexts: [DOCS], readTexts, provisionsRead: () => true });
  const MARK = "✅ [VER: https://api.sejm.gov.pl/eli/acts/MP/2024/1106/text.pdf, 2026-12-25]";
  const thread = `Napisz pozew\n\nAsystent: | 17.06–30.06.2025 | 15,75%, M.P. 2024 poz. 1106 ${MARK} | 543,70 zł |\n| 1.07–14.07.2025 | 15,25%, M.P. 2025 poz. 602 ${MARK} | 526,44 zł |\n\nUżytkownik: tak`;
  const pleading = (first = "543,70") => `=== PISMO ===
POZEW O ZAPŁATĘ

Wnoszę o zapłatę odsetek od kwoty 90 000,00 zł za okres od 17 czerwca do 14 lipca 2025 r., to jest 1 070,14 zł.

| Okres | Podstawa | Stopa | Odsetki |
|---|---|---|---|
| 17.06–30.06.2025 (14 dni) | 90 000,00 zł | 15,75% | ${first} zł |
| 1.07–14.07.2025 | 90 000,00 zł | 15,25% | 526,44 zł |

Pozwany policzył też dzień odbioru. Bez tego dnia kara wynosiłaby 20 800,00 zł.
=== KONIEC PISMA ===`;

  it("rows of the letter's table, their sum and the penalty less a day stay", () => {
    expect(fieldUnsourcedFigures(pleading(), given([earlierSourcedLines(thread)])).figures).toEqual([]);
  });
  it("a refusal of the earlier step does not take away a rate its act carries", () => {
    const refused = `${thread}\n\nAsystent: ⚠️ Kontrola aplikacji: w piśmie wstawiono pola zamiast liczb bez źródła (15,75%; 543,70; 15,25%).\n\nUżytkownik: tak`;
    expect(fieldUnsourcedFigures(pleading(), given([earlierSourcedLines(refused)])).figures).toEqual([]);
  });
  it("a wrong result and a rate from memory are still fields", () => {
    expect(fieldUnsourcedFigures(pleading("553,70"), given([earlierSourcedLines(thread)])).figures).toEqual(expect.arrayContaining(["553,70"]));
    expect(fieldUnsourcedFigures(pleading(), given()).figures).toEqual(expect.arrayContaining(["15,75%", "543,70", "526,44", "1 070,14"]));
    expect(earlierSourcedLines("x\n\nAsystent: stopa 15,75%, M.P. 2024 poz. 1106 ⚠️ [NIEWERYFIKOWANE]")).toBe("");
  });
  // Live case of 2026-12-25: the act stood only in the marker, so the value in dispute became an empty field.
  it.each(["M.P. 2024 poz. 1106", "https://api.sejm.gov.pl/eli/acts/MP/2024/1106/text.pdf"])("the act named in the marker (%s) sources the rate, the interest and the value in dispute", (act) => {
    const docs = "Cena 18 450,00 zł. Zapłacono 4 000,00 zł. Do zapłaty 14 450,00 zł.";
    const thread = (mark: string) => `Napisz pozew\n\nAsystent: | 11.04–7.05.2025 | 18 450 zł | 15,75% ${mark} | 27 | 214,96 zł |\n\nUżytkownik: tak`;
    const answer = (interest: string, sum: string, value: string) => `| Należność główna | 14 450,00 zł |
| Odsetki od 4 000 zł za 11.04–7.05.2025 (27 dni × 15,75%) | ${interest} zł |
| Suma | ${sum} zł |

=== PISMO ===
POZEW O ZAPŁATĘ

Wartość przedmiotu sporu: ${value} zł

Wnoszę o zapłatę 14 450,00 zł. Do tej kwoty dolicza się ${interest} zł odsetek od zapłaconych 4 000,00 zł za okres od 11 kwietnia do 7 maja 2025 r.
=== KONIEC PISMA ===`;
    const given = (mark: string): FigureSources => ({ factKeys: amountKeysIn(docs), factTexts: [docs], readTexts: [earlierSourcedLines(thread(mark))].filter(Boolean), provisionsRead: () => true });
    const read = `✅ [VER: ${act}, 2026-12-25]`;
    expect(fieldUnsourcedFigures(answer("46,60", "14 496,60", "14 497"), given(read)).figures).toEqual([]);
    expect(fieldUnsourcedFigures(answer("56,60", "14 506,60", "14 507"), given(read)).figures).toEqual(expect.arrayContaining(["56,60", "14 507"]));
    expect(fieldUnsourcedFigures(answer("46,60", "14 496,60", "14 497"), given("⚠️ [NIEWERYFIKOWANE]")).figures).toEqual(expect.arrayContaining(["46,60"]));
  });
  it("a calculation in the report's table sources the figure a correction writes", () => {
    const stored = "POZEW O ZAPŁATĘ\n\nOdsetki wynoszą [Kwota do ustalenia] zł.";
    const answer = (value: string) => `| Odsetki | 90 000 × 15,75% × 14/365, M.P. 2024 poz. 1106 ${MARK} | ${value} zł |\n\n${correction("Odsetki wynoszą [Kwota do ustalenia] zł.", `Odsetki wynoszą ${value} zł.`)}`;
    const read = ["stopa odsetek ustawowych za opóźnienie w transakcjach handlowych 15,75%"];
    expect(fieldUnsourcedFigures(answer("543,70"), given(read), stored).figures).toEqual([]);
    expect(fieldUnsourcedFigures(answer("643,70"), given(read), stored).figures).toEqual(["643,70"]);
  });
  it("the value in dispute with interest on the part paid before the claim stays, a wrong one does not", () => {
    const stored = "POZEW O ZAPŁATĘ\n\nWartość przedmiotu sporu: 60 000 zł\n\nWnoszę o zapłatę 60 000,00 zł.";
    const answer = (total: string, value: string) => `| Odsetki | 90 000 × 15,75% × 14/365 | 543,70 zł |
| Odsetki | 90 000 × 15,25% × 14/365 | 526,44 zł |
| Odsetki od zapłaconych 30 000 zł | 181,23 + 175,48 | ${total} zł |

${correction("Wartość przedmiotu sporu: 60 000 zł", `Wartość przedmiotu sporu: ${value} zł`)}${correction("Wnoszę o zapłatę 60 000,00 zł.", `Do kwoty 60 000,00 zł dolicza się ${total} zł odsetek od części zapłaconej.`)}`;
    const read = ["stopa odsetek 15,75%", "stopa odsetek 15,25%"];
    expect(fieldUnsourcedFigures(answer("356,71", "60 357"), given(read), stored).figures).toEqual([]);
    expect(fieldUnsourcedFigures(answer("456,71", "60 457"), given(read), stored).figures).toEqual(expect.arrayContaining(["456,71", "60 457"]));
    expect(fieldUnsourcedFigures(answer("356,71", "60 357"), given(), stored).figures).toEqual(expect.arrayContaining(["356,71", "60 357"]));
  });

  it("finds a placeholder whose provision got the application's mark inside", () => {
    const text = "Kupujący traci uprawnienia ⚠️[art. 563 § 1 k.c. ⚠️ [NIEWERYFIKOWANE] — WERYFIKACJA W3]. Dalszy tekst.";
    const out = applyTextEdits(text, [{ from: "⚠️[art. 563 § 1 k.c. — WERYFIKACJA W3] ✅ [VER: art. 563 § 1 KC, 2027-01-01]", to: "(art. 563 § 1 k.c.)" }]);
    expect(out.missed).toEqual([]);
    expect(out.text).toBe("Kupujący traci uprawnienia (art. 563 § 1 k.c.). Dalszy tekst.");
    const marked = markUnverifiedReferences("Kupujący traci uprawnienia ⚠️[art. 563 § 1 k.c. — WERYFIKACJA W3].", new FinalizationGate().evaluate("Kupujący traci uprawnienia ⚠️[art. 563 § 1 k.c. — WERYFIKACJA W3].", new VerificationLedger()));
    expect(marked).toContain("⚠️[art. 563 § 1 k.c. — WERYFIKACJA W3]");
  });
});
