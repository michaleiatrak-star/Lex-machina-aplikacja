import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";
import { withKeptCases } from "../src/privacy/kept-case.js";
import { LocalPersonMorphology } from "../src/privacy/person-morphology.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

const morfeusz = (() => {
  try {
    execFileSync(process.env.LEX_NER_PYTHON ?? "python3", ["-c", "import morfeusz2"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const letter = [
  "**Powódka:** Stolarnia Jarzębina sp. z o.o., reprezentowana przez Prezes Zarządu Halinę Wesołą, adres jak wyżej",
  "1. przesłuchanie świadka Bogumiła Cichego, kierownika montażu",
  "Bogumił Cichy zawiadomił Pozwaną 11 marca 2025 r. Pozew podpisuje Halina Wesoła."
].join("\n");

describe("a stored letter keeps the case of its names (live pleading 2026-12-27)", () => {
  it.skipIf(!morfeusz)("comes back letter for letter, and a correction of another sentence does not change them", async () => {
    const vault = new PseudonymizationVault();
    const pseudonymizer = new LocalPolishPseudonymizer(vault, new LocalGazetteerRecognizer(), new LocalPersonMorphology());
    const result = await pseudonymizer.pseudonymize(letter);
    // What went wrong: bare tokens come back in the nominative.
    expect(pseudonymizer.deanonymize(result.text)).toContain("przez Prezes Zarządu Halina Wesoła");
    const kept = withKeptCases(letter, result, vault);
    expect(kept).toMatch(/przez Prezes Zarządu \[PII:PERSON:\d{4}\|[A-Z]+\]/u);
    expect(kept).not.toMatch(/Halin|Wesoł|Bogumi|Cich/u);
    expect(pseudonymizer.deanonymize(kept)).toBe(letter);
    expect(pseudonymizer.deanonymize(kept.replace("11 marca", "12 marca"))).toBe(letter.replace("11 marca", "12 marca"));
  }, 60_000);

  it("leaves a token bare when the key has no such form, and the result as it is when it does not add up", () => {
    const vault = new PseudonymizationVault();
    const token = vault.getOrCreate("PERSON", "Jan Kowalski");
    const source = "wobec Jana Kowalskiego";
    const findings = [{ token, kind: "PERSON" as const, start: 6, end: source.length, source: "AUTO" as const }];
    const result = { text: `wobec ${token}`, findings, annotations: [], keptRanges: [], counts: {} };
    expect(withKeptCases(source, result, vault)).toBe(`wobec ${token}`);
    expect(withKeptCases(source, { ...result, text: "inny tekst" }, vault)).toBe("inny tekst");
  });
});
