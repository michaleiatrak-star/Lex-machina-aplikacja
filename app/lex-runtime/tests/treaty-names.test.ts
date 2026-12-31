import { describe, expect, it } from "vitest";
import { detectLegalReferences, markUnverifiedReferences, FinalizationGate } from "../src/finalization-gate.js";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { definedTreatyAbbreviations, replacedTreatyText, treatyArticleKept, treatyByName, treatyWithTwoNumberings } from "../src/treaty-names.js";
import { coreLawEliCaution } from "../src/core-law-index.js";

const calls = (text: string) => planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => [call.input.claim, call.input.act]);

describe("international agreements by the names in use", () => {
  it("names the agreement, never a like-named one", () => {
    expect(treatyByName("KWPT")?.eli).toBe("DU/1990/439");
    expect(treatyByName("Konwencji wiedeńskiej o prawie traktatów")?.eli).toBe("DU/1990/439");
    expect(treatyByName("Konwencji o prawach dziecka")?.eli).toBe("DU/1991/526");
    expect(treatyByName("Konwencji wiedeńskiej o międzynarodowej sprzedaży towarów")?.eli).toBe("DU/1997/286");
    expect(treatyByName("Rzymskiego Statutu Międzynarodowego Trybunału Karnego")?.eli).toBe("DU/2003/708");
    expect(treatyByName("konwencji stambulskiej")?.eli).toBe("DU/2015/961");
    expect(treatyByName("Układu o przestrzeni kosmicznej z 1967 r.")?.eli).toBe("DU/1968/82");
    // Names several agreements share, and a statute of a company.
    for (const shared of ["Konwencji wiedeńskiej", "Konwencji haskiej", "Konwencji genewskiej", "Statutu spółki", "Statutu MTS", "umowy", "Konwencji ICSID"]) expect(treatyByName(shared)).toBeNull();
    expect(treatyWithTwoNumberings("Statutu MTS")).toBe(true);
  });

  it("sends the article to the agreement, also in a list and by the text's own abbreviation", () => {
    expect(calls("Wykładnia: art. 31 ust. 3 lit. c KWPT.")).toEqual([["art. 31 ust. 3 KWPT", "DU/1990/439"]]);
    expect(calls("Zob. art. 31 i art. 32 Konwencji wiedeńskiej o prawie traktatów.").map(([, act]) => act)).toEqual(["DU/1990/439", "DU/1990/439"]);
    const own = "Podstawą jest Statut Rzymski (dalej: SR). Zbrodnie wymienia art. 7 ust. 1 lit. k SR.";
    expect([...definedTreatyAbbreviations(own).keys()]).toEqual(["SR"]);
    expect(calls(own).map(([, act]) => act)).toEqual(["DU/2003/708"]);
  });

  it("does not lend the agreement to another act's article", () => {
    const text = "Roszczenie wynika z art. 415 KC, a wykładnia z art. 31 KWPT; por. art. 31 KC.";
    expect(calls(text)).toEqual(expect.arrayContaining([["art. 415 KC", "KC"], ["art. 31 KC", "KC"], ["art. 31 KWPT", "DU/1990/439"]]));
  });

  it("does not verify an article a protocol renumbered in the text promulgated before it", () => {
    expect(treatyArticleKept("DU/1993/284", "art. 6 ust. 1 EKPC")).toBe(true);
    expect(treatyArticleKept("DU/1993/284", "art. 35 EKPC")).toBe(false);
    expect(treatyArticleKept("DU/1990/439", "art. 60 KWPT")).toBe(true);
    expect(replacedTreatyText("DU/1993/284")).toContain("Protokół nr 11");
    expect(coreLawEliCaution({ eli: "DU/1993/284", amendmentsAfter: [], pendingConsolidated: null, pendingAmendments: [] })).toContain("art. 1–18");
  });

  it("puts the mark after the act's name, not inside the citation", () => {
    const mark = (text: string) => markUnverifiedReferences(text, new FinalizationGate().evaluate(text, new VerificationLedger()));
    expect(mark("Zgoda: art. 36 Statutu MTS wymaga kompromisu.")).toBe("Zgoda: art. 36 Statutu MTS ⚠️ [NIEWERYFIKOWANE] wymaga kompromisu.");
    expect(mark("Zob. art. 34 Konwencji wiedeńskiej o prawie traktatów.")).toBe("Zob. art. 34 Konwencji wiedeńskiej o prawie traktatów ⚠️ [NIEWERYFIKOWANE].");
    expect(mark("Czyn z art. 7 ust. 1 lit. k SR nie zależy od konfliktu.")).toBe("Czyn z art. 7 ust. 1 lit. k SR ⚠️ [NIEWERYFIKOWANE] nie zależy od konfliktu.");
  });

  it("knows a statute's abbreviation given without a bracket", () => {
    const text = "Termin: art. 82 ustawy o fundacji rodzinnej, dalej: UFR. Odpowiada solidarnie (art. 8 UFR).";
    expect(detectLegalReferences(text).map((reference) => reference.claim)).toContain("art. 8 ustawy o fundacji rodzinnej");
  });
});
