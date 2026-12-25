import { describe, expect, it } from "vitest";
import { inflectedPhrase } from "../src/verification-ledger.js";

const ART_473 = "Art. 473. § 1. Dłużnik może przez umowę przyjąć odpowiedzialność za niewykonanie lub za nienależyte wykonanie zobowiązania z powodu oznaczonych okoliczności, za które na mocy ustawy odpowiedzialności nie ponosi.";

// Live case 2026-12-25: „oznaczone okoliczności” at art. 473 § 1 KC, read in ELI in that answer, was marked as unverified.
describe("a provision's term in the sentence's own grammatical case", () => {
  it("is the provision's wording", () => {
    for (const quote of ["oznaczone okoliczności", "oznaczonymi okolicznościami", "nienależytego wykonania zobowiązania"]) expect(inflectedPhrase(quote, ART_473), quote).toBe(true);
  });

  it("other words, another order, a number, a short word or a longer quote are not", () => {
    for (const quote of [
      "nieoznaczone okoliczności",
      "okoliczności oznaczone",
      "wszelkie okoliczności",
      "odpowiedzialności ponosi",
      "Dłużnika może przez umowę przyjąć odpowiedzialność"
    ]) expect(inflectedPhrase(quote, ART_473), quote).toBe(false);
    expect(inflectedPhrase("w terminach 30 dni", "w terminie 30 dni")).toBe(false);
  });
});
