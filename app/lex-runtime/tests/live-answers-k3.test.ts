import { describe, expect, it } from "vitest";
import { amountKeysIn } from "../src/amount-references.js";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { citedClaim } from "../src/gate-i-invariants.js";

const finding = (lineText: string) => ({ reference: detectLegalReferences(lineText).find((item) => item.kind === "statute")!, status: "UNVERIFIED_MARKED" as const });

describe("live answers of 2026-12-29, third run (unpaid wages)", () => {
  it("several monthly sums of the case are its own arithmetic", () => {
    const keys = amountKeysIn("Zarabia 6 000 zł brutto miesięcznie. Nie dostał pensji za wrzesień i październik.");
    expect(keys).toEqual(expect.arrayContaining(["6000Z", "12000Z", "18000Z"]));
    expect(keys).not.toContain("15000Z");
    // A sum that is not monthly has no multiples.
    expect(amountKeysIn("Pożyczka 6 000 zł, zwrot w marcu.")).not.toContain("12000Z");
  });

  it("a repealed neighbour named only as repealed is no failed check of the provisions", () => {
    expect(citedClaim(finding("- S1: poprzedzający art. 263 KP ⚠️ [NIEWERYFIKOWANE], według tekstu jednolitego uchylony."))).toBe(false);
    expect(citedClaim(finding("- REM-0: jedyne ⚠️ to art. 263 KP, bez wpływu na wynik. ⚠️ [NIEWERYFIKOWANE]"))).toBe(false);
    expect(citedClaim(finding("Roszczenie wynika z art. 263 KP ⚠️ [NIEWERYFIKOWANE]."))).toBe(true);
  });
});
