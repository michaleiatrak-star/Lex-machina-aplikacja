import { describe, expect, it } from "vitest";
import { answerDocumentMarkup, letterText } from "../src/answer-document.js";
import { amountKeysIn } from "../src/amount-references.js";
import { FinalizationGate, detectLegalReferences } from "../src/finalization-gate.js";
import { statuteItems } from "../src/statute-content-check.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { fieldUnsourcedFigures, type FigureSources } from "../src/unsourced-figures.js";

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

describe("an objection to an order for payment", () => {
  it("checks a provision with a section sign whose code comes from another line", () => {
    // 420 s of work ended with "Nie udało się przygotować odpowiedzi": the claim's "§" was escaped in a "u" pattern.
    const record = (claim: string, act: string) => ({ claim, kind: "statute", status: "VERIFIED", sourceUrl: `https://api.sejm.gov.pl/eli/acts/${act}/text.html`, evidence: `${claim}: brzmienie przepisu o terminie dwóch tygodni od doręczenia nakazu.` }) as never;
    const records = [record("art. 480^2 § 2 pkt 1", "DU/2026/468"), record("art. 6 KC", "DU/2026/795")];
    const letter = "Dwutygodniowy termin (art. 480² § 2 pkt 1 ustawy z dnia 17 listopada 1964 r. – Kodeks postępowania cywilnego, Dz. U. z 2026 r. poz. 468 z późn. zm.; dalej: k.p.c.) kończyłby się w sobotę.";
    expect(statuteItems(letter, records).map((item) => item.record.claim)).toEqual(["art. 480^2 § 2 pkt 1"]);
  });
});
