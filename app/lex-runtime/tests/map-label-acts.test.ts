import { describe, expect, it } from "vitest";
import { FinalizationGate, completeBareArticleActs, markUnverifiedReferences } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const TITLE = "ustawy o ochronie praw lokatorów";
const ledgerOf = (...records: Array<[claim: string, evidence: string, address?: string]>) => {
  const ledger = new VerificationLedger();
  records.forEach(([claim, evidence, address = "DU/2023/725"], index) =>
    ledger.add({ claim, evidence, kind: "statute", status: "VERIFIED", sourceTier: "R1", verificationMethod: "mcp_call", toolCallId: `v${index}`, fetchedAt: "2026-12-30T10:00:00.000Z", sourceUrl: `https://api.sejm.gov.pl/eli/acts/${address}/text.html#arti_${index}` })
  );
  return ledger;
};
const marked = (text: string, ledger: VerificationLedger) => markUnverifiedReferences(text, new FinalizationGate().evaluate(text, ledger));
const ART36 = "Art. 36. 1. Kaucja wpłacona przez najemcę podlega zwrotowi w terminie miesiąca. 2. Zwrot kaucji pobranej wcześniej.";

// Live tenancy case 2026-12-30: provisions verified in the answer got ⚠️ two paragraphs further on.
describe("an act written by its map label", () => {
  it("the article of a verified unit is that provision, whatever the sentence says next", () => {
    const ledger = ledgerOf(["art. 36 ust. 1 OchrLok", ART36]);
    expect(marked("- art. 36 OchrLok dotyczy dawnych kaucji.", ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked("Skutki obciążają najemcę także na gruncie art. 36 OchrLok. Ten sam sąd odnotował ten pogląd.", ledger)).not.toContain("NIEWERYFIKOWANE");
    expect(marked("Zob. art. 36 ust. 2 OchrLok w tej sprawie.", ledger)).not.toContain("NIEWERYFIKOWANE");
  });

  it("the label names the act read under its title", () => {
    const ledger = ledgerOf([`art. 36 ust. 1 ${TITLE}`, ART36], ["art. 6 OchrLok", "Art. 6. 1. Zawarcie umowy."]);
    expect(marked("- art. 36 OchrLok dotyczy dawnych kaucji.", ledger)).not.toContain("NIEWERYFIKOWANE");
  });

  it("another act, a unit the text does not have and an article nobody read stay unverified, the mark after the label", () => {
    const ledger = ledgerOf(["art. 36 ust. 1 OchrLok", ART36], ["art. 5 PrBud", "Art. 5. 1. Obiekt budowlany.", "DU/2026/524"]);
    expect(marked("- art. 36 PrBud dotyczy kierownika.", ledger)).toContain("art. 36 PrBud ⚠️ [NIEWERYFIKOWANE] dotyczy");
    expect(marked("- art. 36 ust. 9 OchrLok dotyczy kaucji.", ledger)).toContain("art. 36 ust. 9 OchrLok ⚠️ [NIEWERYFIKOWANE]");
    expect(marked("- art. 37 OchrLok dotyczy kaucji.", ledger)).toContain("art. 37 OchrLok ⚠️ [NIEWERYFIKOWANE]");
  });

  it("the act is written once, after the letter", () => {
    const ledger = ledgerOf(["art. 6b ust. 2 pkt 9 OchrLok", "Art. 6b. 2. Najemcę obciąża naprawa: 9) innych elementów przez: a) malowanie."]);
    const written = "Malowanie obciąża najemcę: art. 6b ust. 2 pkt 9 lit. a OchrLok.";
    expect(completeBareArticleActs(written, ledger).text).toBe(written);
    expect(completeBareArticleActs("Malowanie: art. 6b ust. 2 pkt 9 lit. a.", ledger).text).toBe("Malowanie: art. 6b ust. 2 pkt 9 lit. a OchrLok.");
  });
});
