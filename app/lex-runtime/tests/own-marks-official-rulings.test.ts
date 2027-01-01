import { describe, expect, it } from "vitest";
import { FinalizationGate, officialAnchorsOfOwnMarks, officiallyReadRulings } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const read = (source: string, extra = {}) => JSON.stringify({ status: "OK", signature: "I AGa 111/18", source, text: "Zob. też wyrok II ACa 222/15.", ...extra });

describe("the answer's own mark at a ruling read in the court's database", () => {
  it("becomes the official anchor, also behind a link", () => {
    const keys = officiallyReadRulings([read("SP")]);
    expect(officialAnchorsOfOwnMarks("**sygn. I AGa 111/18** ([tekst](https://orzeczenia.ms.gov.pl/a)) ⚠️ [NIEWERYFIKOWANE]", keys)).toBe("**sygn. I AGa 111/18** ([tekst](https://orzeczenia.ms.gov.pl/a)) 🟨 [KOTWICA-URZĘDOWA]");
    expect(officialAnchorsOfOwnMarks("sygn. I AGa 111/18 ⚠️ [NIEWERYFIKOWANE]: teza", keys)).toContain("111/18 🟨 [KOTWICA-URZĘDOWA]: teza");
  });
  it("stays for a signature the ruling only cites, for SAOS, an open copy, and at anything else in the line", () => {
    const keys = officiallyReadRulings([read("SP")]);
    const cited = "wyrok II ACa 222/15 ⚠️ [NIEWERYFIKOWANE]";
    expect(officialAnchorsOfOwnMarks(cited, keys)).toBe(cited);
    const figure = "I AGa 111/18 obniżył karę do 38 000 zł ⚠️ [NIEWERYFIKOWANE]";
    expect(officialAnchorsOfOwnMarks(figure, keys)).toBe(figure);
    expect(officiallyReadRulings([read("SAOS")]).size).toBe(0);
    expect(officiallyReadRulings([read("SP", { origin: "COPY" })]).size).toBe(0);
  });
});

describe("a term that introduces the provisions listed below it", () => {
  const ledger = new VerificationLedger();
  const provision = (claim: string, evidence: string) => ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2023/1790", sourceTier: "R1", fetchedAt: "2026-12-31T10:00:00.000Z", toolCallId: claim, verificationMethod: "web_fetch", sourceFormat: "HTML", temporalMode: "CURRENT", evidence } as never);
  provision("art. 115 KC", "Jeżeli koniec terminu przypada na dzień uznany ustawowo za wolny od pracy lub na sobotę, termin upływa następnego dnia.");
  provision("art. 568 KC", "Termin zapłaty nie może przekraczać 60 dni.");
  const open = (term: string) => new FinalizationGate()
    .evaluate(`Podstawa: art. 115 KC.\n\nTermin ${term} jest potwierdzony. Wynika z przepisu:\n\n- art. 568 KC`, ledger)
    .findings.filter((finding) => finding.reference.kind === "amount" && finding.status !== "VERIFIED");
  it("is checked against them", () => {
    expect(open("60 dni")).toEqual([]);
    expect(open("90 dni")).toHaveLength(1);
  });
});

describe("the answer's own forecast in percent", () => {
  const open = (line: string) => new FinalizationGate().evaluate(line, new VerificationLedger()).findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.reference.claim);
  it("is no rate of the law; a rate beside a provision or without a chance still is", () => {
    expect(open("Szansę, że kara odpadnie w całości, oceniam na około 70%, a szansę na pełną kwotę na około 45%.")).toEqual([]);
    expect(open("Szansa wygranej jest duża. Stawka odsetek wynosi 11,25% w skali roku.")).toHaveLength(1);
    expect(open("Szansa na odsetki ustawowe w wysokości 11,25% jest duża.")).toHaveLength(1);
  });
});

describe("a term of the proposed contract in its table of changes", () => {
  const contract = "# UMOWA WDROŻENIOWA\n\nzawarta w Toruniu pomiędzy:\nA, zwanym dalej Zamawiającym, a B, zwanym dalej Wykonawcą.\n\n§ 1. Przedmiot\n1. Wdrożenie.\n\n§ 3. Zapłata\n1. Faktury są płatne w terminie 30 dni od dnia ich otrzymania.\n\n## Zmiany i powody\n\n";
  const open = (cell: string) => new FinalizationGate()
    .evaluate(`${contract}| Miejsce | Co zmieniono | Dlaczego |\n|---|---|---|\n| § 3 ust. 5 | ${cell} | Kara tylko za dług niepieniężny: art. 483 § 1 KC |`, new VerificationLedger())
    .findings.filter((finding) => finding.reference.kind === "amount").map((finding) => finding.reference.claim);
  it("is the parties' own; another term, or one ascribed to the law, is checked", () => {
    expect(open("30 dni od otrzymania faktury; odsetki ustawowe zamiast kary")).toEqual([]);
    expect(open("termin 45 dni od otrzymania faktury")).toHaveLength(1);
    expect(open("termin ustawowy 30 dni od otrzymania faktury")).toHaveLength(1);
    expect(open("Ustawowy termin zapłaty skrócony do 30 dni")).toEqual([]);
    expect(open("termin zapłaty 30 dni mieści się w ustawowym terminie 60 dni")).toEqual([expect.stringContaining("60")]);
  });
});
