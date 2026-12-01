import { describe, expect, it } from "vitest";
import { provisionQuote } from "../src/gate-i-auto-verification.js";
import { scoreCase } from "../src/seeded-defects-benchmark.js";

describe("measurement on pleadings with seeded defects", () => {
  it("a quotation right after 'Zgodnie z art. …' is the provision's wording", () => {
    const line = "Zgodnie z art. 118 k.c. „termin przedawnienia wynosi lat dziesięć, a dla roszczeń o świadczenia okresowe”.";
    expect(provisionQuote(line, "art. 118 k.c.")).toBe("termin przedawnienia wynosi lat dziesięć, a dla roszczeń o świadczenia okresowe");
    // A quotation of a party's letter after a bare reference is still not the provision's text.
    expect(provisionQuote("Pozwany naruszył art. 245 k.k. „wszelkich kroków prawnych wobec wierzyciela”.", "art. 245 k.k.")).toBeNull();
  });

  it("counts detected and missed defects and false alarms separately", () => {
    const item = { id: "x", text: "", defects: [{ id: "D1", claim: "art. 118", type: "cytat" }, { id: "D2", claim: "art. 12", type: "nie istnieje" }] };
    const result = scoreCase(item, [
      { claim: "art. 118 KC", status: "UNVERIFIED", flagged: true },
      { claim: "art. 120 KC", status: "UNVERIFIED", flagged: true },
      { claim: "art. 12 KC", status: "VERIFIED", flagged: false },
      { claim: "art. 471 KC", status: "VERIFIED", flagged: false }
    ]);
    expect(result).toMatchObject({ detected: ["D1"], missed: ["D2"], falseAlarms: ["art. 120 KC"] });
  });
});
