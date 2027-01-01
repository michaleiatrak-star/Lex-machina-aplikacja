import { describe, expect, it } from "vitest";
import { answerLetterLines, letterText } from "../src/answer-document.js";
import { amountKeysIn, amountMatches } from "../src/amount-references.js";
import { unsourcedCaseClaims } from "../src/citation-identity.js";
import { unconfirmedRulings } from "../src/finalization-gate.js";
import { earlierSourcedLines, fieldUnsourcedFigures, unsourcedFiguresWarning, type FigureSources } from "../src/unsourced-figures.js";
import { VerificationLedger } from "../src/verification-ledger.js";

// The small claim of 2026-12-25 (invented parties): 50 chairs, 18 450 zł, 4 000 zł paid.
const DOCUMENTS = [
  "§ 1. Sprzedawca sprzedaje 50 krzeseł za łączną cenę 15 000,00 zł netto powiększoną o podatek VAT 23%, tj. 18 450,00 zł brutto. § 3. Cena płatna jest w terminie 14 dni. § 4. Kara umowna 1% ceny brutto za każdy dzień opóźnienia.",
  "Jutro przeleję 4 000 zł. Potwierdzam wpływ 4 000,00 zł w dniu 7 maja 2025 r. Wzywam do zapłaty 14 450,00 zł."
];
const ACT = "rekompensata stanowiąca równowartość kwoty: 2) 70 euro – gdy wartość świadczenia pieniężnego jest wyższa niż 5000 złotych, ale niższa niż 50 000 złotych";
const sources = (extra: Partial<FigureSources> = {}): FigureSources => ({
  factKeys: amountKeysIn(DOCUMENTS.join("\n")),
  factTexts: DOCUMENTS,
  readTexts: [ACT],
  provisionsRead: () => true,
  ...extra
});
const letter = (body: string, wps = "14 790 zł") => `Do sprawdzenia: kurs 4,1839 podałem z pamięci.

Sąd Rejonowy Poznań-Stare Miasto w Poznaniu
Wartość przedmiotu sporu: ${wps}
Opłata sądowa: 188 zł (czwarta część opłaty w kwocie 750 zł)

POZEW O ZAPŁATĘ

Wnoszę o zapłatę 14 450,00 zł (czternaście tysięcy czterysta pięćdziesiąt złotych) z odsetkami od 18 450,00 zł do dnia 7 maja 2025 r.
${body}

KONIEC PISMA
RAPORT: kurs 4,1839 do sprawdzenia`;

