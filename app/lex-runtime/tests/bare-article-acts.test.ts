import { describe, expect, it } from "vitest";
import { completeBareArticleActs, detectLegalReferences, FinalizationGate, expectedVerificationMarker } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

// W3 i test 500: model powołuje "art. 36a" bez aktu (43% odpowiedzi); bramki zgadywały akt i
// zgłaszały konflikty statusów. Akt z rejestru tury dopisuje aplikacja, bez rundy modelu.
const base = { kind: "statute" as const, status: "VERIFIED" as const, sourceTier: "R1" as const, fetchedAt: "2026-10-29T00:00:00Z" };

function ledger(...records: Array<{ claim: string; evidence?: string }>): VerificationLedger {
  const result = new VerificationLedger();
  records.forEach((record, index) => result.add({ ...base, ...record, toolCallId: `v${index}`, sourceUrl: `https://api.sejm.gov.pl/eli/acts/DU/2026/${100 + index}/text.pdf` }));
  return result;
}

describe("act of a bare article from the turn's verified records", () => {
  it("never writes one act's name after an article of an EU act or an agreement the line speaks of", () => {
    const records = ledger(
      { claim: "art. 1 rozporządzenia (UE) 2015/1589" }, { claim: "art. 3 rozporządzenia (UE) nr 511/2014" }, { claim: "art. 26 z dnia 14 czerwca 2024 r. o ochronie sygnalistów" }
    );
    for (const text of [
      "Konwencję zatwierdzono decyzją 2005/370/WE, art. 1.",
      "Organizm jest LMO (art. 3 lit. g Protokołu kartageńskiego).",
      "AI Act nie jest bezpieczną podstawą. Obowiązki pracodawcy z art. 26 stosuje się później.",
      "### Data Act\n\nObowiązek wynika z art. 26."
    ]) expect(completeBareArticleActs(text, records).text).toBe(text);
    expect(completeBareArticleActs("Rejestr zgłoszeń opisuje art. 26.", records).text).toBe("Rejestr zgłoszeń opisuje art. 26 ustawy z dnia 14 czerwca 2024 r. o ochronie sygnalistów.");
  });

  it("writes the one verified act after a bare article, before its marker, and the gate reads it", () => {
    const records = ledger({ claim: "art. 36a ustawy o kosztach sądowych w sprawach cywilnych" });
    const marker = expectedVerificationMarker(records.latest("art. 36a ustawy o kosztach sądowych w sprawach cywilnych")!)!;
    const text = `Opłata stała wynosi 100 zł (art. 36a ${marker}).`;
    const { text: out, completed } = completeBareArticleActs(text, records);
    expect(out).toBe(`Opłata stała wynosi 100 zł (art. 36a ustawy o kosztach sądowych w sprawach cywilnych ${marker}).`);
    expect(completed).toHaveLength(1);
  });

  it("leaves a code's article with 'ust.' (another act's unit) and an article written with another act elsewhere", () => {
    const records = ledger({ claim: "art. 35 KPA", evidence: "Art. 35. § 1. Organy administracji publicznej obowiązane są załatwiać sprawy bez zbędnej zwłoki. § 3. Załatwienie sprawy …" });
    expect(completeBareArticleActs("Organ wzywa do usunięcia braków (art. 35 ust. 3).", records).completed).toEqual([]);
    const both = ["Termin: art. 35 KPA.", "Wezwanie: art. 35 ust. 3 Prawa budowlanego.", "Dlatego art. 35 rozstrzyga."].join("\n");
    expect(completeBareArticleActs(both, records).completed).toEqual([]);
  });

  it("leaves an article verified in two acts, and one already named in words", () => {
    const records = ledger({ claim: "art. 11 KC" }, { claim: "art. 11 Prawa upadłościowego" });
    expect(completeBareArticleActs("Zob. art. 11.", records).completed).toEqual([]);
    const one = ledger({ claim: "art. 70c Ordynacji podatkowej" });
    expect(completeBareArticleActs("Zawiadomienie z art. 70c Ordynacji podatkowej doręcza się podatnikowi.", one).completed).toEqual([]);
  });

  // Live letters 2026-12-27: "KPC" written into a quoted provision, into an enumeration whose act follows it, and next
  // to the letter's own "k.p.c.".
  it("leaves a quotation and an enumeration with its act named after the last article, and keeps the letter's abbreviation", () => {
    const records = ledger({ claim: "art. 833 § 6 KPC" }, { claim: "art. 168 § 1 KPC" }, { claim: "art. 169 KPC" });
    const quote = "Przepis mówi: „nie podlegają zajęciu świadczenia, o których mowa w art. 833 § 6”.";
    expect(completeBareArticleActs(quote, records).text).toBe(quote);
    const list = "Na podstawie art. 168 § 1 i art. 169 ustawy z dnia 17 listopada 1964 r. – Kodeks postępowania cywilnego (Dz. U. z 2026 r. poz. 468; dalej: k.p.c.) wnoszę o przywrócenie terminu.";
    expect(completeBareArticleActs(list, records).text).toBe(list);
    expect(completeBareArticleActs("Zob. Kodeks (dalej: k.p.c.).\n\nArt. 7 KPA stosuje się tu odpowiednio, a przesłanki z art. 169 są spełnione.", records).text).toContain("przesłanki z art. 169 k.p.c. są spełnione.");
    expect(completeBareArticleActs("Przesłanki z art. 169 są spełnione.", records).text).toBe("Przesłanki z art. 169 KPC są spełnione.");
  });

  it("makes a bare article the gate could not place a verified one", () => {
    const records = ledger({ claim: "art. 49g Prawa budowlanego" }, { claim: "art. 7 KPA" });
    const m49 = expectedVerificationMarker(records.latest("art. 49g Prawa budowlanego")!)!;
    const m7 = expectedVerificationMarker(records.latest("art. 7 KPA")!)!;
    const text = `Organ stosuje art. 7 KPA ${m7}, a opłatę legalizacyjną ustala art. 49g ${m49}.`;
    const completed = completeBareArticleActs(text, records);
    expect(completed.text).toContain("art. 49g Prawa budowlanego");
    expect(new FinalizationGate().evaluate(completed.text, records).result).toBe("PASS");
  });
});

