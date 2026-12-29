import { describe, expect, it } from "vitest";
import { superscriptsAsCaret } from "../src/legal-source-verifier.js";
import { EVIDENCE_CUT, EVIDENCE_OMITTED, provisionExcerpt } from "../src/provision-excerpt.js";

const points = Array.from({ length: 160 }, (_, index) => `${index + 1}) zwolnienie numer ${index + 1} ${"z opisem przychodu ".repeat(6)}`.trim() + ";");
const ARTICLE = `Art. 21. 1. Wolne od podatku dochodowego są:\n${points.join("\n")}\n2. Zwolnienie z ust. 1 pkt 3 nie dotyczy odszkodowań.\n3a. Ustęp z literą.`;
const excerpt = (claim: string, max = 4_000, text = ARTICLE) => provisionExcerpt(text, claim, superscriptsAsCaret(claim), max);

describe("a long article cut to the limit keeps the unit the claim names", () => {
  it("a point far beyond the limit, with the omission said", () => {
    const out = excerpt("art. 21 ust. 1 pkt 148 ustawy o PIT");
    expect(out).toContain("148) zwolnienie numer 148");
    expect(out).not.toContain("149) zwolnienie");
    expect(out).toContain("Wolne od podatku dochodowego są");
    expect(out).toContain(EVIDENCE_OMITTED);
    expect(out.length).toBeLessThanOrEqual(4_000);
    // A cut evidence is recognised by its length (claimedUnitState, the quote check).
    expect(excerpt("art. 21 ust. 1 pkt 148", 12_000).length).toBeGreaterThan(11_500);
  });
  it("a later paragraph, also with a letter", () => {
    expect(excerpt("art. 21 ust. 2")).toContain("nie dotyczy odszkodowań");
    expect(excerpt("art. 21 ust. 3a")).toContain("Ustęp z literą.");
    const code = `Art. 5. § 1. ${"Początek przepisu. ".repeat(400)}\n§ 2 [1] . Szukany paragraf.\n§ 3. Następny.`;
    for (const text of [code, code.replace("§ 2 [1] .", "§ 2¹.")]) {
      const out = excerpt("art. 5 § 2¹ k.p.c.", 4_000, text);
      expect(out).toContain("Szukany paragraf.");
      expect(out).not.toContain("Następny.");
    }
  });
  it("without a unit, or with one the article does not have: the beginning, said to be cut", () => {
    for (const claim of ["art. 21 ustawy o PIT", "art. 21 ust. 99"]) {
      const out = excerpt(claim);
      expect(out.startsWith("Art. 21. 1. Wolne")).toBe(true);
      expect(out.endsWith(EVIDENCE_CUT)).toBe(true);
      expect(out.length).toBeLessThanOrEqual(4_000);
    }
  });
  it("a short article is unchanged", () => {
    expect(excerpt("art. 1", 4_000, "Art. 1. Krótki.")).toBe("Art. 1. Krótki.");
  });
});
