import { describe, expect, it } from "vitest";
import { auditKeepsAnswer } from "../src/document-generation-validation.js";
import { answerDocumentMarkup, answerLetterMarkup, letterText } from "../src/answer-document.js";
import { documentCompletenessWarnings } from "../src/document-completeness.js";
import { letterMarkupAst } from "../src/letter-markup.js";
import { amountKeysIn } from "../src/amount-references.js";
import { statedAmounts } from "../src/amount-references.js";
import { processDocumentCitationMarkers } from "../src/document-citations.js";
import { addVerifiedJournalAddresses, FinalizationGate, detectLegalReferences, softenRemainingBlockers } from "../src/finalization-gate.js";
import { statuteItems } from "../src/statute-content-check.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { argumentSchemaGaps } from "../src/pleading-standard.js";
import { fieldUnsourcedFigures, unsourcedFigures, type FigureSources } from "../src/unsourced-figures.js";

// The demand of 2026-12-26 (invented parties): invoices of 9 840, 12 300 (5 000 paid) and 11 070 zł.
const DOCUMENTS = ["Faktury: 9 840,00 zł, doręczona 3.09.2026; 12 300,00 zł, doręczona 2.10.2026, wpłata 5 000,00 zł z 30.10.2026; 11 070,00 zł, doręczona 4.11.2026."];
const sources = (extra: Partial<FigureSources> = {}): FigureSources => ({
  factKeys: amountKeysIn(DOCUMENTS.join("\n")),
  factTexts: DOCUMENTS,
  readTexts: ["wysokość odsetek ustawowych za opóźnienie w transakcjach handlowych wynosi 13,75% w stosunku rocznym"],
  provisionsRead: () => true,
  ...extra
});
const demand = (first = "378,10", total = "772,03", daily = "10,63") => `Leszno, dnia 28 grudnia 2026 r.

**OSTATECZNE PRZEDSĄDOWE WEZWANIE DO ZAPŁATY**

Wzywamy do zapłaty kwoty 28 210,00 zł z odsetkami.

| Faktura | Do zapłaty |
|---|---|
| FV/112/2026 | 9 840,00 zł |
| FV/131/2026 (12 300,00 zł, wpłacono 5 000,00 zł) | 7 300,00 zł |
| FV/149/2026 | 11 070,00 zł |

Odsetki przysługują na podstawie art. 7 ust. 1 ustawy z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych (Dz. U. z 2023 r. poz. 1790; dalej: u.p.n.o.). Ich stopa wynosi 13,75% w stosunku rocznym.

| Faktura | Podstawa | Okres | Dni | Odsetki |
|---|---|---|---|---|
| FV/112/2026 | 9 840,00 zł | 18.09–28.12.2026 | 102 | ${first} zł |
| FV/131/2026 | 12 300,00 zł | 17.10–30.10.2026 | 14 | 64,87 zł |
| FV/131/2026 | 7 300,00 zł | 31.10–28.12.2026 | 59 | 162,25 zł |
| FV/149/2026 | 11 070,00 zł | 19.11–28.12.2026 | 40 | 166,81 zł |
| **Razem** | | | | **${total} zł** |

Dalsze odsetki wynoszą ${daily} zł za każdy dzień.

Na podstawie art. 10 ust. 1 pkt 2 u.p.n.o. wierzycielowi przysługuje rekompensata.

………………………………………
Prezes Zarządu

**Załączniki:**
1. Kopie faktur.

---

# CZĘŚĆ ROBOCZA (nie wysyłać)

## Czego celowo nie ma w wezwaniu

- **Kara umowna.** Zastrzeżenie jest nieważne; kara wyniosłaby 23 443,80 zł.
`;

