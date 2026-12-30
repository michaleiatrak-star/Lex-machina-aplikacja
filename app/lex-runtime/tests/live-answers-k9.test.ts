import { describe, expect, it } from "vitest";
import { amountKeysIn, ratioKeysOnLine } from "../src/amount-references.js";
import { FinalizationGate } from "../src/finalization-gate.js";
import { evaluateDeterministicWorkflowOutput, type DeterministicWorkflowPlan } from "../src/deterministic-workflow.js";
import { isStatutoryRate } from "../src/statutory-interest.js";
import { earlierCountedKeys, earlierNoticeRates, earlierSourcedLines, fieldUnsourcedFigures, type FigureSources } from "../src/unsourced-figures.js";
import { VerificationLedger } from "../src/verification-ledger.js";

// A demand for payment of 2026-12-30 (invented parties): a part payment goes to the interest first, the rest to the loan.
const CASE = "Pożyczka 12 000 zł udzielona 4 maja 2026 r., termin zwrotu 30 września 2026 r., zwrócono 2 000 zł dnia 15 października 2026 r.";
const sources: FigureSources = { factKeys: amountKeysIn(CASE), factTexts: [CASE], readTexts: ["Stopa odsetek ustawowych za opóźnienie wynosi 9,25% w stosunku rocznym."], provisionsRead: () => true };
const letter = (interest = "193,48", total = "10 239,10", days = "") => `=== PISMO ===
WEZWANIE DO ZAPŁATY

Wzywam do zapłaty, w terminie 7 dni od dnia doręczenia niniejszego wezwania:

1. kwoty 10 045,62 zł tytułem niezwróconej części pożyczki,
2. odsetek ustawowych za opóźnienie od kwoty 10 045,62 zł od dnia 16 października 2026 r. do dnia zapłaty.

Na dzień 30 grudnia 2026 r. odsetki z pkt 2 wynoszą ${interest} zł, a łączna należność ${total} zł.

Odsetki od 12 000 zł za okres 1–15 października 2026 r. wynoszą 45,62 zł.

Oświadczam, że w ramach propozycji ugody wpłatę 2 000 zł zaliczam na te odsetki (45,62 zł), a w pozostałej części (1 954,38 zł) na należność główną.

Stopa odsetek wynosi 9,25% w stosunku rocznym.

=== KONIEC PISMA ===

## CZĘŚĆ ROBOCZA (nie wysyłać)
${days}`;
const ROWS = `
| Okres | Podstawa | Stopa | Dni | Odsetki |
|---|---|---|---|---|
| 1–15.10.2026 | 12 000,00 zł | 9,25% | 15 | 45,62 zł |
| 16.10–30.12.2026 | 10 045,62 zł | 9,25% | 76 | 193,48 zł |
`;

