import { describe, expect, it } from "vitest";
import { contractWorkflowExcerpt, markdownSection } from "../src/checkpoint-skill-sections.js";

describe("the skill's workflow of a contract being written or corrected", () => {
  it("gives the whole-contract correction for a request to correct the contract", () => {
    for (const query of [
      "Popraw tę umowę w interesie Zamawiającego. Przygotuj pełny poprawiony tekst umowy oraz krótki wykaz zmian.",
      "Skoryguj umowę, zwłaszcza § 5 i § 7, i daj pełny tekst umowy.",
      "Nanieś poprawki korzystne dla wykonawcy."
    ])
      expect(contractWorkflowExcerpt("REDACTION", query)?.resource, query).toBe("analizator-umow-v1/workflows/korekta-umowy.md");
  });

  it("gives the one-passage workflow for one paragraph", () => {
    for (const query of ["Popraw § 5.", "Przeredaguj ten fragment o karach.", "Popraw klauzulę poufności."])
      expect(contractWorkflowExcerpt("REDACTION", query)?.resource, query).toBe("analizator-umow-v1/workflows/popraw-fragment.md");
  });

  it("gives only the note's step for a new contract and nothing for an analysis", () => {
    expect(contractWorkflowExcerpt("DRAFT", "Napisz umowę najmu.")).toEqual({ resource: "analizator-umow-v1/workflows/generator-umowy.md", heading: "### KROK 6" });
    expect(contractWorkflowExcerpt("ANALYSIS", "Oceń umowę.")).toBeNull();
    expect(markdownSection("### KROK 5\nstop\n### KROK 6 — NOTATKA\ntabela\n## Dalej", "### KROK 6")).toBe("### KROK 6 — NOTATKA\ntabela");
  });
});