describe("Dz.U. of the text read in ELI and the act-name round", () => {
  it("writes the Dz.U. address of the verified text once per act, never over the model's own", async () => {
    const { addVerifiedJournalAddresses } = await import("../src/finalization-gate.js");
    const records = new VerificationLedger();
    records.add({ ...base, claim: "art. 415 KC", toolCallId: "a", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", currentEli: "DU/2026/795" });
    const text = ["Odpowiedzialność: art. 415 KC.", "Szkoda: art. 415 KC raz jeszcze."].join("\n");
    const out = addVerifiedJournalAddresses(text, records);
    expect(out.text).toBe(["Odpowiedzialność: art. 415 KC (Dz.U. 2026 poz. 795).", "Szkoda: art. 415 KC raz jeszcze."].join("\n"));
    expect(new FinalizationGate().evaluate(out.text, records).findings.find((finding) => finding.reference.kind === "journal")?.status).toBe("VERIFIED");
    expect(addVerifiedJournalAddresses("Zob. art. 415 KC (t.j. Dz.U. 2025 poz. 1071).", records).added).toEqual([]);
    // The wording a correction replaces is a quote of the stored letter and stays as quoted.
    const correction = "=== POPRAWKA ===\nBYŁO: Winę wykazuje powód (art. 415 KC).\nMA BYĆ: Winę i szkodę wykazuje powód (art. 415 KC).\n=== KONIEC POPRAWKI ===";
    expect(addVerifiedJournalAddresses(correction, records).text).toBe(correction.replace("szkodę wykazuje powód (art. 415 KC", "szkodę wykazuje powód (art. 415 KC (Dz.U. 2026 poz. 795)"));
  });

  it("replaces the address of another verified act written after a code (KW with the KK t.j., report 2026-11-11)", async () => {
    const { addVerifiedJournalAddresses } = await import("../src/finalization-gate.js");
    const records = new VerificationLedger();
    records.add({ ...base, claim: "art. 280 § 1 KK", toolCallId: "a", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/1342/text.pdf", currentEli: "DU/2026/1342" });
    records.add({ ...base, claim: "art. 119 § 1 KW", toolCallId: "b", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/1372/text.pdf", currentEli: "DU/2026/1372" });
    const out = addVerifiedJournalAddresses("CN-GATE: art. 280 § 1 KK (Dz.U. 2026 poz. 1342) albo art. 119 § 1 KW (Dz.U. 2026 poz. 1342).", records);
    expect(out.text).toBe("CN-GATE: art. 280 § 1 KK (Dz.U. 2026 poz. 1342) albo art. 119 § 1 KW (Dz.U. 2026 poz. 1372).");
    // Written as a link to the text read (the reported answer).
    expect(addVerifiedJournalAddresses("[art. 119 § 1 KW](https://api.sejm.gov.pl/eli/acts/DU/2026/1372/text.pdf#page=26) (Dz.U. 2026 poz. 1342).", records).text).toContain("KW](https://api.sejm.gov.pl/eli/acts/DU/2026/1372/text.pdf#page=26) (Dz.U. 2026 poz. 1372)");
    // An address of no verified act (an older t.j.) stays for G8.
    expect(addVerifiedJournalAddresses("Zob. art. 119 § 1 KW (Dz.U. 2025 poz. 734) i art. 280 KK (Dz.U. 2026 poz. 1342).", records).text).toContain("KW (Dz.U. 2025 poz. 734)");
  });

  it("lists a bare article verified in two acts for the act-name round, not one verified in one", async () => {
    const { ambiguousBareArticles } = await import("../src/finalization-gate.js");
    expect(ambiguousBareArticles("Zob. art. 11.", ledger({ claim: "art. 11 KC" }, { claim: "art. 11 Prawa upadłościowego" })).map((item) => item.acts)).toEqual([["KC", "Prawa upadłościowego"]]);
    expect(ambiguousBareArticles("Zob. art. 11.", ledger({ claim: "art. 11 KC" }))).toEqual([]);
    // The answer's own abbreviation of an act names it; the application's note on a name to check is no citation.
    expect(ambiguousBareArticles("Okres ochronny: art. 16 OchrLok.", ledger({ claim: "art. 16 KPC" }, { claim: "art. 16 ustawy o ochronie praw lokatorów" }))).toEqual([]);
    expect(detectLegalReferences("[NAZWA AKTU DO SPRAWDZENIA: art. 16 — KC albo KPC]")).toEqual([]);
  });

  it("the act named in words elsewhere is the verified act, not another one (live C12-018)", () => {
    const records = ledger({
      claim: "art. 6 ust. 4 ustawy o ochronie praw lokatorów",
      evidence: "Art. 6. 1. Zawarcie umowy najmu może być uzależnione od wpłacenia kaucji. 4. Kaucja podlega zwrotowi w ciągu miesiąca."
    });
    const text = [
      "Co mówi prawo: art. 6 ust. 1, 3 i 4 ustawy o ochronie praw lokatorów.",
      "Wynajmujący ma miesiąc na zwrot (art. 6 ust. 4, oznaczenie jak wyżej)."
    ].join("\n");
    const { text: out, completed } = completeBareArticleActs(text, records);
    expect(completed).toHaveLength(1);
    expect(out).toContain("(art. 6 ust. 4 ustawy o ochronie praw lokatorów, oznaczenie jak wyżej)");
  });
});