describe("figures of a letter from the model's memory", () => {
  it("puts a field in place of the rate, the sum counted from it and the total", () => {
    const out = fieldUnsourcedFigures(letter(`Na kwotę 14 742,87 zł składają się:
a) 14 450,00 zł – reszta ceny;
b) 292,87 zł (dwieście dziewięćdziesiąt dwa złote osiemdziesiąt siedem groszy) tytułem rekompensaty.
Rekompensata wynosi: 70 × 4,1839 zł = 292,87 zł.`, "14 743 zł"), sources());
    expect([...out.figures].sort()).toEqual(["14 742,87", "14 743", "292,87", "4,1839"]);
    const file = letterText(out.text)!;
    expect(file).not.toMatch(/4,1839|292,87|742,87|14 743|dwieście/u);
    expect(file).toContain("b) [Kwota do ustalenia] zł tytułem rekompensaty.");
    expect(file).toContain("70 × [Kurs waluty ze źródła] = [Kwota do ustalenia] zł.");
    // Only the letter is changed; the note above and the report below keep what the model disclosed.
    expect(out.text).toContain("kurs 4,1839 podałem z pamięci");
    expect(out.text).toContain("RAPORT: kurs 4,1839");
  });

  it("keeps the case's own figures, their arithmetic, the statute's amounts and the court fee", () => {
    const text = letter(`Do zapłaty pozostało 18 450,00 zł − 4 000,00 zł = 14 450,00 zł.
Zarzut dotyczy dwóch krzeseł o łącznej cenie 738,00 zł brutto (2 × 369,00 zł), a VAT wynosi 23%.
Nawet wtedy co najmniej 13 712,00 zł pozostawałoby należne.
Świadczenie jest wyższe niż 5 000 zł, ale niższe niż 50 000 zł. Paragraf 4 przewiduje karę 1% dziennie.
Dowód uiszczenia opłaty 188 zł.`, "14 450 zł");
    expect(fieldUnsourcedFigures(text, sources())).toMatchObject({ text, figures: [] });
  });

  it("keeps a share of one sum of the case in another, not a share of nothing", () => {
    const share = (percent: string) => fieldUnsourcedFigures(letter(`Kara odpowiada ${percent} wynagrodzenia netto.`, "14 450 zł"), sources({ factTexts: [...DOCUMENTS, "Wynagrodzenie 150 000 zł netto. Kara umowna 42 000 zł."] })).figures;
    expect(share("28%")).toEqual([]);
    expect(share("31%")).toEqual(["31%"]);
  });

  it("fields interest counted at a rate nobody read, and keeps it once the rate has a source", () => {
    const text = letter("Przy stopie 15,75% ⚠️ [NIEWERYFIKOWANE] odsetki wynoszą: 4 000,00 zł × 15,75% × 27/365 = 46,60 zł ⚠️ [NIEWERYFIKOWANE].\nŁącznie: 14 496,60 zł.", "14 497 zł");
    const out = fieldUnsourcedFigures(text, sources());
    expect([...out.figures].sort()).toEqual(["14 496,60", "14 497", "15,75%", "46,60"]);
    expect(letterText(out.text)).not.toContain("NIEWERYFIKOWANE");
    expect(fieldUnsourcedFigures(text, sources({ readTexts: [ACT, "odsetki wynoszą 15,75 % w stosunku rocznym"] })).figures).toEqual([]);
  });

  it("keeps the rate read from the NBP or given by the user, with what follows from it", () => {
    const text = letter("Rekompensata: 70 × 4,1839 zł = 292,87 zł.\nRazem 14 742,87 zł.", "14 743 zł");
    expect(fieldUnsourcedFigures(text, sources({ readTexts: [ACT, '{"code":"EUR","rates":[{"mid":4.1839}]}'] })).figures).toEqual([]);
    expect(fieldUnsourcedFigures(text, sources({ factTexts: [...DOCUMENTS, "Kurs NBP z 31.03.2025 to 4,1839"] })).figures).toEqual([]);
    // A wrong product of sourced figures is not sourced.
    expect(fieldUnsourcedFigures(letter("Rekompensata: 70 × 4,1839 zł = 299,87 zł.", "14 450 zł"), sources({ readTexts: [ACT, "4.1839"] })).figures).toEqual(["299,87"]);
  });

  it("keeps a rate an earlier step of the thread read, not one it marked or refused", () => {
    const text = letter("Rekompensata: 70 × 4,1839 zł = 292,87 zł.", "14 450 zł");
    const figures = (answer: string) => fieldUnsourcedFigures(text, sources({ readTexts: [ACT, earlierSourcedLines(`Policz rekompensatę\n\nAsystent: ${answer}\n\nUżytkownik: Popraw pozew`)] })).figures;
    expect(figures("Średni kurs euro NBP z 31 marca 2025 r.: 4,1839 zł.")).toEqual([]);
    expect(figures("Średni kurs euro: 4,1839 zł ⚠️ [NIEWERYFIKOWANE].")).toEqual(["4,1839", "292,87"]);
    expect(figures(`Średni kurs euro: 4,1839 zł.\n\n${unsourcedFiguresWarning(["4,1839", "292,87"])}`)).toEqual(["4,1839", "292,87"]);
  });

  it("leaves a sum the party proposes, an unread provision's tariff and an answer without a letter", () => {
    expect(fieldUnsourcedFigures(letter("Żądam też 30 000 zł tytułem zadośćuczynienia.\nŁącznie zadośćuczynienie to 30 000 zł.", "14 450 zł"), sources()).figures).toEqual([]);
    expect(fieldUnsourcedFigures(letter("Grzywna wynosi 7 777 zł (art. 5 ustawy).", "14 450 zł"), sources({ provisionsRead: (s) => !s.includes("art.") })).figures).toEqual([]);
    const analysis = "Rekompensata to 70 × 4,1839 zł = 292,87 zł.";
    expect(fieldUnsourcedFigures(analysis, sources())).toMatchObject({ text: analysis, figures: [] });
  });

  it("finds the letter between the report above it and the one below", () => {
    const text = `USTALENIA FAKTYCZNE SPRAWY\nx\n${letter("Koniec.")}`;
    const range = answerLetterLines(text)!;
    const lines = text.split("\n");
    expect(lines[range.from]).toContain("Sąd Rejonowy");
    expect(lines[range.to]).toBe("KONIEC PISMA");
  });

  it("marks such figures outside a letter too: the genitive, the rate, the compensation", () => {
    expect(amountMatches("Obok odsetek należy się 292,87 zł.").map((item) => item.text)).toEqual(["292,87 zł"]);
    expect(amountMatches("Średni kurs euro to 4,1839 zł.").map((item) => item.text)).toEqual(["4,1839 zł"]);
    expect(amountMatches("Rekompensata wynosi 292,87 zł.").map((item) => item.text)).toEqual(["292,87 zł"]);
  });
});

