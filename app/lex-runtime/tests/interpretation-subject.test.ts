import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { interpretationSubject, taxMatches } from "../src/interpretation-subject.js";

type Sample = { signature: string; summary: string; text: string; expected: { tax: string | null; applicant: string | null } };
const samples: Sample[] = JSON.parse(readFileSync(new URL("./fixtures/interpretation-subject/interpretations.json", import.meta.url), "utf8"));

describe("interpretationSubject on real EUREKA interpretations", () => {
  it.each(samples.map((sample) => [sample.signature, sample] as const))("%s", (_signature, sample) => {
    const subject = interpretationSubject(sample.text, sample.summary);
    expect(subject.taxes[0] ?? null).toBe(sample.expected.tax);
    expect(subject.applicant).toBe(sample.expected.applicant);
    if (subject.taxes.length) expect(subject.evidence.tax).toBeTruthy();
    if (subject.applicant) expect(subject.evidence.applicant).toBeTruthy();
  });

  it("agrees with the office code (4010 CIT, 4011 PIT, 4012 VAT) where the number carries one", () => {
    const code: Record<string, string> = { "4010": "CIT", "4011": "PIT", "4012": "VAT", "4014": "PCC", "4015": "SD" };
    for (const sample of samples) {
      const office = /\.(40\d\d)\./u.exec(sample.signature)?.[1];
      if (!office || !code[office]) continue;
      expect(interpretationSubject(sample.text, sample.summary).taxes[0], sample.signature).toBe(code[office]);
    }
  });
});

describe("interpretationSubject rules", () => {
  const rating = (tax: string) => `Interpretacja indywidualna – stanowisko prawidłowe\nSzanowni Państwo, stwierdzam, że Państwa stanowisko w sprawie oceny skutków podatkowych opisanego stanu faktycznego w ${tax} jest prawidłowe.\n`;

  it("takes the tax from the rating sentence, not from the applicant's status in the facts", () => {
    const text = `${rating("podatku od towarów i usług")}Opis stanu faktycznego\nWnioskodawca (dalej: Spółka) jest podatnikiem podatku dochodowego od osób prawnych i ma siedzibę w Polsce.`;
    expect(interpretationSubject(text).taxes).toEqual(["VAT"]);
  });

  it("does not treat a cited act or the tax residence status as the question", () => {
    const text = "Zakres wniosku\nWniosek dotyczy kosztów, o których mowa w art. 15 ust. 1 ustawy o podatku dochodowym od osób prawnych, oraz podatku od towarów i usług.\nOpis stanu faktycznego\nSpółka posiada nieograniczony obowiązek podatkowy w podatku dochodowym od osób prawnych.";
    expect(interpretationSubject(text).taxes[0]).toBe("VAT");
  });

  it("uses a cited act only when nothing else names a tax", () => {
    const text = "Zakres wniosku\nWniosek dotyczy zwolnienia, o którym mowa w art. 21 ust. 1 pkt 131 ustawy o podatku dochodowym od osób fizycznych.";
    expect(interpretationSubject(text).taxes).toEqual(["PIT"]);
  });

  it("puts the Tax Ordinance after a material tax and reads the lump-sum PIT", () => {
    const text = `Na podstawie art. 13 § 2a i art. 14b § 1 Ordynacji podatkowej\n${rating("zryczałtowanym podatku dochodowym od niektórych przychodów osiąganych przez osoby fizyczne")}`;
    expect(interpretationSubject(text).taxes).toEqual(["PIT", "OP"]);
  });

  it("reads the applicant from the salutation over a company met in the facts", () => {
    const text = "Szanowna Pani, stwierdzam, że Pani stanowisko w podatku od towarów i usług jest prawidłowe.\nOpis zdarzenia przyszłego\nZamierza Pani sprzedać działkę. Kupująca Spółka jest zarejestrowanym czynnym podatnikiem VAT.";
    const subject = interpretationSubject(text);
    expect(subject.applicant).toBe("osoba fizyczna");
    expect(subject.evidence.applicant).toBe("Szanowna Pani");
  });

  it("keeps a business owner, and a company running a business stays a company", () => {
    expect(interpretationSubject("Szanowny Panie,\nOpis stanu faktycznego\nProwadzi Pan jednoosobową działalność gospodarczą.").applicant).toBe("przedsiębiorca (osoba fizyczna)");
    expect(interpretationSubject("Opis stanu faktycznego\nWnioskodawca (dalej: Spółka) prowadzi działalność gospodarczą w zakresie produkcji.").applicant).toBe("spółka");
    expect(interpretationSubject("Opis stanu faktycznego\nWnioskodawca jest spółką z ograniczoną odpowiedzialnością z siedzibą w Polsce (dalej: Spółka).").applicant).toBe("spółka kapitałowa");
  });

  it("does not make a partner into the company it holds", () => {
    const subject = interpretationSubject("Opis zdarzenia przyszłego\nWnioskodawca jest komplementariuszem spółki X (dalej: Spółka). Spółka prowadzi działalność produkcyjną.");
    expect(String(subject.applicant)).not.toMatch(/spółka/u);
  });

  it("recognises a municipality and a VAT payer", () => {
    const subject = interpretationSubject(`${rating("podatku od towarów i usług")}Opis stanu faktycznego\nGmina jest zarejestrowanym czynnym podatnikiem podatku VAT.`);
    expect(subject.applicant).toBe("JST");
    expect(subject.vatPayer).toBe(true);
  });

  it("reads the EUREKA thesis list and ignores invoice and form abbreviations", () => {
    const summary = '["Ograniczenie w wysokości opłat wynikających z umowy\\nleasingu","art. 23 ust. 1 pkt 47a ustawy o podatku\\ndochodowym od osób fizycznych."]';
    const text = "Zakres wniosku\nOpis stanu faktycznego\nWnioskodawca nie jest podatnikiem podatku od towarów i usług (VAT), nie złożył informacji VAT-26, płaci fakturami VAT.";
    expect(interpretationSubject(text, summary).taxes).toEqual(["PIT"]);
  });

  it("taxMatches drops only an explicit mismatch", () => {
    const vat = interpretationSubject(rating("podatku od towarów i usług"));
    expect(taxMatches(vat, "VAT")).toBe(true);
    expect(taxMatches(vat, "CIT")).toBe(false);
    expect(taxMatches(interpretationSubject("Brak treści."), "CIT")).toBe(true);
  });
});
