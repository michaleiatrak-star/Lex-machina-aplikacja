import { describe, expect, it } from "vitest";
import { detectIdentifiers } from "../src/privacy/identifiers.js";
import { detectNameHandles, detectPeselNames } from "../src/privacy/pesel-names.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";

const names = (text: string) => detectPeselNames(text).map((span) => span.value);

describe("names by the registers in every text", () => {
  it("reads a surname first and further given names", () => {
    expect(names("Strony: Tran Thi Lan i Li Wei oraz Oleksandr Kovalenko.")).toEqual(["Tran Thi Lan", "Li Wei", "Oleksandr Kovalenko"]);
    expect(names("Obecni: Nowak Jan, Kowalska Anna Maria.")).toEqual(["Nowak Jan", "Kowalska Anna Maria"]);
  });
  it("leaves words of no register, offices and standards", () => {
    expect(names("Wymyślona nie pamięta. Prezydent Karol podpisał. Zgodnie z Polską Normą.")).toEqual([]);
  });
  it("masks them though no recognizer is running on them", async () => {
    const vault = new PseudonymizationVault();
    const none = { recognize: async () => [] };
    const result = await new LocalPolishPseudonymizer(vault, none as never).pseudonymize("Pozwanym jest Li Wei, a świadkiem Tran Thi Lan.");
    expect(result.text).not.toMatch(/Li Wei|Tran|Lan/u);
  });
});

describe("user names", () => {
  const ids = (text: string) => detectIdentifiers(text).filter((span) => span.kind === "NETWORK_ID").map((span) => span.value);
  it("after a label", () => {
    expect(ids("Login użytkownika: hkowal77, hasło zmieniono.")).toEqual(["hkowal77"]);
    expect(ids("Nazwa użytkownika – j.nowak.")).toEqual(["j.nowak"]);
    expect(ids("Login: brak. Login i hasło otrzymał pracownik.")).toEqual([]);
  });
  it("made of a given name and a surname", () => {
    expect(detectNameHandles("Konto halina.brzezina oraz jan_kowalski84 usunięto.").map((span) => span.value)).toEqual(["halina.brzezina", "jan_kowalski84"]);
    expect(detectNameHandles("Plik jan.kowalski.docx, adres jan.kowalski@poczta.pl, zob. art.kodeks i nr_umowy.")).toEqual([]);
  });
});