describe("a demand for payment with a table of interest", () => {
  it("keeps interest at the rate stated above the table, its total and the daily sum", () => {
    expect(fieldUnsourcedFigures(demand(), sources())).toMatchObject({ text: demand(), figures: [] });
  });

  it("keeps the daily interest that ends the paragraph stating the rate", () => {
    const text = demand().replace("w stosunku rocznym.\n", "w stosunku rocznym. Dalsze odsetki wynoszą 10,63 zł za każdy dzień opóźnienia.\n");
    expect(fieldUnsourcedFigures(text, sources()).figures).toEqual([]);
    expect(fieldUnsourcedFigures(text.replace("10,63 zł za każdy dzień opóźnienia", "11,63 zł za każdy dzień opóźnienia"), sources()).figures).toEqual(["11,63"]);
  });

  it("still puts a field in place of interest that does not follow from the rate, the sum and the days", () => {
    expect([...fieldUnsourcedFigures(demand("391,40", "785,33", "11,20"), sources()).figures].sort()).toEqual(["11,20", "391,40", "785,33"]);
  });

  it("takes the words of a removed sum with it, after bold as well", () => {
    const text = demand().replace("kwoty 28 210,00 zł z odsetkami", "kwoty **31 222,33 zł** (słownie: trzydzieści jeden tysięcy dwieście dwadzieścia dwa złote 33/100)");
    expect(fieldUnsourcedFigures(text, sources()).text).toContain("kwoty **[Kwota do ustalenia] zł**.");
  });

  it("does not take a rate no source gives", () => {
    expect(fieldUnsourcedFigures(demand(), sources({ readTexts: [] })).figures).toContain("378,10");
  });

  it("leaves the working part out of the letter and of its file", () => {
    expect(letterText(demand())).not.toMatch(/ROBOCZA|Kara umowna/u);
    const file = answerDocumentMarkup(demand())!;
    expect(file.letter).toBe(true);
    expect(file.markup).toContain("Kopie faktur.");
    expect(file.markup).not.toMatch(/ROBOCZA|celowo|23 443,80/u);
    // The same place without the words: a rule and a heading below the attachments.
    expect(answerDocumentMarkup(demand().replace("CZĘŚĆ ROBOCZA (nie wysyłać)", "Ryzyka i dalsze kroki"))!.markup).not.toMatch(/Ryzyka|23 443,80/u);
  });

  it("confirms the rate of interest by the minister's notice read, not by the provision beside it", () => {
    const line = "Odsetki przysługują na podstawie art. 7 ust. 1 u.p.n.o. Ich stopa wynosi 13,75% w stosunku rocznym.";
    const rate = (evidence: string) => {
      const ledger = new VerificationLedger();
      ledger.add({ claim: "M.P. 2026 poz. 642", kind: "journal", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/MP/2026/642/text.pdf", checkedAt: "2026-12-26T10:00:00.000Z", evidence } as never);
      return new FinalizationGate().evaluate(line, ledger).findings.find((finding) => finding.reference.kind === "amount")?.status;
    };
    expect(rate("Obwieszczenie w sprawie wysokości odsetek ustawowych za opóźnienie w transakcjach handlowych: 13,75% w stosunku rocznym.")).toBe("VERIFIED");
    expect(rate("Obwieszczenie w sprawie wysokości odsetek ustawowych za opóźnienie w transakcjach handlowych: 14,00% w stosunku rocznym.")).toBe("UNVERIFIED_NOT_MARKED");
  });

  it("reads the abbreviation defined in the bracket of the journal", () => {
    const claims = detectLegalReferences(demand()).map((reference) => reference.claim);
    expect(claims.some((claim) => /^art\. 10 ust\. 1 pkt 2 ustawy o przeciwdziałaniu nadmiernym opóźnieniom/u.test(claim))).toBe(true);
  });
});

describe("an act named once in full and then referred to", () => {
  const act = "ustawy z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";
  const claimsIn = (text: string) => detectLegalReferences(text).filter((reference) => reference.kind === "statute").map((reference) => reference.claim);
  const full = "o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";

  it("reads \"tej ustawy\" and the act's date alone as that act", () => {
    const text = `Odsetki przysługują na podstawie art. 7 ust. 1 ${act} (Dz. U. z 2023 r. poz. 1790), bez wezwania.\n\nRekompensata przysługuje na podstawie art. 10 ust. 1 pkt 2 tej ustawy.\n\nWierzyciel zastrzega prawo (art. 10 ust. 2 ustawy z dnia 8 marca 2013 r.).`;
    expect(claimsIn(text).slice(1)).toEqual([`art. 10 ust. 1 pkt 2 ustawy ${full}`, `art. 10 ust. 2 ustawy ${full}`]);
    const ledger = new VerificationLedger();
    ledger.add({ claim: `art. 10 ustawy ${full}`, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html#arti_10", checkedAt: "2026-12-26T10:00:00.000Z", evidence: "Art. 10. 1. Wierzycielowi przysługuje rekompensata: 1) 40 euro; 2) 70 euro. 2. Zwrot kosztów." } as never);
    const statuses = new FinalizationGate().evaluate(text, ledger).findings.filter((finding) => finding.reference.claim.startsWith("art. 10")).map((finding) => finding.record?.status);
    expect(statuses).toEqual(["VERIFIED", "VERIFIED"]);
  });

  it("reads \"ustawy\" as the act the text defines so (dalej: ustawa), not as the start of another act's name", () => {
    const text = `Odsetki przysługują na podstawie art. 7 ust. 1 ${act} (Dz. U. z 2023 r. poz. 1790; dalej: ustawa).\n\nNa podstawie art. 10 ust. 1 pkt 2 ustawy Przewoźnikowi przysługuje rekompensata.\n\nPrzedawnienie: art. 118 ustawy – Kodeks cywilny.`;
    const claims = claimsIn(text);
    expect(claims).toContain(`art. 10 ust. 1 pkt 2 ustawy ${full}`);
    expect(claims.filter((claim) => claim.startsWith("art. 118"))).not.toContain(`art. 118 ustawy ${full}`);
  });

  it("does not guess when another act stands between or the date names none", () => {
    expect(claimsIn(`Podstawą jest art. 7 ${act}. Stosuje się też Kodeks cywilny.\nZgodnie z art. 10 tej ustawy należy zapłacić.`)).toContain("art. 10");
    expect(claimsIn(`Podstawą jest art. 7 ${act}.\nZgodnie z art. 10 ustawy z dnia 9 maja 2014 r. należy zapłacić.`)).toContain("art. 10");
  });
});

describe("an objection to an order for payment", () => {
  it("checks a provision with a section sign whose code comes from another line", () => {
    // 420 s of work ended with "Nie udało się przygotować odpowiedzi": the claim's "§" was escaped in a "u" pattern.
    const record = (claim: string, act: string) => ({ claim, kind: "statute", status: "VERIFIED", sourceUrl: `https://api.sejm.gov.pl/eli/acts/${act}/text.html`, evidence: `${claim}: brzmienie przepisu o terminie dwóch tygodni od doręczenia nakazu.` }) as never;
    const records = [record("art. 480^2 § 2 pkt 1", "DU/2026/468"), record("art. 6 KC", "DU/2026/795")];
    const letter = "Dwutygodniowy termin (art. 480² § 2 pkt 1 ustawy z dnia 17 listopada 1964 r. – Kodeks postępowania cywilnego, Dz. U. z 2026 r. poz. 468 z późn. zm.; dalej: k.p.c.) kończyłby się w sobotę.";
    expect(statuteItems(letter, records).map((item) => item.record.claim)).toEqual(["art. 480^2 § 2 pkt 1"]);
  });

  it("does not mark a monthly fee times the months named, nor the time between two dates of the letter", () => {
    const ledger = new VerificationLedger();
    ledger.addFactAmount("199Z");
    const statuses = (line: string) => new FinalizationGate().evaluate(line, ledger).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.reference.claim);
    expect(statuses("Co do opłat za październik, listopad i grudzień 2021 r. (597,00 zł) podnoszę zarzut przedawnienia z art. 118 k.c.")).toEqual([]);
    expect(statuses("Opłaty za lipiec–wrzesień 2021 r. (597,00 zł) uległy przedawnieniu (art. 118 k.c.).")).toEqual([]);
    expect(statuses("Opłaty za lipiec–wrzesień 2021 r. (796,00 zł) uległy przedawnieniu (art. 118 k.c.).")).toEqual(["796,00 zł"]);
    const time = (count: number) => statuses(`Termin upłynął 31 grudnia 2024 r. (art. 118 k.c.).\nPozew wniesiono 14 września 2026 r.\nOd przedawnienia minęło ponad ${count} miesięcy (art. 117 k.c.).`);
    expect(time(20)).toEqual([]);
    expect(time(26)).toEqual(["26 miesięcy"]);
  });

  it("takes into the summary a sum counted in a plain sentence, and not another one", () => {
    const ledger = new VerificationLedger();
    ledger.addFactAmount("199Z");
    const summary = (paid: string, total: string) => new FinalizationGate().evaluate([
      "Opłaty za lipiec, sierpień i wrzesień 2021 r. zapłaciłam po 199,00 zł każdą. Żądanie jest bezzasadne co do 597,00 zł.",
      "Za okres od stycznia do czerwca 2022 r. opłaty się nie należą, co obejmuje sześć opłat po 199,00 zł, czyli 1 194,00 zł.",
      `Zarzuty przedawnienia obejmują całe żądanie wraz z odsetkami. Niezależnie od nich żądanie jest bezzasadne co do ${total} zł (${paid} zł + 1 194,00 zł).`
    ].join("\n"), ledger).findings.filter((item) => item.reference.kind === "amount" && item.status !== "VERIFIED").map((item) => item.reference.claim);
    expect(summary("597,00", "1 791,00")).toEqual([]);
    expect(summary("697,00", "1 891,00")).toEqual(["1 891,00 zł", "697,00 zł"]);
  });

  const article = { claim: "art. 481 KC", kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=50", fetchedAt: "2026-12-26T10:00:00.000Z", evidence: "Art. 481. § 1. Jeżeli dłużnik opóźnia się ze spełnieniem świadczenia pieniężnego, wierzyciel może żądać odsetek." };
  const { evidence: _text, ...dateOnly } = article;

  it("reads a paragraph from the article's text also when the article was checked again without its text", () => {
    const ledger = new VerificationLedger();
    ledger.add(article as never);
    ledger.add({ ...dateOnly, claim: "art. 481 k.c.", fetchedAt: "2026-12-26T10:05:00.000Z" } as never);
    const [finding] = new FinalizationGate().evaluate("Nie należą się także odsetki (art. 481 § 1 k.c.).", ledger).findings;
    expect(finding?.record?.status).toBe("VERIFIED");
    const [absent] = new FinalizationGate().evaluate("Nie należą się także odsetki (art. 481 § 9 k.c.).", ledger).findings;
    expect(absent?.record).toBeUndefined();
  });

  it("gives a verified reference left without its mark that mark, never the warning that nothing confirms it", () => {
    const ledger = new VerificationLedger();
    ledger.add(article as never);
    const url = "https://sn.pl/pl/wyszukiwarka-orzeczen?orzeczenie=abc";
    ledger.add({ claim: "sygn. III CZP 42/04", kind: "case", status: "VERIFIED", caseScope: "FULL_TEXT", caseSignature: "III CZP 42/04", sourceUrl: url, sourceAnchorUrl: url, fetchedAt: "2026-12-26T10:00:00.000Z" } as never);
    const line = "Nie należą się odsetki (art. 481 § 1 k.c.; uchwała z 26 stycznia 2005 r., III CZP 42/04).";
    const softened = softenRemainingBlockers(line, new FinalizationGate().evaluate(line, ledger));
    expect(softened.text.match(/✅ \[VER:/gu)).toHaveLength(2);
    expect(softened.text).not.toContain("NIEWERYFIKOWANE");
    expect(softened.marked).toEqual([]);
  });

  it("does not call the title of a transfer or the calendar an unsourced quote or figure", () => {
    const source = "Tytułem przelewu proszę podać numer faktury.";
    const cited = processDocumentCitationMarkers("W tytule przelewu: „FV/112/2026, FV/139/2026, wezwanie z 26 grudnia”.", [{ id: "D1", fileName: "a.docx", text: source, pages: [], chunks: [{ id: "c1", text: source }] }] as never, {} as never);
    expect(cited.text).not.toContain("NIEODNALEZIONY");
    expect(statedAmounts("rok 365 dni").length).toBeGreaterThan(0);
    const ledger = new VerificationLedger();
    const findings = new FinalizationGate().evaluate("Odsetki: kwota × stawka × dni / 365 (rok 365 dni), art. 481 k.c.", ledger).findings.filter((item) => item.reference.kind === "amount");
    expect(findings).toEqual([]);
  });

  it("recognises a sum the letter calculated in one paragraph in the demand, in the total and rounded, and no other sum", () => {
    const ledger = new VerificationLedger();
    ledger.add(article as never);
    for (const key of ["14450Z", "4000Z", "292,87Z", "15,75P"]) ledger.addFactAmount(key);
    const letter = (interest: string, total: string, rounded: string) => new FinalizationGate().evaluate([
      `Nakaz co do kwoty ${total} zł wraz z odsetkami ustawowymi (art. 481 k.c.), w tym:`,
      `b) ${interest} zł – odsetki od części ceny zapłaconej po terminie,`,
      "Odsetki od 11 kwietnia do 7 maja 2025 r.: 4 000,00 zł × 15,75% × 27/365 = 46,60 zł.",
      `Wartość przedmiotu sporu obejmuje cenę, odsetki i rekompensatę, łącznie ${total} zł, po zaokrągleniu ${rounded} zł.`
    ].join("\n"), ledger).findings.filter((item) => item.reference.kind === "amount" && item.status !== "VERIFIED").map((item) => item.reference.claim);
    expect(letter("46,60", "14 789,47", "14 790")).toEqual([]);
    expect(letter("56,60", "14 799,47", "14 890")).toEqual(["14 799,47 zł", "56,60 zł", "14 799,47 zł", "14 890 zł"]);
  });

  it("recognises the rounding of a sum named elsewhere and a difference the line itself names, and no other sum", () => {
    const ledger = new VerificationLedger();
    ledger.add(article as never);
    for (const key of ["14450Z", "4000Z", "292,87Z", "15,75P", "738Z"]) ledger.addFactAmount(key);
    const open = (difference: string, rounded: string) => new FinalizationGate().evaluate([
      "Odsetki (art. 481 k.c.): 4 000,00 zł × 15,75% × 27/365 = 46,60 zł od 11 kwietnia do 7 maja 2025 r.",
      "Razem 14 789,47 zł.",
      `| Wyrok częściowy: ${difference} zł | reszta ceny pomniejszona o 738,00 zł; odsetki od 1 sierpnia 2025 r. |`,
      `Wartość sporu: po zaokrągleniu ${rounded} zł. Opłata podstawowa wynosi 750 zł: art. 13 ust. 1 ustawy o kosztach sądowych.`
    ].join("\n"), ledger).findings.filter((item) => item.reference.kind === "amount" && item.status !== "VERIFIED").map((item) => item.reference.claim);
    expect(open("13 712,00", "14 790")).toEqual(["750 zł"]);
    expect(open("13 812,00", "14 890")).toEqual(["13 812,00 zł", "14 890 zł", "750 zł"]);
  });

  it("recognises a total of the answer's own table and of a written subtraction, and no wrong total", () => {
    const ledger = new VerificationLedger();
    for (const key of ["122040Z", "60000Z", "41440Z", "425,07Z"]) ledger.addFactAmount(key);
    const open = (total: string, partial: string) => new FinalizationGate().evaluate([
      `Żądanie: ${total} zł z odsetkami od 17 czerwca 2025 r.`,
      "| Pozycja | Kwota |",
      "|---|---|",
      "| Reszta wynagrodzenia | 122 040,00 zł |",
      "| Pozycja dodatkowa | 713,43 zł |",
      "| Rekompensata | 425,07 zł |",
      `| Razem | ${total} zł |`,
      `| Wyrok częściowy na ${partial} zł z odsetkami | najniższa kwota: 174 660 − 60 000 − 41 440 |`
    ].join("\n"), ledger).findings.filter((item) => item.reference.kind === "amount" && item.status !== "VERIFIED").map((item) => item.reference.claim);
    expect(open("123 178,50", "73 220")).toEqual([]);
    expect(open("123 187,50", "73 320")).toEqual(expect.arrayContaining(["123 187,50 zł", "73 320 zł"]));
  });

  it("recognises the sum of a table's rows from one period on, to the grosz", () => {
    const ledger = new VerificationLedger();
    ledger.addFactAmount("1099,72Z");
    const open = (total: string) => new FinalizationGate().evaluate([
      "| Okres | Odsetki |",
      "|---|---|",
      "| 17–30.06.2025 | 1 099,72 zł |",
      "| 01–14.07.2025 | 1 064,81 zł |",
      "| 15.07–31.12.2025 | 8 668,18 zł |",
      "",
      `Odsetki razem: ${total} zł przy krótszym terminie.`
    ].join("\n"), ledger).findings.filter((item) => item.reference.kind === "amount" && item.status !== "VERIFIED" && item.reference.line === 7).map((item) => item.reference.claim);
    expect(open("10 832,71")).toEqual([]);
    expect(open("10 823,71")).toEqual(["10 823,71 zł"]);
  });

  it("adds no second journal address when the letter defines the act with its own", () => {
    const ledger = new VerificationLedger();
    ledger.add(article as never);
    const defined = "Zapłata przed terminem (art. 481 KC) nie zwalnia. Kodeks cywilny (Dz. U. z 2026 r. poz. 795 z późn. zm.; dalej: KC).";
    expect(addVerifiedJournalAddresses(defined, ledger).text).toBe(defined);
    expect(addVerifiedJournalAddresses("Odsetki (art. 481 KC).", ledger).text).toBe("Odsetki (art. 481 KC (Dz.U. 2026 poz. 795)).");
  });

  it("writes the address after the whole word when the act was checked under another ending", () => {
    const ledger = new VerificationLedger();
    ledger.add({ ...article, claim: "art. 71 ust. 2 Prawa budowlane", currentEli: "DU/2026/524" } as never);
    expect(addVerifiedJournalAddresses("Zgłoszenie (art. 71 ust. 2 Prawa budowlanego).", ledger).text).toBe("Zgłoszenie (art. 71 ust. 2 Prawa budowlanego (Dz.U. 2026 poz. 524)).");
  });

  it("writes the address after the whole title of an act, never inside it", () => {
    const read = (claim: string, eli: string) => {
      const ledger = new VerificationLedger();
      ledger.add({ kind: "statute", claim, status: "VERIFIED", verifiedAt: "2026-12-27", confidence: "HIGH", sourceType: "ELI_ISAP", sourceUrl: `https://api.sejm.gov.pl/eli/acts/${eli}/text.pdf#page=2` } as never);
      return (text: string) => addVerifiedJournalAddresses(text, ledger).text;
    };
    const copyright = read("art. 41 ustawy o prawie autorskim", "DU/2025/24");
    expect(copyright("Podstawa: art. 41 ustawy o prawie autorskim i prawach pokrewnych.")).toBe("Podstawa: art. 41 ustawy o prawie autorskim i prawach pokrewnych (Dz.U. 2025 poz. 24).");
    expect(copyright("Podstawa: art. 41 ustawy o prawie autorskim i art. 65 KC.")).toBe("Podstawa: art. 41 ustawy o prawie autorskim (Dz.U. 2025 poz. 24) i art. 65 KC.");
    expect(read("art. 146ef ustawy o podatku od towarów", "DU/2026/1263")("Stawka: art. 146ef ustawy o podatku od towarów i usług.")).toBe("Stawka: art. 146ef ustawy o podatku od towarów i usług (Dz.U. 2026 poz. 1263).");
    // A title the list does not know: no address inside it, also none at all.
    expect(read("art. 5 ustawy o wyrobach budowlanych", "DU/2021/1213")("Zob. art. 5 ustawy o wyrobach budowlanych i ich częściach.")).toBe("Zob. art. 5 ustawy o wyrobach budowlanych i ich częściach.");
  });

  it("counts the interest of a table whose periods are written in words, and still refuses a wrong sum", () => {
    const table = (interest: string, total: string) => ["WEZWANIE DO ZAPŁATY", "", "Do: Tkalnia sp. z o.o.", "",
      `Odsetki wynoszą łącznie ${total} zł. Stopa odsetek ustawowych za opóźnienie wynosi 13,75% rocznie.`, "",
      "| Faktura | Podstawa | Okres | Dni | Odsetki |", "|---|---|---|---|---|",
      `| FV/112/2026 | 9 840,00 zł | 18 września – 28 grudnia 2026 r. | 102 | ${interest} zł |`,
      "| FV/131/2026 | 12 300,00 zł | 17 – 30 października 2026 r. | 14 | 64,87 zł |", "",
      "Z poważaniem", "Prezes Zarządu"].join("\n");
    const figures = (text: string) => unsourcedFigures(text, { factKeys: ["9840Z", "12300Z"], factTexts: [], readTexts: ["wynosi: 13,75 % w stosunku rocznym"], provisionsRead: () => true });
    expect(figures(table("378,10", "442,97"))).toEqual([]);
    expect(figures(table("391,81", "456,68"))).toEqual(expect.arrayContaining(["391,81", "456,68"]));
  });

  it("checks the arguments of the letter, not the working part under it", () => {
    const notes = `## Ocena szans\n\n${"Szanse są bardzo dobre, bo przedawnienie obejmuje całość żądania. ".repeat(6)}`;
    const letter = (fallback: string) => ["SPRZECIW OD NAKAZU ZAPŁATY", "", "Wnoszę o:", "1. oddalenie powództwa w całości.", "", "UZASADNIENIE", "",
      "### I. Przedawnienie", "", "Powód może twierdzić, że termin biegnie od wezwania. Zarzut jest bezzasadny. Dowód: pozew.", "", fallback, "",
      "Z poważaniem", "Joanna Testowa", "", "Załączniki:", "1. odpis sprzeciwu.", "", "# CZĘŚĆ ROBOCZA (nie składać do sądu)", "", notes].join("\n");
    const elements = (text: string) => argumentSchemaGaps(text).map((gap) => gap.element);
    expect(elements(letter("Gdyby jednak Sąd nie uwzględnił zarzutu przedawnienia, powództwo podlega oddaleniu z innej przyczyny."))).toEqual([]);
    expect(elements(letter("Koszty ponosi powód."))).toEqual(["ZAMKNIĘCIE FURTKI"]);
  });
});

describe("the file of a letter with a reference left marked", () => {
  const events = [
    { type: "route", target: "prawny-router-v3", status: "OK" },
    { type: "tool_decision", target: "verify_legal_reference", status: "BLOCKED" },
    { type: "gate", target: "G8_HARD_GATE_FINALIZATION", status: "DEGRADED" },
    { type: "gate", target: "G39I_COMMON_LEGAL_INVARIANTS", status: "BLOCKED" },
    { type: "gate", target: "G39H_WORKFLOW_FINALIZATION", status: "BLOCKED" }
  ] as Parameters<typeof auditKeepsAnswer>[2];
  const audit = { result: "BLOCKED", missing: [], violations: ["blocked_event_present"] };

  it("is made by the application, not written again by the model", () => {
    expect(auditKeepsAnswer(audit, "DEGRADED", events)).toBe(true);
    expect(auditKeepsAnswer({ result: "PASS" }, "PASS", [])).toBe(true);
  });

  it("another blocked gate, a missing step or a blocked finalization still keeps nothing", () => {
    // Every citation confirmed, only the gates of the source check red: the answer is kept too.
    expect(auditKeepsAnswer(audit, "PASS", events)).toBe(true);
    expect(auditKeepsAnswer(audit, "BLOCKED", events)).toBe(false);
    expect(auditKeepsAnswer({ ...audit, missing: ["provider_end"] }, "DEGRADED", events)).toBe(false);
    expect(auditKeepsAnswer({ ...audit, violations: ["router_not_first_skill"] }, "DEGRADED", events)).toBe(false);
    expect(auditKeepsAnswer(audit, "DEGRADED", [...events, { type: "gate", target: "G16_PRIVACY", status: "BLOCKED" }] as typeof events)).toBe(false);
  });
});

describe("a letter two people sign for a company (demand for payment, 2026-12-27)", () => {
  const letter = [
    "Leszno, dnia 28 grudnia 2026 r.", "", "Wierzyciel:", "Trakt sp. z o.o.", "ul. Spedycyjna 8, 64-100 Leszno", "", "# WEZWANIE DO ZAPŁATY", "",
    "Wzywamy do zapłaty 100 zł w terminie 7 dni od dnia doręczenia wezwania.", "", "Za Trakt sp. z o.o.:", "",
    "___________________________", "Jan Nowak", "Prezes Zarządu", "", "___________________________", "Anna Kot", "Członek Zarządu", "",
    "Załączniki (kopie):", "1. Umowa.", "2. Faktura."
  ].join("\n");

  it("both signatures, each on a line of its own, and the list of attachments are recognised", () => {
    const markup = answerDocumentMarkup(letter)!.markup;
    expect(markup.slice(markup.indexOf("@PODPIS:")).split("\n")).toEqual([
      "@PODPIS:", "Za Trakt sp. z o.o.:", "___________________________", "Jan Nowak", "Prezes Zarządu", "___________________________", "Anna Kot", "Członek Zarządu",
      "@ZALACZNIKI: (kopie)", "1. Umowa.", "2. Faktura."
    ]);
    const ast = letterMarkupAst(markup, { documentType: "letter", styleProfile: "OFFICE" } as never);
    expect(documentCompletenessWarnings(ast as never, letter).join(" ")).not.toContain("podpisu");
    expect(JSON.stringify(ast.blocks)).toContain("Załączniki (kopie):");
    const signature = JSON.stringify(ast.blocks.filter((block) => block.type === "signature"));
    expect(signature.match(/…{10,}/gu)).toHaveLength(2);
  });

  it("one signer stays as before", () => {
    const one = letter.replace(/___________________________\nAnna Kot\nCzłonek Zarządu\n\n/u, "").replace("Za Trakt sp. z o.o.:\n\n", "");
    expect(answerDocumentMarkup(one)!.markup).toContain("@PODPIS:\nJan Nowak\nPrezes Zarządu\n@ZALACZNIKI: (kopie)");
  });
});

describe("a contract laid out by the application (2026-12-27)", () => {
  const contract = [
    "Oto jednolity tekst umowy.", "", "---", "", "# UMOWA WDROŻENIOWA NR 8/2026", "", "zawarta w Poznaniu pomiędzy:", "", "**Alfa sp. z o.o.**, zwaną „Zamawiającym”,", "",
    "## § 1. Terminy", "", "1. Wykonawca wykona:", "   - a) **Etap I** – do 8 stycznia 2027 r.;", "   - b) **Etap II** – do 29 stycznia 2027 r.", "2. Terminy są wiążące.", "",
    "| Zamawiający | Wykonawca |", "|---|---|", "| ……………………… | ……………………… |", "| Jan Nowak | Anna Kot |", "", "# CZĘŚĆ ROBOCZA (poza tekstem umowy)", "", "Ślad weryfikacji."
  ].join("\n");

  it("the contract alone, its points with one mark, the parties' table as the signatures", () => {
    const kept = answerDocumentMarkup(contract)!;
    expect(kept.letter).toBe(true);
    expect(kept.markup).not.toContain("Ślad weryfikacji");
    const ast = letterMarkupAst(kept.markup, { documentType: "contract", styleProfile: "lex-classic-clean-v1" } as never);
    const lists = ast.blocks.filter((block) => block.type === "list") as Array<{ ordered: boolean; items: unknown[]; levels?: number[] }>;
    expect(lists).toHaveLength(1);
    expect(lists[0]!.ordered).toBe(true);
    expect(lists[0]!.items).toHaveLength(4);
    expect(JSON.stringify(lists)).not.toContain("a)");
    expect(documentCompletenessWarnings(ast as never, contract).join(" ")).not.toContain("podpisu");
  });
});

describe("facts that need their own proof (2026-12-27)", () => {
  const letter = (blocks: string) => `# SPRZECIW\n\nWnoszę o oddalenie powództwa.\n\n## UZASADNIENIE\n\n${blocks}\n`;
  const unproven = (blocks: string) => argumentSchemaGaps(letter(blocks)).some((gap) => gap.element === "DOWÓD");

  it("not the position on the claim nor a short closing block on the other side's burden", () => {
    expect(unproven(`### I. Stanowisko co do twierdzeń pozwu\n\nPrzyznaję, że zawarłam umowę. Zaprzeczam, że powód nabył wierzytelność. ${"Zaprzeczam także pozostałym twierdzeniom pozwu. ".repeat(8)}`)).toBe(false);
    expect(unproven(`### VI. Pozostałe opłaty\n\nOpłaty za październik są przedawnione, a powód nie wykazał, że nabył wierzytelność z tego tytułu. ${"Powództwo podlega oddaleniu także w tej części. ".repeat(4)}`)).toBe(false);
  });

  it("still a block that states facts without evidence", () => {
    expect(unproven(`### II. Zapłata\n\nOpłaty zapłaciłam przelewami w lipcu, sierpniu i wrześniu. ${"Klub przyjął wpłaty bez zastrzeżeń i nie żądał dalszych kwot. ".repeat(6)}`)).toBe(true);
  });
});

describe("a date without a place above the court (2026-12-27)", () => {
  const answer = "Sprzeciw jest gotowy.\n\n---\n\n26 grudnia 2026 r.\n\n**Sąd Rejonowy w Lesznie**\n**I Wydział Cywilny**\n\nSygn. akt I Nc 1/26\n\n## SPRZECIW OD NAKAZU ZAPŁATY\n\nWnoszę o oddalenie powództwa w całości.\n\nJan Przykładowy\n";
  it("stays in the letter as its date, and a sentence with a date does not become one", () => {
    expect(answerLetterMarkup(answer)).toContain("@MIEJSCE_DATA: 26 grudnia 2026 r.");
    expect(answerLetterMarkup(answer.replace("26 grudnia 2026 r.\n", "26 grudnia 2026 r. upływa termin.\n"))).not.toContain("@MIEJSCE_DATA");
  });
  it("the model's report above the rule stays out of the file, the header under it stays", () => {
    const report = "Po kontroli umowa jest gotowa.\n\n| Nr | Poprawka |\n|---|---|\n| 1 | Siedziba |\n\n---\n\n";
    const contract = `${report}# UMOWA NAJMU LOKALU\n\nzawarta w Toruniu pomiędzy stronami:\n\n## § 1. Przedmiot\n\n1. Wynajmujący oddaje lokal.\n`;
    expect(answerLetterMarkup(contract)).not.toMatch(/Po kontroli|Siedziba|@NADAWCA/u);
    const headed = answerLetterMarkup(`${report}${answer.split("---\n\n")[1]!}`)!;
    expect(headed).toContain("Sąd Rejonowy w Lesznie");
    expect(headed).not.toContain("Siedziba");
  });
  it("the annexes after the signatures stay, the notes after them do not", () => {
    const contract = "# UMOWA NAJMU LOKALU\n\nzawarta w Toruniu pomiędzy stronami:\n\n## § 1. Przedmiot\n\n1. Wynajmujący oddaje lokal.\n\n| Wynajmujący | Najemca |\n|---|---|\n| ................ | ................ |\n\n---\n\n## Załącznik nr 1 – Rzut\n\nRzut lokalu.\n\n---\n\n## Załącznik nr 2 – Protokół wydania\n\nStan liczników.\n\n---\n\n# Co wymaga decyzji\n\nWysokość kaucji.\n";
    const markup = answerLetterMarkup(contract)!;
    expect(markup).toContain("Załącznik nr 2 – Protokół wydania");
    expect(markup).toContain("Stan liczników.");
    expect(markup).not.toMatch(/Co wymaga decyzji|Wysokość kaucji/u);
  });
});

describe("HTML entities in the model's text", () => {
  it("a spacer above the signature is no text of the Word file, and an entity becomes its character", () => {
    const answer = ["# SPRZECIW OD NAKAZU ZAPŁATY", "", "Wnoszę o oddalenie powództwa w całości.", "", "**Uzasadnienie**", "", "Umowa z A&amp;B, &sect; 4, kwota 1&nbsp;000 zł.", "", "&nbsp;", "", "……………………", "Jan Przykładowy"].join("\n");
    const made = answerDocumentMarkup(answer)!;
    const ast = JSON.stringify(letterMarkupAst(made.markup, { documentType: "pleading" as never, styleProfile: "lex-classic-clean-v1" as never }));
    expect(ast).not.toMatch(/&nbsp;|&amp;|&sect;/u);
    expect(ast).toContain("A&B, § 4, kwota 1\u00a0000 zł");
  });
});
