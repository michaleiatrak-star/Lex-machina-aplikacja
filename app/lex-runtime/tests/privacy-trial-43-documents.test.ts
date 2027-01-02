import { institutionAddress } from "../src/privacy/pseudonymizer.js";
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
  it("finds a telephone number named by the call, not every nine digits", () => {
    expect(ids("Zadzwonił z numeru 601234567 w piątek.")).toEqual([["PHONE", "601234567"]]);
    expect(ids("Wysłał SMS na nr 501234567.")).toEqual([["PHONE", "501234567"]]);
    expect(ids("Zamówienie numer 601234567 zrealizowano.")).toEqual([]);
  });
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

  it("does not take the capital of a sentence's first word for a surname", () => {
    const at = (text: string, value: string) => personPart(text, { start: text.lastIndexOf(value), end: text.lastIndexOf(value) + value.length, value })?.value ?? null;
    const claim = "V. Szkoda i jej rozmiar\nRozmiar szkody ustala sąd. Poszkodowany opisał szkodę.\nNie zwalnia to z zapłaty. Szkodą jest każdy uszczerbek.";
    expect(at(claim, "Szkodą")).toBeNull();
    // A given name before the word, or a word never written with a small letter: still a person.
    expect(at("Świadkiem jest Jan Szkoda. Rozmiar szkody i szkodę opisano. Zeznał prawdę. Szkoda widział wypadek.", "Szkoda")).toBe("Szkoda");
    expect(at("Zeznał prawdę. Nowak widział wypadek.", "Nowak")).toBe("Nowak");
  });

  it("does not take a letter of a list for an initial", () => {
    const at = (text: string, value: string) => personPart(text, { start: text.indexOf(value), end: text.indexOf(value) + value.length, value })?.value ?? null;
    expect(at("D. Prawo\nE. Logika\n", "E. Logika")).toBeNull();
    expect(at("Zeznał świadek E. Logika", "E. Logika")).toBe("E. Logika");
  });

  it("leaves the court's address, also in a sentence", () => {
    const shown = (text: string, value: string) => institutionAddress(text, text.indexOf(value), value);
    expect(shown("Adres sądu: Sąd Okręgowy w Elblągu, I Wydział Cywilny, ul. Płk. Dąbka 21, 82-300 Elbląg", "ul. Płk. Dąbka 21")).toBe(true);
    expect(shown("Sąd Okręgowy w Elblągu oddalił powództwo; pozwany, ul. Długa 4, 82-300 Elbląg", "ul. Długa 4")).toBe(false);
    for (const before of ["Sąd Rejonowy w Toruniu wezwał świadka", "Sąd Rejonowy w Toruniu zawiadomił Jana Nowaka", "Wyrok wydał Sąd Rejonowy w Toruniu, powód"])
      expect(shown(`${before}, ul. Długa 4, 87-100 Toruń`, "ul. Długa 4")).toBe(false);
  });
});
