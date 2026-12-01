import { describe, expect, it } from "vitest";
import { finalLeakCheck } from "../src/privacy/outbound-leak-check.js";
import { PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

describe("final leak check on the text sent to the model (test A)", () => {
  const vault = () => {
    const v = new PseudonymizationVault();
    const token = v.getOrCreate("PERSON", "Michał Wiatrak");
    return { v, token };
  };

  it("identity protection: other spellings of a masked person and contact data are sealed", () => {
    const { v, token } = vault();
    const text = `${token} wniósł odwołanie.\nM I C H A Ł W I A T R A K\nMICHAL WIATRAK, tel. 600 123 456, e-mail biuro@example.com`;
    const result = finalLeakCheck(text, v);
    expect(result.text).not.toMatch(/M I C H A Ł|MICHAL WIATRAK|600 123 456|biuro@example\.com/u);
    expect(result.text.split(token).length - 1).toBe(3);
    expect(result.sealedKinds).toEqual(expect.arrayContaining(["inny zapis osoby", "PHONE", "EMAIL"]));
  });

  it("legal utility: dates, case numbers and procedural facts stay; a clean text is untouched", () => {
    const { v, token } = vault();
    const text = `Powódka ${token} wskazała, że nie otrzymała odpowiedzi do dnia 12 marca 2026 r. (sygn. akt I C 123/26). Następnie zeznała, że jej stanowisko nie uległo zmianie.`;
    const result = finalLeakCheck(text, v);
    expect(result.text).toBe(text);
    expect(result.sealed).toBe(0);
  });

  it("gender preservation: a token's case/gender mark is not a leak", () => {
    const { v, token } = vault();
    const marked = token.replace("]", "|INS]");
    const text = `Rozmawiała z ${marked} o terminie.`;
    expect(finalLeakCheck(text, v).text).toBe(text);
  });

  it("entity consistency: one person under two tokens is reported", () => {
    const v = new PseudonymizationVault();
    v.getOrCreate("PERSON", "Michał Wiatrak");
    expect(v.getOrCreate("PERSON", "M I C H A Ł  W I A T R A K")).not.toBe(v.getOrCreate("PERSON", "Michał Wiatrak"));
    expect(finalLeakCheck("bez danych", v).splitPersons).toBe(1);
  });
});
