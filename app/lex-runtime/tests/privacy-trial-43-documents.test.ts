import { describe, expect, it } from "vitest";
import { detectFirmNames } from "../src/privacy/firm-names.js";
import { belowLegalForm, personPart } from "../src/privacy/generic-words.js";
import { detectIdentifiers } from "../src/privacy/identifiers.js";

// The gaps found on 43 made-up documents, 2027-01-02: names of businesses without a legal form, policy and
// frame numbers with letters, and ordinary words taken for persons.
const firms = (text: string) => detectFirmNames(text).map((span) => span.value);
const ids = (text: string) => detectIdentifiers(text).map((span) => [span.kind, span.value]);
const person = (text: string, value: string) => {
  const start = text.indexOf(value);
  return personPart(text, { start, end: start + value.length, value })?.value ?? null;
};

describe("businesses without a legal form", () => {
  it("finds the name after the kind of business, up to the trader's own name", () => {
    expect(firms("Gabinet Fizjoterapii Ruchome Kolano Tymon Wrzos\n12 czerwca 2025 r.")).toEqual(["Gabinet Fizjoterapii Ruchome Kolano"]);
    expect(firms("prowadzący Szkółkę Wspinaczki Nadrzeczna Ściana, zamieszkały")).toEqual(["Szkółkę Wspinaczki Nadrzeczna Ściana"]);
    expect(firms("między Fundacją Dawnego Druku Nadodrza z siedzibą")).toEqual(["Fundacją Dawnego Druku Nadodrza"]);
  });
  it("finds the name that opens a line before its trade, and the one before the trader in a party's line", () => {
    expect(firms("Szprycha i Prąd – serwis rowerów elektrycznych")).toEqual(["Szprycha i Prąd"]);
    expect(firms("Sprzedawca: Bramy i Automatyka Lucyna Gąsienik, ul. Solna 3")).toEqual(["Bramy i Automatyka"]);
  });
  it("leaves a kind alone, an office and a person", () => {
    for (const text of ["Salon Kosmetyczny w Łodzi", "Gabinet Prezesa Rady Ministrów", "Sprzedawca: Jan Nowak, ul. Solna 3", "Wykonawca: Radca Prawny Jan Nowak", "Fundacja kwituje odbiór"]) expect(firms(text)).toEqual([]);
  });
});

describe("numbers with letters", () => {
  it("masks a policy number with two groups of letters and a frame number", () => {
    expect(ids("Polisa OC nr SP-OC 77812, ważna")).toEqual([["POLICY_NUMBER", "SP-OC 77812"]]);
    expect(ids("rower, nr ramy WT5-20931, rocznik 2025")).toEqual([["VIN", "WT5-20931"]]);
  });
  it("takes no months for a place", () => {
    expect(ids("konsultacje 12.2024, 02.2025, 05.2025")).toEqual([]);
  });
});

describe("ordinary words are no persons", () => {
  it("a thing with its number, a heading in capitals, the legal form of the line above", () => {
    expect(person("Zgłaszam szkodę.\nSzkoda nr SPT/2024/90311", "Szkoda")).toBeNull();
    expect(person("PROTOKÓŁ SZKODY\nOpis szkody", "SZKODY")).toBeNull();
    const below = (text: string, value: string) => belowLegalForm(text, { start: text.indexOf(value), end: text.indexOf(value) + value.length, value })?.value ?? null;
    expect(below("Towarzystwo Ubezpieczeń S.A.\nSzczecin, piątek 10 stycznia", "S.A.\nSzczecin")).toBeNull();
    expect(below("Towarzystwo Ubezpieczeń S.A.\nSzkoda nr SPT/2024/9", "S.A.\nSzkoda")).toBeNull();
    expect(below("Towarzystwo Ubezpieczeń S.A.\nJan Kowalski", "S.A.\nJan Kowalski")).toBe("Jan Kowalski");
  });
  it("keeps a person of the same word", () => {
    expect(person("Zgłaszam szkodę.\nJan Szkoda.\nSzkoda nr 5", "Szkoda nr".slice(0, 6))).toBe("Szkoda");
    expect(person("PROTOKÓŁ NOWAK\nnowa umowa", "NOWAK")).toBe("NOWAK");
    expect(person("wpłynęło od S.A. Kowalska", "S.A. Kowalska")).toBe("S.A. Kowalska");
  });
});
