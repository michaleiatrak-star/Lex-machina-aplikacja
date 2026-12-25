import { describe, expect, it } from "vitest";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { printedSuperscripts } from "../src/legal-act-abbreviations.js";

describe("an article's index in square brackets", () => {
  const claims = (text: string) => detectLegalReferences(text).map((item) => item.claim);

  it("is part of the article's number: no mark of art. 458 for art. 458⁵", () => {
    for (const written of ["art. 458[5] § 1 KPC", "art. 458⁵ § 1 KPC", "art. 458^{5} § 1 KPC", "art. 458<sup>5</sup> § 1 KPC"]) expect(claims(written)).toEqual(["art. 458^5 § 1 KPC"]);
    expect(claims("art. 485 § 2[1] KPC")).toEqual(["art. 485 § 2^1 KPC"]);
    expect(claims("art. 458 KPC [1]")).toEqual(["art. 458 KPC"]);
  });

  it("is printed raised; a mark or a paragraph of an EU act stays", () => {
    expect(printedSuperscripts("art. 203[1] KPC, § 2[1], art. 6(1) RODO, poz. 5[2]")).toBe("art. 203¹ KPC, § 2¹, art. 6(1) RODO, poz. 5[2]");
  });
});
