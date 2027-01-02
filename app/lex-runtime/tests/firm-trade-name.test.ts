import { describe, expect, it } from "vitest";
import { personPart } from "../src/privacy/generic-words.js";
import { wholeFirmName } from "../src/privacy/firm-names.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

describe("a firm's name with the trade it begins with", () => {
  const masked = async (text: string) => (await new LocalPolishPseudonymizer(new PseudonymizationVault()).pseudonymize(text)).text;
  it("is one name before a legal form, so that it is not declined without its first word", async () => {
    expect(await masked("z cennika Centrum Opieki Domowej Ciepły Kąt s.c. wynika")).toBe("z cennika [PII:FIRM:0001] s.c. wynika");
    expect(await masked("Umowę podpisał Zakład Usług Leśnych Dębina sp. z o.o.")).toBe("Umowę podpisał [PII:FIRM:0001] sp. z o.o.");
  });
  it("is one name without the form too; common words and public bodies stay as found", () => {
    const text = "w Poradni Zdrowia Psychicznego Spokojny Dąb przyjęto";
    const start = text.indexOf("Spokojny");
    const whole = wholeFirmName(text, { start, end: start + "Spokojny Dąb".length });
    expect(whole && text.slice(whole.start, whole.end)).toBe("Poradni Zdrowia Psychicznego Spokojny Dąb");
    const office = "w Ośrodku Pomocy Społecznej Wrzos";
    expect(wholeFirmName(office, { start: office.indexOf("Wrzos"), end: office.length })).toBeUndefined();
  });
});

describe("the official journal is no person", () => {
  it("also where the recognizer takes its abbreviation for a name", () => {
    for (const text of ["w sześciu miejscach skrót Dz. U. stał osobno", "(Dz. U. z 2025 r. poz. 1228)"]) {
      const start = text.indexOf("Dz.");
      expect(personPart(text, { start, end: start + 6, value: "Dz. U." })).toBeNull();
    }
    expect(personPart("M. P. z 2025 r. poz. 55", { start: 0, end: 5, value: "M. P." })).toBeNull();
    expect(personPart("świadek M. P. zeznał", { start: 8, end: 13, value: "M. P." })).not.toBeNull();
  });
});
