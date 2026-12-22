import { describe, expect, it } from "vitest";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { VerificationLedger, type VerificationRecord } from "../src/verification-ledger.js";

const ledgerOf = (...claims: string[]) => {
  const ledger = new VerificationLedger();
  for (const claim of claims)
    ledger.add({ claim, kind: "statute", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf", sourceTier: "R1", fetchedAt: "2026-12-22T04:34:51.279Z", evidence: "Art. 205^3. § 1. W uzasadnionych przypadkach", toolCallId: "t" } as unknown as VerificationRecord);
  return ledger;
};
const LINE = "wnoszę o wymianę pism (art. 205³ § 1 ustawy – Kodeks postępowania cywilnego, Dz. U. z 2026 r. poz. 468 z późn. zm.; dalej: KPC);";

const statutes = (text: string) => detectLegalReferences(text).filter((reference) => reference.kind === "statute").map((reference) => reference.claim);

describe("the first citation of a pleading names the code by its title (replica 2026-12-22)", () => {
  it("is that code's provision, whichever way the ledger's claim was written", () => {
    expect(statutes(LINE)).toEqual(["art. 205^3 § 1 KPC"]);
    expect(statutes(LINE.replace("ustawy –", "⚠️ [NIEWERYFIKOWANE] ustawy z dnia 17 listopada 1964 r. –"))).toEqual(["art. 205^3 § 1 KPC"]);
    for (const claim of ["art. 205^3 § 1 ustawy – Kodeks postępowania cywilnego", "art. 205^3 § 1 KPC"])
      expect(ledgerOf(claim).latest("art. 205^3 § 1 KPC")?.claim, claim).toBe(claim);
  });

  it("also next to an abbreviation of the same line and in an enumeration", () => {
    expect(statutes("dobre imię (art. 23 ustawy – Kodeks cywilny, Dz. U. z 2026 r. poz. 795; dalej: KC; art. 24 § 1 KC)")).toEqual(["art. 23 KC", "art. 24 § 1 KC"]);
    expect(statutes("art. 23 i art. 24 § 1 ustawy z dnia 23 kwietnia 1964 r. – Kodeks cywilny")).toEqual(["art. 23 KC", "art. 24 § 1 KC"]);
  });

  it("an article of another statute stays without the code", () => {
    expect(statutes("art. 5 ustawy o ochronie praw lokatorów, a nie Kodeks cywilny")).toEqual(["art. 5"]);
    expect(statutes("art. 5 ustawy z dnia 21 czerwca 2001 r. o ochronie praw lokatorów i Kodeks cywilny")).toEqual(["art. 5"]);
  });
});
