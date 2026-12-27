import { describe, expect, it } from "vitest";
import { contractCheckpointExcerpts, markdownSection } from "../src/checkpoint-skill-sections.js";

const workflow = (mode: "REDACTION" | "DRAFT" | "ANALYSIS", query: string) =>
  contractCheckpointExcerpts(mode, "AU-GENBUILD", query).map((item) => item.resource).find((resource) => resource.includes("/workflows/"));

describe("the skill's workflow of a contract being written or corrected", () => {
  it("gives the whole-contract correction for a request to correct the contract", () => {
    for (const query of [
      "Popraw tę umowę w interesie Zamawiającego. Przygotuj pełny poprawiony tekst umowy oraz krótki wykaz zmian.",
      "Skoryguj umowę, zwłaszcza § 5 i § 7, i daj pełny tekst umowy.",
      "Nanieś poprawki do umowy korzystne dla wykonawcy."
    ])
      expect(workflow("REDACTION", query), query).toBe("analizator-umow-v1/workflows/korekta-umowy.md");
  });

  it("gives the one-passage workflow for one paragraph", () => {
    for (const query of ["Popraw § 5 umowy.", "Przeredaguj ten fragment umowy o karach.", "Popraw klauzulę poufności w umowie."])
      expect(workflow("REDACTION", query), query).toBe("analizator-umow-v1/workflows/popraw-fragment.md");
  });

  it("gives the generator for a new contract and nothing for an analysis", () => {
    expect(workflow("DRAFT", "Napisz umowę najmu.")).toBe("analizator-umow-v1/workflows/generator-umowy.md");
    expect(workflow("ANALYSIS", "Oceń umowę.")).toBeUndefined();
    expect(markdownSection("### KROK 5\nstop\n### KROK 6 — NOTATKA\ntabela\n## Dalej", "### KROK 6")).toBe("### KROK 6 — NOTATKA\ntabela");
  });
});
