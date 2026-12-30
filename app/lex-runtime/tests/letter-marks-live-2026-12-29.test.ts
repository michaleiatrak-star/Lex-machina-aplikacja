import { describe, expect, it } from "vitest";
import { answerDocumentMarkup, answerLetterLines } from "../src/answer-document.js";
import { interestKeysOnLine } from "../src/amount-references.js";
import { citedDocuments } from "../src/case-content-grounding.js";
import { actNameOnly } from "../src/core-law-verification.js";
import { splitTrailingDisclaimer } from "../src/legal-disclaimer.js";
import { claimOfAct, provisionCalls } from "../src/verification-tool-runtime.js";
import { FinalizationGate, ambiguousBareArticles, completeBareArticleActs, markUnverifiedReferences } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const ACT = "ustawy o ochronie praw lokatorów";
const ledgerOf = (...claims: string[]) => {
  const ledger = new VerificationLedger();
  for (const claim of claims) {
    const article = /art\. (\d+\p{L}?)/u.exec(claim)![1];
    ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: `https://api.sejm.gov.pl/eli/acts/DU/2023/725/text.html#arti_${article}`, fetchedAt: "2026-12-29T10:00:00.000Z", sourceTier: "R1", verificationMethod: "mcp_call", evidence: "Art. 6. 4. Kaucja podlega zwrotowi w ciągu miesiąca." });
  }
  return ledger;
};
const marked = (text: string, ledger: VerificationLedger) => markUnverifiedReferences(text, new FinalizationGate().evaluate(text, ledger));

