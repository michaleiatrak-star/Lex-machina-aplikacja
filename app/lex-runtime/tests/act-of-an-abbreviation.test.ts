import { describe, expect, it } from "vitest";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { pleadingStepText } from "../src/process-pleading-draft.js";

const claims = (text: string) => planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => (call.input as { claim: string; act: string }).claim);

describe("the act an article is verified in", () => {
  it("an abbreviation the text does not explain is not the code named earlier on the line", () => {
    const found = claims("Odsetek nie wliczono (art. 20 KPC i art. 126¹ § 3 KPC). Opłata wynosi 188 zł (art. 13 ust. 1 pkt 6 UKSC, art. 19 ust. 2 pkt 1 i art. 21 UKSC).");
    expect(found.filter((claim) => / KPC$/u.test(claim))).toEqual(["art. 20 KPC", "art. 126^1 § 3 KPC"]);
    // Its own abbreviation goes with the article: checked in the act the map gives it to, or not at all.
    expect(found).toContain("art. 21 UKSC");
  });
  it("an explained one is its statute, also for the enumeration it closes", () => {
    const found = claims(
      "Podstawą jest ustawa z dnia 28 lipca 2005 r. o kosztach sądowych w sprawach cywilnych (dalej: UKSC).\nOdsetek nie wliczono (art. 20 KPC). Opłata: art. 19 ust. 2 pkt 1 i art. 21 UKSC."
    );
    expect(found[0]).toBe("art. 20 KPC");
    expect(found.slice(1).join("\n")).toMatch(/art\. 19 ust\. 2 pkt 1 ustawy .*kosztach[\s\S]*art\. 21 ustawy .*kosztach/u);
  });
  it("an enumeration closed by a code keeps the code", () => {
    expect(claims("Podstawa: art. 5 i art. 6 KC.")).toEqual(["art. 5 KC", "art. 6 KC"]);
  });
});

describe("a correction with the same text before and after", () => {
  const block = (from: string, to: string) => `=== POPRAWKA ===\nBYŁO: ${from}\nMA BYĆ: ${to}\n=== KONIEC POPRAWKI ===`;
  it("makes no version", () => {
    expect(pleadingStepText(block("Wnoszę o 100 zł.", "Wnoszę o 100 zł."), "Wnoszę o 100 zł.\n").kind).toBe("UNCHANGED");
  });
  it("does not stop the others", () => {
    const step = pleadingStepText(`${block("Wnoszę o 100 zł.", "Wnoszę o 100 zł.")}\n\n${block("Termin minął.", "Termin minął 3 maja.")}`, "Wnoszę o 100 zł.\nTermin minął.\n");
    expect(step).toMatchObject({ kind: "FULL" });
    expect((step as { text: string }).text).toContain("Termin minął 3 maja.");
  });
});
