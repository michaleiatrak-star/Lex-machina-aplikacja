import { describe, expect, it } from "vitest";
import { addMissingVerificationMarkers, completeBareArticleActs, FinalizationGate } from "../src/finalization-gate.js";
import { applyAutomaticVerificationMarkers } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { actNameOfTitle, claimOfAct } from "../src/verification-tool-runtime.js";

const NAME = "ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";

function marked(text: string): { verified: boolean; statuses: string[] } {
  const ledger = new VerificationLedger();
  ledger.add({
    claim: claimOfAct("art. 4", actNameOfTitle("Ustawa z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych")!),
    kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2023/1790/text.html", sourceTier: "R1",
    fetchedAt: "2026-11-05T10:00:00.000Z", toolCallId: "a", verificationMethod: "web_fetch", sourceFormat: "HTML", temporalMode: "CURRENT",
    evidence: "Art. 4. Użyte w ustawie określenia oznaczają: 1) transakcja handlowa"
  } as never);
  const gate = new FinalizationGate();
  let current = applyAutomaticVerificationMarkers(completeBareArticleActs(text, ledger).text, ledger).text;
  current = addMissingVerificationMarkers(current, gate.evaluate(current, ledger));
  return { verified: current.includes("✅"), statuses: gate.evaluate(current, ledger).findings.map((finding) => finding.status) };
}

describe("an act asked for by its journal address", () => {
  it("is recorded under its title", () => {
    expect(actNameOfTitle("Obwieszczenie Marszałka Sejmu Rzeczypospolitej Polskiej z dnia 9 lutego 2023 r. w sprawie ogłoszenia jednolitego tekstu ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych")).toBe(NAME);
    expect(actNameOfTitle("Ustawa z dnia 7 lipca 1994 r. - Prawo budowlane")).toBeNull();
    expect(actNameOfTitle("Ustawa z dnia 23 kwietnia 1964 r. - Kodeks cywilny.")).toBeNull();
  });
  it.each([`Podstawa: art. 4 ${NAME}.`, `W ${NAME} są definicje. Zob. art. 4 tej ustawy.`, "Podstawa: art. 4 pkt 1.", "Podstawa: art. 4 (Dz.U. 2023 poz. 1790)."])("confirms its own article: %s", (text) => {
    const result = marked(text);
    expect(result.verified).toBe(true);
    expect(new Set(result.statuses)).toEqual(new Set(["VERIFIED"]));
  });
  it.each([
    "W RODO zmienia ono tylko art. 4, 30 i 42.",
    "Podstawa: art. 4 ustawy o radcach prawnych.",
    `W ${NAME} są definicje. Ustawa o radcach prawnych też je ma: art. 4 tej ustawy.`
  ])("does not confirm another act's article: %s", (text) => {
    expect(marked(text).verified).toBe(false);
  });
});
