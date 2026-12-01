import { describe, expect, it } from "vitest";
import { detectPeselNames, peselNameKind, withOneMark } from "../src/privacy/pesel-names.js";
import { finalLeakCheck } from "../src/privacy/outbound-leak-check.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

describe("names written without Polish letters or foreign (international documents)", () => {
  it("finds a given name without its mark through the marked form", () => {
    expect(withOneMark("Slawomir")).toContain("Sławomir");
    for (const word of ["Slawomir", "Przemyslaw", "Malgorzata", "Michal", "John", "Oleksandr"]) expect(peselNameKind(word).given).toBe(true);
    expect(peselNameKind("Pozwany")).toEqual({ given: false, surname: false });
  });

  it("detects ASCII and foreign full names, not court words", () => {
    const found = detectPeselNames("Pozwany Slawomir Nowak oraz Malgorzata Wisniewska i John Smith. Sad Rejonowy uznal umowe.").map((span) => span.value);
    expect(found).toEqual(["Slawomir Nowak", "Malgorzata Wisniewska", "John Smith"]);
  });

  it("one person, one token: the ASCII spelling of a masked name is sealed with its token", () => {
    const vault = new PseudonymizationVault();
    const token = vault.getOrCreate("PERSON", "Sławomir Nowak");
    const result = finalLeakCheck(`${token} podpisał. W paszporcie: SLAWOMIR NOWAK.`, vault);
    expect(result.text).toBe(`${token} podpisał. W paszporcie: ${token}.`);
  });
});