describe("rulings of a letter from the model's memory", () => {
  const cited = "Wnoszę o zapłatę. Tak wyrok SN z dnia 14 marca 2019 r., sygn. akt IV CSK 9871/17.";

  it("names a signature nothing confirms and no other", () => {
    expect(unconfirmedRulings(cited, new VerificationLedger(), [])).toEqual(["IV CSK 9871/17"]);
    expect(unconfirmedRulings(cited, new VerificationLedger(), ["Wyrok SN IV CSK 9871/17: teza"])).toEqual([]);
    const retrieved = new VerificationLedger();
    retrieved.addRetrievedCase("IV CSK 9871/17");
    expect(unconfirmedRulings(cited, retrieved, [])).toEqual([]);
    expect(unconfirmedRulings("Sygn. akt I C 900/26\n\nWnoszę o oddalenie powództwa w sprawie I C 900/26.", new VerificationLedger(), [])).toEqual([]);
  });

  it("sees the courts' view given with no ruling", () => {
    const kinds = (text: string) => unsourcedCaseClaims(text).map((item) => item.kind);
    expect(kinds("Sąd Najwyższy wielokrotnie wskazywał, że zawiadomienie po dwóch miesiącach jest spóźnione.")).toEqual(["COURT_WITHOUT_RULING"]);
    expect(kinds("W orzecznictwie Sądu Najwyższego przyjmuje się, że zawiadomienie jest spóźnione.")).toEqual(["COURT_WITHOUT_RULING"]);
    expect(kinds("Sąd Najwyższy wielokrotnie wskazywał (np. III CZP 25/11), że termin biegnie od doręczenia.")).toEqual([]);
    expect(kinds("Sąd Rejonowy wskazał w uzasadnieniu, że pozwany nie zapłacił.")).toEqual([]);
  });

  // The pleading of 2026-12-25: the claim's total and the value in dispute, the sum of its own four items, became fields.
  const CASE = ["Wynagrodzenie ryczałtowe 148 000,00 zł netto. Kara umowna 2% wynagrodzenia netto za każdy dzień. Nota: 14 dni x 2% x 148 000,00 zł = 41 440,00 zł.", "Wartość brutto: 182 040,00 zł. W dniu 14 lipca 2025 r. przelaliśmy 60 000 zł."];
  const ITEMS = `a) 122 040,00 zł tytułem reszty wynagrodzenia,
b) 713,43 zł tytułem odsetek od kwoty 60 000,00 zł,
c) 1 396,47 zł tytułem odsetek od kwoty 182 040,00 zł,
d) 425,07 zł tytułem rekompensaty.`;
  const counted = (body: string) =>
    fieldUnsourcedFigures(`=== PISMO ===\nPOZEW O ZAPŁATĘ\n${body}\n=== KONIEC PISMA ===`, { factKeys: amountKeysIn(CASE.join("\n")), factTexts: CASE, readTexts: ["713,43 zł; 1 396,47 zł; 425,07 zł; opłata 5%"], provisionsRead: () => true }).figures;

  it("keeps the total of the letter's own list, the value in dispute and the quarter of the fee", () => {
    expect(counted(`Wartość przedmiotu sporu: 124 575 zł\nWnoszę o zapłatę kwoty 124 574,97 zł, na którą składają się:\n${ITEMS}\nPobiera się jej czwartą część, czyli 1 558 zł.`)).toEqual([]);
    expect(counted(`Wnoszę o zapłatę kwoty 124 674,97 zł, na którą składają się:\n${ITEMS}\nPobiera się jej czwartą część, czyli 1 658 zł.`)).toEqual(expect.arrayContaining(["124 674,97", "1 658"]));
  });

  it("keeps the penalty for the days named and the share of the case's sum, not another one", () => {
    expect(counted("Kara obejmowałaby 13 dni, czyli 38 480,00 zł.\nKara sięga 28% wynagrodzenia netto.")).toEqual([]);
    expect(counted("Kara obejmowałaby 13 dni, czyli 39 480,00 zł.\nKara sięga 31% wynagrodzenia netto.")).toEqual(expect.arrayContaining(["39 480,00", "31%"]));
  });

  it("reads the rate of a sentence the application put a mark into", () => {
    const demand = (mark: string) => fieldUnsourcedFigures(`OSTATECZNE WEZWANIE DO ZAPŁATY\n\nWzywamy do zapłaty kwoty 10 218,10 zł.\n\nStopa odsetek do dnia 31 grudnia 2026 r.${mark} wynosi 13,75% w stosunku rocznym.\n\n| Podstawa | Okres | Odsetki |\n|---|---|---|\n| 9 840,00 zł | 18 września – 28 grudnia 2026 r. | 378,10 zł |`, {
      factKeys: [], factTexts: ["Faktura na 9 840,00 zł"], readTexts: ["wynosi 13,75 % w stosunku rocznym"], provisionsRead: () => true
    }).figures;
    expect(demand("")).toEqual([]);
    expect(demand(" ⚠️ [BŁĘDNIE POLICZONY TERMIN: powinno być 30 grudnia 2026 r. (środa)]")).toEqual([]);
  });

  it("accepts the interest whose rate, days and periods stand in the report under the letter only", () => {
    const facts = "Faktury: 9 840,00 zł, 12 300,00 zł, 11 070,00 zł. Wpłata 5 000,00 zł.";
    const demand = (interest: string, rate = "wynosi 13,75 % w stosunku rocznym") => fieldUnsourcedFigures(`=== PISMO ===
WEZWANIE DO ZAPŁATY
Wzywamy do zapłaty kwoty 28 982,03 zł: należność główna 28 210,00 zł i odsetki 772,03 zł, a dalej 10,63 zł za każdy dzień.
| Faktura | Pozostało | Odsetki |
|---|---|---|
| FV/112 | 9 840,00 zł | ${interest} |
| FV/131 | 7 300,00 zł | 227,12 zł |
| FV/149 | 11 070,00 zł | 166,81 zł |
| Razem | 28 210,00 zł | 772,03 zł |
Zaliczono 5 000,00 zł z 12 300,00 zł.
=== KONIEC PISMA ===
Stopa 13,75% rocznie, rok 365 dni.
| Podstawa | Okres | Dni | Odsetki |
|---|---|---|---|
| 9 840,00 zł | 18.09–28.12.2026 | 102 | ${interest} |
| 12 300,00 zł | 17.10–30.10.2026 | 14 | 64,87 zł |
| 7 300,00 zł | 31.10–28.12.2026 | 59 | 162,25 zł |
| 11 070,00 zł | 19.11–28.12.2026 | 40 | 166,81 zł |`, { factKeys: amountKeysIn(facts), factTexts: [facts], readTexts: [rate], provisionsRead: () => true }).figures;
    expect(demand("378,10 zł")).toEqual([]);
    expect(demand("478,10 zł")).toEqual(expect.arrayContaining(["478,10", "772,03"]));
    expect(demand("378,10 zł", "")).toEqual(expect.arrayContaining(["378,10", "772,03"]));
  });

  it("accepts the gross sum counted at 123% and a share counted from the daily rate and the days", () => {
    const facts = "Wynagrodzenie 148 000,00 zł netto powiększone o VAT 23%. Ostateczne 142 000,00 zł netto. Kara 2% za każdy dzień. Nota: 41 440,00 zł. Zapłacono 60 000,00 zł.";
    const figures = (body: string) => fieldUnsourcedFigures(`=== PISMO ===\nPOZEW O ZAPŁATĘ\n${body}\n=== KONIEC PISMA ===`, {
      factKeys: amountKeysIn(facts), factTexts: [facts], readTexts: [], provisionsRead: () => true
    }).figures;
    expect(figures(`Wnoszę o wyrok częściowy co do 73 220,00 zł.
Rachunek: 142 000,00 zł × 123% = 174 660,00 zł; 174 660,00 zł − 60 000,00 zł − 41 440,00 zł = 73 220,00 zł.
Kara wynosi 14 × 2% = 28% wynagrodzenia netto.`)).toEqual([]);
    expect(figures("To 142 000,00 zł netto, czyli z podatkiem VAT 23% 174 660,00 zł.")).toEqual([]);
    expect(figures("To 142 000,00 zł netto, czyli z podatkiem VAT 23% 175 660,00 zł.")).toEqual(["175 660,00"]);
    expect(figures("Rachunek: 142 000,00 zł × 1,23 = 174 660,00 zł.")).toEqual([]);
    expect(figures("Rachunek: 142 000,00 zł × 124% = 176 080,00 zł.\nKara wynosi 14 × 2% = 31% wynagrodzenia netto.").sort()).toEqual(["124%", "176 080,00", "31%"]);
  });

  it("the report of an analysis that says what the party demands is no letter", () => {
    const report = "PRZEJŚCIE III: RAPORT ADVERSARIALNY\nPerspektywa własna: ewentualnie żądamy obniżenia kary.\n\n§8. MODUŁY SPECJALISTYCZNE\n| Kara obniżona o połowę | 101 320,00 zł |";
    expect(answerLetterLines(report)).toBeNull();
    expect(fieldUnsourcedFigures(report, sources())).toMatchObject({ text: report, figures: [] });
    expect(answerLetterLines(`${report}\n\nPOZEW O ZAPŁATĘ\nWnoszę o zasądzenie 100 zł.`)).toEqual({ from: 6, to: 8 });
  });
});