describe("live answers of 2026-12-30 (a demand with interest)", () => {
  it("interest on the sum left after a part payment stays in the letter, with or without the table", () => {
    for (const text of [letter(undefined, undefined, ROWS), letter()]) {
      const out = fieldUnsourcedFigures(text, sources);
      expect(out.figures).toEqual([]);
      expect(out.derived).toEqual(expect.arrayContaining(["10045,62Z", "1954,38Z", "193,48Z", "10239,10Z"]));
    }
  });

  it("a wrong sum of interest is still a field", () => {
    expect(fieldUnsourcedFigures(letter("203,48", "10 249,10"), sources).figures.sort()).toEqual(["10 249,10", "203,48"]);
  });

  const amounts = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount" && finding.status !== "VERIFIED").map((finding) => finding.reference.claim);

  it("the term the letter sets and a proposal of numbers are no claims about the law", () => {
    expect(amounts("Wzywam do zapłaty w terminie 7 dni od dnia doręczenia wezwania.\n\nTermin 7 dni biegnie od dojścia pisma do spółki (art. 61 § 1 KC).")).toEqual([]);
    expect(amounts("Wzywam do zapłaty w terminie 7 dni od dnia doręczenia wezwania.\n\nUstawowy termin 7 dni wynika z art. 61 § 1 KC.")).toEqual(["7 dni"]);
    expect(amounts("- Próg 20%, termin 14 dni i miesięczne wypowiedzenie to propozycje do negocjacji.")).toEqual([]);
    expect(amounts("- Termin ustawowy 14 dni to propozycja ustawodawcy.")).toEqual(["14 dni"]);
  });

  it("an article named alone is the one whose paragraphs were read, in one act only", () => {
    const read = (claim: string, sourceUrl: string) => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, sourceUrl, fetchedAt: "2026-12-30T10:00:00.000Z", sourceTier: "R1" as const, verificationMethod: "mcp_call" as const, evidence: "Art. 11.\n1.\nWypowiedzenie następuje na piśmie." });
    const known = (...records: ReturnType<typeof read>[]) => {
      const ledger = new VerificationLedger();
      for (const record of records) ledger.add(record as never);
      return new FinalizationGate().evaluate("- S1: art. 11 w zakresie potrzebnym do tych klauzul.", ledger).findings.every((finding) => finding.status !== "MISSING_LEDGER_RECORD");
    };
    const tenants = read("art. 11 ust. 1 ustawy o ochronie praw lokatorów", "https://api.sejm.gov.pl/eli/acts/DU/2023/725/text.html#arti_11");
    expect(known(tenants)).toBe(true);
    expect(known(tenants, read("art. 11 ust. 1 KC", "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.html#arti_11"))).toBe(false);
    expect(known()).toBe(false);
  });

  it("a corrected letter needs no repeated advice; a new one does", () => {
    const text = "## TREŚĆ PISMA\npismo\n=== KONIEC PISMA ===\n### Co zmieniłam\n### HYBRID-VALIDATION\nPismo zawiera 2 pól do uzupełnienia.";
    const plan = { id: "SIMPLE_LETTER_V1" } as DeterministicWorkflowPlan;
    expect(evaluateDeterministicWorkflowOutput(plan, text, { checkpointTurn: true, correction: true }).result).toBe("PASS");
    expect(evaluateDeterministicWorkflowOutput(plan, text, { checkpointTurn: true }).missing).toEqual(["UWAGI PRAKTYCZNE", "CO DALEJ"]);
  });

  it("a sum the previous answer already gave is still the case's arithmetic, and its rate read in the notice too", () => {
    const earlier = "Odsetki wynoszą 45,62 zł, razem 10 239,10 zł.\nStopa odsetek 9,25% obowiązuje od 5 marca 2026 r. (M.P. 2026 poz. 367).";
    const out = fieldUnsourcedFigures(letter(), { ...sources, readTexts: [...sources.readTexts, earlier] });
    expect(out.derived).toEqual(expect.arrayContaining(["45,62Z", "10239,10Z"]));
    expect(earlierNoticeRates(earlier)).toEqual(["9,25P"]);
    expect(earlierNoticeRates("Stopa odsetek 11,25% rocznie.")).toEqual([]);
  });

  it("a daily penalty times the days named is arithmetic; another sum is not", () => {
    const facts = (text: string) => {
      const ledger = new VerificationLedger();
      for (const key of amountKeysIn("Kara umowna 200 zł za każdy dzień opóźnienia.")) ledger.addFactAmount(key);
      return new FinalizationGate().evaluate(text, ledger).findings.filter((finding) => finding.reference.kind === "amount" && finding.status !== "VERIFIED").map((finding) => finding.reference.claim);
    };
    expect(facts("| Kara umowna za opóźnienie | 6 000 zł za 30 dni, w 8. dniu już 1 600 zł | 0 zł kary |")).toEqual([]);
    expect(facts("| Kara umowna za opóźnienie | 6 500 zł za 30 dni |")).toEqual(["6 500 zł", "30 dni"]);
    expect(ratioKeysOnLine("Kara 6 000 zł to 250% czynszu 2 400 zł.")).toContain("250P");
    expect(ratioKeysOnLine("Kara 6 000 zł to 260% czynszu 2 400 zł.")).not.toContain("260P");
  });

  it("the journal beside an article names its act; an act listed before a semicolon does not", () => {
    const read = (claim: string, act: string) => ({ claim, kind: "statute" as const, status: "VERIFIED" as const, sourceUrl: `https://api.sejm.gov.pl/eli/acts/DU/${act}/text.html#x`, fetchedAt: "2026-12-30T10:00:00.000Z", sourceTier: "R1" as const, verificationMethod: "mcp_call" as const, evidence: "Art.\n1.\nKaucja.\n2.\nZwrot." });
    const missing = (text: string) => {
      const ledger = new VerificationLedger();
      for (const record of [read("art. 6 ust. 1 ustawy o ochronie praw lokatorów", "2023/725"), read("art. 11 ust. 1 ustawy o ochronie praw lokatorów", "2023/725"), read("art. 675 KC", "2026/795")]) ledger.add(record as never);
      return new FinalizationGate().evaluate(text, ledger).findings.filter((finding) => finding.status === "MISSING_LEDGER_RECORD").map((finding) => finding.reference.claim);
    };
    expect(missing("- S1: przeczytałem art. 6 OchrLok (Dz.U. 2023 poz. 725) oraz art. 675 KC.")).toEqual([]);
    expect(missing("- S1: przeczytałem art. 6 (Dz.U. 2020 poz. 111) oraz art. 675 KC.")).toContain("art. 6");
    expect(missing("- S1: przeczytałem art. 675 KC; art. 11 w zakresie potrzebnym do tych klauzul.")).toEqual([]);
    expect(missing("- S1: przeczytałem art. 675 KC; art. 11 KC w zakresie potrzebnym.")).toEqual(["art. 11 KC"]);
    expect(missing("- S1: przeczytałem art. 675 KC; art. 12 w całości.")).toHaveLength(1);
  });

  it("periods written „od … do …”, a day's interest and the variant in the notes", () => {
    const text = `=== PISMO ===
WEZWANIE DO ZAPŁATY

1. **10 000,00 zł** tytułem niezwróconej części pożyczki,
2. **45,62 zł** tytułem odsetek ustawowych za opóźnienie od kwoty 12 000,00 zł za okres od 1 do 15 października 2026 r.,
3. **192,60 zł** tytułem odsetek ustawowych za opóźnienie od kwoty 10 000,00 zł za okres od 16 października do 30 grudnia 2026 r.,
czyli łącznie **10 238,22 zł**.

Stopa odsetek wynosi 9,25% w stosunku rocznym. Od 31 grudnia odsetki rosną o około 2,53 zł dziennie.
=== KONIEC PISMA ===

Można zaliczyć 2 000 zł najpierw na odsetki. Kapitał wyniósłby wtedy 10 045,62 zł. Opłata wynosi 750 zł.`;
    const out = fieldUnsourcedFigures(text, sources);
    expect(out.figures).toEqual([]);
    expect(out.derived).toEqual(expect.arrayContaining(["45,62Z", "192,60Z", "10238,22Z", "2,53Z", "10045,62Z"]));
    expect(out.derived).not.toContain("750Z");
  });

  it("the rate in a sentence that does not repeat the word interest still counts the demand and its table", () => {
    const text = (first: string, total: string) => `=== PISMO ===
WEZWANIE DO ZAPŁATY

1. kwoty **10 000,00 zł** tytułem niezwróconej części pożyczki,
2. kwoty **${total} zł** tytułem odsetek ustawowych za opóźnienie za okres od 1 października do 30 grudnia 2026 r.

Należą się odsetki ustawowe za opóźnienie (art. 481 § 1 KC). Od 5 marca 2026 r. wynoszą one 9,25% w stosunku rocznym.

| Okres | Podstawa | Liczba dni | Kwota |
|---|---|---|---|
| 1–15 października 2026 r. | 12 000,00 zł | 15 | ${first} zł |
| 16 października – 30 grudnia 2026 r. | 10 000,00 zł | 76 | 192,60 zł |
| **Razem** | | **91** | **${total} zł** |
=== KONIEC PISMA ===`;
    expect(fieldUnsourcedFigures(text("45,62", "238,22"), sources).figures).toEqual([]);
    expect(fieldUnsourcedFigures(text("54,62", "247,22"), sources).figures).toEqual(expect.arrayContaining(["54,62", "247,22"]));
  });

  it("„art. 720 § 1 i 2 Kodeksu cywilnego” is covered by the article read whole", () => {
    for (const claim of ["art. 720 KC", "art. 720 § 1 i 2 KC", "art. 720 § 2 KC"]) {
    const ledger = new VerificationLedger();
    ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=72", fetchedAt: "2026-12-30T10:00:00.000Z", sourceTier: "R1", verificationMethod: "mcp_call", evidence: "Art. 720. § 1. Przez umowę pożyczki dający pożyczkę zobowiązuje się. § 2. Umowa pożyczki, której wartość przekracza tysiąc złotych, wymaga zachowania formy dokumentowej." } as never);
    const found = new FinalizationGate().evaluate("Udzieliłam pożyczki (art. 720 § 1 i 2 Kodeksu cywilnego).", ledger).findings.map((finding) => [finding.reference.claim, finding.status]);
    // Only the ✅ is missing, and it is added by the program; never "not in the sources".
    expect(found.map(([, status]) => status)).toEqual(["MISSING_VERIFICATION_MARKER", "MISSING_VERIFICATION_MARKER"]);
    }
  });

  it("keeps the sums an earlier answer counted, and not the ones it marked", () => {
    const thread = "Użytkownik: wezwanie\n\nAsystent: 1. odsetki **193,48 zł** od 10 045,62 zł,\nZ opłatą 31,10 zł ⚠️ [NIEWERYFIKOWANE].\nWynoszą one 9,25% w stosunku rocznym.\nStopa kredytu 7,77% w stosunku rocznym.\nOpłata wynosi 400 zł.\n\nUżytkownik: Uzupełnij dane";
    const changes = [{ from: "2026-03-05", rate: 3.75, lombard: 4.25 }];
    expect(earlierCountedKeys(earlierSourcedLines(thread), (rate) => isStatutoryRate(rate, changes))).toEqual(["193,48Z", "10045,62Z", "9,25P"]);
  });

  it("the time between the case's dates is not an unread term", () => {
    const marked = (text: string) => new FinalizationGate().evaluate(text, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.reference.claim);
    const dates = "Wyrok z 5 marca 2025 r., termin 30 września 2026 r., stan na 30 grudnia 2026 r.\n\n";
    expect(marked(`${dates}- Istotne odstępy: 15 dni od terminu do częściowej zapłaty i 3 miesiące od terminu do dziś.`).join()).not.toContain("miesi");
    expect(marked(`${dates}- Interwały: istotne jest około 22 miesiące od wyroku.`).join()).not.toContain("miesi");
    expect(marked(`${dates}Termin na wniesienie skargi wynosi 3 miesiące od doręczenia.`).join()).toContain("3 miesi");
  });
});