// Live run of the seven simple skills on a tenant's deposit, 2026-12-29.
describe("the deposit case", () => {
  it("one provision kept under two names of its act stays verified", () => {
    const text = `Zgodnie z art. 6 ust. 4 ${ACT} kaucja podlega zwrotowi w ciągu miesiąca.\n\n| Potrącenie z art. 6 ust. 4 | uzasadnienie |`;
    expect(marked(text, ledgerOf(`art. 6 ust. 4 ${ACT}`, `art. 6 ust. 4 ${ACT} kaucja podlega zwrotowi`))).not.toContain("NIEWERYFIKOWANE");
    // Another act's article of the same number is another provision.
    expect(marked("Zgodnie z art. 6 ust. 4 ustawy o własności lokali.", ledgerOf(`art. 6 ust. 4 ${ACT}`))).toContain("NIEWERYFIKOWANE");
  });

  it("the act's name ends where the sentence goes on", () => {
    const index = { summaries: () => [{ eli: "DU/2023/725", title: "Ustawa z dnia 21 czerwca 2001 r. o ochronie praw lokatorów, mieszkaniowym zasobie gminy i o zmianie Kodeksu cywilnego", articleCount: 60, labels: [] }] } as never;
    expect(actNameOnly(index, `${ACT} kaucja podlega zwrotowi`)).toBe(ACT);
    expect(actNameOnly(index, `${ACT} i wynajmująca`)).toBe(ACT);
    expect(actNameOnly(index, ACT)).toBe(ACT);
    expect(actNameOnly(index, `${ACT}, mieszkaniowym zasobie gminy`)).toBe(`${ACT}, mieszkaniowym zasobie gminy`);
    expect(actNameOnly(index, "ustawy o czymś zupełnie innym niż lokatorzy")).toBe("ustawy o czymś zupełnie innym niż lokatorzy");
  });

  it("an act written by its map label does not get its name twice", () => {
    const text = "Umowa może to uregulować inaczej: art. 6f OchrLok.";
    expect(completeBareArticleActs(text, ledgerOf(`art. 6f ${ACT}`)).text).toBe(text);
  });

  it("the term a demand sets is no claim about the law", () => {
    const ledger = ledgerOf(`art. 6 ust. 4 ${ACT}`);
    const plan = `Podstawa: art. 6 ust. 4 ${ACT}.\n\n1. **Do 15.01.2027:** wezwanie do zapłaty z terminem 7 dni.`;
    expect(marked(plan, ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked(`Podstawa: art. 6 ust. 4 ${ACT}.\n\n- **Termin w wezwaniu:** 7 dni to moja propozycja, nie termin ustawowy.`, ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked(plan.replace("wezwanie do zapłaty z terminem 7 dni", "ustawowy termin na odpowiedź to 7 dni"), ledger)).toContain("NIEWERYFIKOWANE");
  });

  it("a fetched judgment reaches the judge with its reasoning, not the portal's address", () => {
    const page = (signature: string, cited: string[], text: string) => JSON.stringify({ status: "OK", leads: { signatures: [signature, ...cited].map((item) => ({ signature: item })) }, retrieval: { finalUrl: "https://www.saos.org.pl/judgments/1", text } });
    const sources = [
      page("III Ca 1140/20", ["I CSK 1/20"], "Sąd Okręgowy zważył, że roczny termin biegnie od zwrotu lokalu."),
      JSON.stringify({ status: "FOUND", result: { docId: "1", sygnatura: "III Ca 1140/20", url: "https://orzeczenia.ms.gov.pl/content/1" } }),
      JSON.stringify({ status: "CHECKED", signature: "III Ca 1140/20", referenceDate: "2026-12-29", items: [{ provision: "art. 677 k.c." }] })
    ];
    const text = citedDocuments("Termin roczny: III Ca 1140/20.", sources)[0]!.text;
    expect(text).toContain("roczny termin biegnie od zwrotu lokalu");
    expect(text).not.toContain("orzeczenia.ms.gov.pl");
    // A page that only links to the judgment says nothing about it; its record then stands.
    const linked = [page("II Ca 1/20", ["III Ca 1140/20"], "Inna sprawa."), sources[1]!];
    expect(citedDocuments("Termin roczny: III Ca 1140/20.", linked)[0]?.text ?? "").not.toContain("Inna sprawa");
  });

  it("a provision read by its number is kept under its act", () => {
    expect(claimOfAct("art. 6 ust. 1", "ustawa o ochronie praw lokatorów")).toBe(`art. 6 ust. 1 ${ACT}`);
    expect(claimOfAct("art. 6 ust. 1", ACT)).toBe(`art. 6 ust. 1 ${ACT}`);
    expect(claimOfAct("art. 187", "KPC")).toBe("art. 187 KPC");
    expect(claimOfAct("art. 187 KPC", "KPC")).toBe("art. 187 KPC");
    expect(claimOfAct("art. 6 ustawy o ochronie praw lokatorów", ACT)).toBe(`art. 6 ${ACT}`);
    expect(claimOfAct("art. 6", "DU/2023/725")).toBe("art. 6");
    const calls = provisionCalls({ id: "a", name: "verify_legal_reference", input: { kind: "statute", act: ACT, claims: ["art. 6 ust. 1", "art. 6c"] } })!;
    expect(calls.map((call) => call.input.claim)).toEqual([`art. 6 ust. 1 ${ACT}`, `art. 6c ${ACT}`]);
    expect(marked("Zob. art. 6 ust. 1 ustawy o radcach prawnych.", ledgerOf(`art. 6 ust. 1 ${ACT}`))).toContain("NIEWERYFIKOWANE");
  });

  it("a subsection is not asked about as an article of a code", () => {
    const ledger = ledgerOf(`art. 6 ust. 4 ${ACT}`, "art. 6 KC");
    expect(ambiguousBareArticles("Przy najmie zwykłym obowiązuje art. 6 ust. 4.", ledger)).toEqual([]);
    expect(ambiguousBareArticles("Decyduje art. 6.", ledger)).toHaveLength(1);
  });

  it("the closing note in the model's own words is the disclaimer", () => {
    const note = "*Materiał ma charakter pomocniczy. Nie zastępuje porady adwokata ani radcy prawnego w rozumieniu art. 4 ust. 1 Prawa o adwokaturze.*";
    expect(splitTrailingDisclaimer(`Wezwanie do zapłaty.\n\n---\n${note}`)).toEqual({ body: "Wezwanie do zapłaty.", disclaimer: note });
    expect(splitTrailingDisclaimer("Analiza.\n\n---\nDokument pochodzi z akt sprawy.").disclaimer).toBeNull();
  });

  it("one day's interest is arithmetic on the rate and the sum", () => {
    expect(interestKeysOnLine("Od 4 500 zł daje to dalej ok. 1,14 zł dziennie.", ["4500Z", "9,25P"])).toContain("1,14Z");
    expect(interestKeysOnLine("Odsetki wynoszą 1,14 zł.", ["4500Z", "9,25P"])).not.toContain("1,14Z");
  });

  it("a pleading titled with one word is a letter, without the notes under it", () => {
    const answer = ["Uzupełniłem pozew.", "", "---", "", "Lublin, dnia 5 listopada 2026 r.", "", "**Sąd Rejonowy w Lublinie**", "", "**Powódka:** Ewa Przykładowa", "ul. Klonowa 3, 20-001 Lublin", "", "# POZEW", "**o zapłatę**", "", "1. Wnoszę o zasądzenie kwoty 4 500 zł.", "", "(podpis)", "Ewa Przykładowa", "", "**Załączniki:**", "1. umowa najmu;", "", "---", "", "**Co zmieniono:** tylko datę w punkcie 1."].join("\n");
    const range = answerLetterLines(answer)!;
    const letter = answer.split("\n").slice(range.from, range.to).join("\n");
    expect(letter).toContain("umowa najmu");
    expect(letter).not.toContain("Co zmieniono");
    expect(letter).not.toContain("Uzupełniłem");
    expect(answerDocumentMarkup(answer)!.markup).toContain("@TYTUL: POZEW");
    expect(answerLetterLines("Czym jest POZEW?\n\nPOZEW\n\nto pismo wszczynające proces.")).toBeNull();
  });
});
