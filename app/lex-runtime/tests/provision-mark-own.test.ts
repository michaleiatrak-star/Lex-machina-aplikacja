import { describe, expect, it } from "vitest";
import { applyAutomaticVerificationMarkers, planAutomaticLegalVerification, releaseModelUnverifiedMarkers } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const MARK = "⚠️ [NIEWERYFIKOWANE]";
const claims = (text: string, ledger = new VerificationLedger()) => planAutomaticLegalVerification(releaseModelUnverifiedMarkers(text).text, ledger).calls.flatMap((call) => (call.input.claims as string[] | undefined) ?? [String(call.input.claim)]);

describe("a warning mark belongs to what it stands at (live pleading 2026-12-27)", () => {
  it("checks the provisions of a paragraph whose judgment or figure is marked", () => {
    const paragraph = `Kara zastępuje odszkodowanie: art. 483 § 1 KC. Dłużnik nie odpowiada: art. 471 KC. Tak wyrok z dnia 29 czerwca 2022 r., sygn. I AGa 205/21 ${MARK}: odliczył 121 z 365 dni ${MARK}.`;
    expect(claims(paragraph)).toEqual(expect.arrayContaining(["art. 483 § 1 KC", "art. 471 KC"]));
  });

  it("releases a provision's own mark beside a judgment, and leaves the judgment's", () => {
    const paragraph = `Tak postanowienie SN, sygn. II CZ 13/10 ${MARK}. Opłata: art. 13 ust. 2 ${MARK} ustawy z dnia 28 lipca 2005 r. o kosztach sądowych w sprawach cywilnych (Dz. U. z 2025 r. poz. 1228).`;
    const released = releaseModelUnverifiedMarkers(paragraph).text;
    expect(released).toContain(`II CZ 13/10 ${MARK}`);
    expect(released).toContain("art. 13 ust. 2 ustawy");
    expect(claims(paragraph).some((claim) => claim.startsWith("art. 13 ust. 2"))).toBe(true);
  });

  it("gives the verified provision its mark there, and a provision nobody verified none", () => {
    const ledger = new VerificationLedger();
    ledger.add({ claim: "art. 471 KC", kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf", sourceTier: "R1", fetchedAt: "2026-12-27T10:00:00.000Z", verificationMethod: "file_read", temporalMode: "CURRENT" });
    const paragraph = `Dłużnik nie odpowiada: art. 471 KC. Wyrok, sygn. I AGa 205/21 ${MARK}.`;
    const marked = applyAutomaticVerificationMarkers(paragraph, ledger).text;
    expect(marked).toContain("✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf");
    expect(marked).toContain(`I AGa 205/21 ${MARK}`);
    expect(applyAutomaticVerificationMarkers(paragraph, new VerificationLedger()).text).toBe(paragraph);
    expect(applyAutomaticVerificationMarkers(`Zob. art. 471 KC ${MARK}.`, ledger).inserted).toBe(0);
  });
});
