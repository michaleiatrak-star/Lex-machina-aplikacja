import { describe, expect, it } from "vitest";
import {
  detectIdentifiers,
  validIban,
  validIdCard,
  validLandRegistry,
  validNip,
  validPassport,
  validPesel,
  validRegon
} from "../src/privacy/identifiers.js";

// Synthetic numbers with correct check digits; none belongs to a real person.
const PESEL = "44051401359";
const NIP = "5260250274";
const REGON9 = "123456785";
const REGON14 = "12345678512347";
const IBAN = "PL61 1090 1014 0000 0712 1981 2874";
const ID_CARD = "ABA300000";
const PASSPORT = "ZS0000177";

function kinds(text: string) {
  return detectIdentifiers(text).map((span) => [span.kind, span.value]);
}

describe("identifier detectors", () => {
  it("KRS split after the zeros, phones with a trunk zero or mixed separators, bar numbers", () => {
    expect(kinds("REGON x, KRS 0000 297714")).toEqual([["KRS", "0000 297714"]]);
    const unique = (text: string) => [...new Map(kinds(text).map((item) => [item.join("|"), item])).values()];
    expect(unique("tel. (032) 250 56 13, tel: 32 250-56-13")).toEqual([
      ["PHONE", "(032) 250 56 13"],
      ["PHONE", "32 250-56-13"]
    ]);
    expect(kinds("(ORA Katowice nr KAT/ADW/544), (OIRP Katowice nr KAT 2575), WAW/Adw/8925")).toEqual([
      ["BAR_NUMBER", "KAT/ADW/544"],
      ["BAR_NUMBER", "WAW/Adw/8925"],
      ["BAR_NUMBER", "KAT 2575"]
    ]);
    expect(kinds("tel: 32250-56-13, e-mail")).toEqual([["PHONE", "32250-56-13"]]);
    expect(kinds("sygn. akt I C 123/24, art. 187 ust. 1 pkt 3, Dz.U. 2024 poz. 1061")).toEqual([]);
  });

  it("validates check digits", () => {
    expect(validPesel(PESEL)).toBe(true);
    expect(validPesel("44051401358")).toBe(false);
    expect(validNip(NIP)).toBe(true);
    expect(validNip("526-025-02-74")).toBe(true);
    expect(validNip("5260250275")).toBe(false);
    expect(validRegon(REGON9)).toBe(true);
    expect(validRegon("123456789")).toBe(false);
    expect(validRegon(REGON14)).toBe(true);
    expect(validIban(IBAN)).toBe(true);
    expect(validIban("61109010140000071219812874")).toBe(true);
    expect(validIban("PL61 1090 1014 0000 0712 1981 2875")).toBe(false);
    expect(validIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(validIdCard(ID_CARD)).toBe(true);
    expect(validIdCard("ABA300001")).toBe(false);
    expect(validPassport(PASSPORT)).toBe(true);
    expect(validLandRegistry("WA1M/00012345/5")).toBe(
      (() => {
        // Recompute the check digit independently.
        const table = "0123456789XABCDEFGHIJKLMNOPRSTUWYZ";
        const chars = [..."WA1M00012345"];
        const sum = chars.reduce((acc, char, index) => acc + table.indexOf(char) * [1, 3, 7][index % 3]!, 0);
        return sum % 10 === 5;
      })()
    );
  });

  // Assessment of 2027-01-02: made-up numbers with a wrong check digit and plot numbers went out in the clear.
  it("masks land registers, passports and plots named in the text, whatever their check digit", () => {
    const found = (text: string) => [...new Set(detectIdentifiers(text).map((span) => `${span.kind}:${span.value}`))];
    expect(found("księga wieczysta nr WA1M/00012345/6")).toEqual(["LAND_REGISTRY:WA1M/00012345/6"]);
    expect(found("KW nr WA4N 00123456 1")).toEqual(["LAND_REGISTRY:WA4N 00123456 1"]);
    expect(found("KW 12345")).toEqual(["LAND_REGISTRY:12345"]);
    expect(found("paszport serii EH nr 7654321")).toEqual(["PASSPORT:EH nr 7654321"]);
    expect(found("paszport nr AB1234567")).toEqual(["PASSPORT:AB1234567"]);
    expect(found("na działce nr 123/4 w obrębie 0012")).toEqual(["LAND_REGISTRY:działce nr 123/4"]);
    expect(found("dz. ew. nr 17/12")).toEqual(["LAND_REGISTRY:dz. ew. nr 17/12"]);
    expect(found("działki nr 45/2, 45/3 i 46, zał. nr 45")).toEqual(["LAND_REGISTRY:działki nr 45/2, 45/3 i 46"]);
    expect(found("identyfikator 146510_8.0012.123/4")).toEqual(["LAND_REGISTRY:146510_8.0012.123/4"]);
    // Foreign passports, residence cards and visas: patterns of their own countries.
    for (const [text, span] of [
      ["paszport ukraiński nr FA 123456", "PASSPORT:FA 123456"],
      ["paszportem Republiki Białorusi seria MP nr 1234567", "PASSPORT:MP nr 1234567"],
      ["legitymuje się paszportem niemieckim C01X00T47", "PASSPORT:C01X00T47"],
      ["paszport USA nr 512345678", "PASSPORT:512345678"],
      ["Passport No. AB1234567", "PASSPORT:AB1234567"],
      ["dokument podróży nr 12AB34567", "PASSPORT:12AB34567"],
      ["paszport obywatela Ukrainy seria АА № 123456", "PASSPORT:АА № 123456"],
      ["karta pobytu nr RP 1234567", "ID_CARD:RP 1234567"],
      ["na podstawie karty stałego pobytu seria ZA nr 7654321", "ID_CARD:ZA nr 7654321"],
      ["karta pobytu wydana przez Wojewodę Mazowieckiego, numer PZ1234567", "ID_CARD:PZ1234567"],
      ["wiza krajowa nr 012345678", "ID_CARD:012345678"],
      ["zaświadczenie o zarejestrowaniu pobytu obywatela UE nr 1234567", "ID_CARD:1234567"],
      ["P<UKRKOWALENKO<<OLENA<<<<<<<<<<<<<<<<<<<<<<<", "PASSPORT:P<UKRKOWALENKO<<OLENA<<<<<<<<<<<<<<<<<<<<<<<"]
    ] as const) expect(found(text), text).toContain(span);
    for (const plain of [
      "silnik 110 KW 20245 obr.", "działka o powierzchni 1200 m2", "Dz. U. nr 17, poz. 93", "dz. nr 5, poz. 3",
      "w księdze wieczystej ujawniono 3 wpisy", "paszport ważny do 2030", "sygn. akt I C 17/12", "zał. nr 45",
      "paszport wydany 12.05.2020 r.", "karta pobytu ważna do 2029-05-12", "wizja lokalna nr 3", "wizy wydano 120000 osobom", "karta pobytu: 1234567 zł", "wizę cofnięto decyzją nr 12345678", "karta pobytu dziennego pacjenta", "paszport okazano, zapłacono 150000 zł"
    ]) expect(found(plain)).toEqual([]);
  });

  it("finds identifiers in a document and leaves ordinary numbers alone", () => {
    const text = [
      `PESEL ${PESEL}, NIP 526-025-02-74, REGON ${REGON9}.`,
      `Rachunek: ${IBAN}. Dowód osobisty ${ID_CARD}, paszport ${PASSPORT}.`,
      "tel. 601234567, kontakt: +48 22 123 45 67, e-mail: jan@example.com.",
      "Spółka wpisana do KRS pod numerem KRS: 0000123456.",
      "urodzony dnia 14.05.1944 r. w Krakowie; samochód nr rej. KR 12345.",
      "Kwota 123456789 zł, art. 471 k.c., sygn. akt I C 1234/25, rok 2025."
    ].join("\n");
    const found = kinds(text);
    expect(found).toEqual(expect.arrayContaining([
      ["PESEL", PESEL],
      ["NIP", "526-025-02-74"],
      ["REGON", REGON9],
      ["IBAN", IBAN],
      ["ID_CARD", ID_CARD],
      ["PASSPORT", PASSPORT],
      ["PHONE", "601234567"],
      ["EMAIL", "jan@example.com"],
      ["KRS", "0000123456"],
      ["BIRTH_DATE", "14.05.1944 r."],
      ["VEHICLE_PLATE", "KR 12345"]
    ]));
    // An amount with no valid checksum and a case number are not identifiers.
    expect(found.some(([, value]) => value === "123456789")).toBe(false);
    expect(found.some(([, value]) => String(value).includes("1234/25"))).toBe(false);
  });

  it("vehicles, policies and claims of a carriage case (test report of 0.2.61)", () => {
    const of = (text: string) => [...new Set(detectIdentifiers(text).map((span) => `${span.kind} ${span.value}`))];
    expect(of("Samochód ciężarowy KR1234F z naczepą KRA 98PX, VIN: WVWZZZ1JZXW000001")).toEqual(["VEHICLE_PLATE KR1234F", "VEHICLE_PLATE KRA 98PX", "VIN WVWZZZ1JZXW000001"]);
    expect(of("ciągnik siodłowy WX 12345")).toEqual(["VEHICLE_PLATE WX 12345"]);
    expect(of("nr nadwozia WVWZZZ1JZXW000001")).toEqual(["VIN WVWZZZ1JZXW000001"]);
    expect(of("Polisa OC przewoźnika nr 903014567890")).toEqual(["POLICY_NUMBER 903014567890"]);
    expect(of("numer polisy: AB-1234567/22; szkoda nr PL2026/123456")).toEqual(["POLICY_NUMBER AB-1234567/22", "POLICY_NUMBER PL2026/123456"]);
    // Amounts, dates, provisions, invoices, models and a carriage note are left alone.
    for (const plain of [
      "polisa na kwotę 100000 zł", "szkoda w wysokości 123456 zł", "szkoda 25000 EUR z dnia 12.05.2026", "szkody z 2026-05-12", "polisa z dnia 12.05.2026",
      "ciągnik DAF XF 480 i VAT 2026, Dz.U. 1964", "samochód zgodnie z KC 1234", "pojazd, faktura FV 2026/12, wartość 120000", "pojazd za PLN 12000, list CMR 12345", "samochód NR 12345", "w sprawie WX 12345 bez związku"
    ]) expect(of(plain), plain).toEqual([]);
  });

  it("a birth date in a form heading, also with the place of birth", () => {
    const dates = (text: string) => detectIdentifiers(text).filter((span) => span.kind === "BIRTH_DATE").map((span) => span.value);
    expect(dates("Data i miejsce urodzenia 02.11.1975 GDAŃSK")).toEqual(["02.11.1975"]);
    expect(dates("data i miejsce ur.: 14.05.1944 r. Kraków")).toEqual(["14.05.1944 r."]);
    expect(dates("Data urodzenia02.11.1975")).toEqual(["02.11.1975"]);
    // "od urodzenia" with no date after it is not a birth date.
    expect(dates("Niepełnosprawność istnieje od - urodzenia. Ustalony stopień datuje się od - 01.06.2010 r.")).toEqual([]);
  });

  it("detects a PESEL whose digits are split by spaces or hyphens", () => {
    for (const written of ["440 514 01359", "44 05 14 01359", "4 4 0 5 1 4 0 1 3 5 9", "440514-01359"]) {
      const found = detectIdentifiers(`PESEL: ${written}, adres jak wyżej.`);
      expect(found.filter((span) => span.kind === "PESEL").map((span) => span.value)).toEqual([written]);
    }
    // A wrong checksum, a longer digit run or a phone number is not a PESEL.
    expect(detectIdentifiers("nr 440 514 01358").some((span) => span.kind === "PESEL")).toBe(false);
    expect(detectIdentifiers("konto 44 0514 0135 9123").some((span) => span.kind === "PESEL")).toBe(false);
    expect(detectIdentifiers("tel. 601 234 567").some((span) => span.kind === "PESEL")).toBe(false);
  });
});
