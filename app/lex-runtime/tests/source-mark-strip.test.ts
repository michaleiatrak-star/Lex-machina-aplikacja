import { describe, expect, it } from "vitest";
import { countFields } from "../src/document-completeness.js";
import { stripVerificationMarkers } from "../src/verification-markers.js";

describe("the application's source mark never reaches a court's file (replica 2026-12-22)", () => {
  it("removes the source of the wording and the note on a thesis", () => {
    const mark = "[ŹRÓDŁO BRZMIENIA: https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=43, 2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)]";
    expect(stripVerificationMarkers(`odpowiada (art. 430 KC ${mark}) za szkodę. ${mark}`)).toBe("odpowiada (art. 430 KC) za szkodę.");
    expect(stripVerificationMarkers("art. 430 KC ⚠️ [PRZEPIS ODCZYTANY, TEZA POTWIERDZONA CZĘŚCIOWO: brak przesłanki. Brzmienie: „kto…”].")).toBe("art. 430 KC.");
    expect(countFields(mark)).toBe(0);
  });
  it("a field to fill in stays", () => {
    expect(stripVerificationMarkers("kwoty ⬛ [UZUPEŁNIJ: kwota]")).toBe("kwoty ⬛ [UZUPEŁNIJ: kwota]");
    expect(countFields("⬛ [UZUPEŁNIJ: kwota], [Miejscowość]")).toBe(2);
  });
});
