import { describe, expect, it } from "vitest";
import { isKindOfFirm } from "../src/privacy/firm-names.js";
import { LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";
import { housingCommunityNames, LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { detectStreetAddresses } from "../src/privacy/street-addresses.js";
import { firmNameForms } from "../src/privacy/registry-enrichment.js";

// Live pleading 2026-12-22: the heading "I. Stan faktyczny" reached the model as "[PII:PERSON:0003] faktyczny",
// and "Spółdzielnia Mieszkaniowa", a part of a register's name, came back uninflected in the letter.
describe("a numbered heading and the kind of a firm are no one's name", () => {
  it.skipIf(!process.env.LEX_NER_PYTHON)("\"I. Stan faktyczny\" stays; an initial and a surname are masked", async () => {
    const recognizer = new LocalGazetteerRecognizer();
    const persons = async (text: string) => (await recognizer.recognize(text)).filter((span) => span.kind === "PERSON").map((span) => span.value);
    for (const text of ["UZASADNIENIE\n\nI. Stan faktyczny\n\nPozwany zajmuje lokal.", "## V. Podstawa prawna", "I. Stan sprawy", "**I. Szkoda majątkowa**"]) {
      expect(await persons(text), text).toEqual([]);
    }
    for (const text of ["adw. I. Stan", "Świadek I. Stan zeznał", "I. Zając wniósł apelację", "I. Zając", "I. Zając adwokat powoda", "I. Kowalski prawny", "I. Zając powołany świadek", "J. Stan faktyczny"]) {
      expect((await persons(text)).length, text).toBe(1);
    }
  }, 60_000);

  // Live pleading 2026-12-25: "| D. Terminy |" made "Termin" a surname, and "Poznań KRS:" went into the address.
  it.skipIf(!process.env.LEX_NER_PYTHON)("a row of a lettered table is no person, a list of people is; a field's label is no town", async () => {
    const recognizer = new LocalGazetteerRecognizer();
    const spans = async (text: string, kind: string) => (await recognizer.recognize(text)).filter((span) => span.kind === kind).map((span) => span.value);
    expect(await spans("| C. Strony | tak |\n| D. Terminy | tak |\n| E. Dowody | tak |\n\nTermin zapłaty wynosi 60 dni.", "PERSON")).toEqual([]);
    expect(await spans("C. Zając\nD. Wilk\nE. Baran", "PERSON")).toHaveLength(3);
    expect(await spans("adres: ul. Grunwaldzka 418A, 60-129 Poznań KRS: 0000736455", "ADDRESS")).toEqual(["ul. Grunwaldzka 418A, 60-129 Poznań"]);
    expect(detectStreetAddresses("adres: ul. Grunwaldzka 418A, 60-129 Poznań KRS: 0000736455").map((span) => span.value)).toEqual(["ul. Grunwaldzka 418A, 60-129 Poznań"]);
  }, 60_000);

  it("a cooperative's kind is not its name", () => {
    expect(isKindOfFirm("Spółdzielnia Mieszkaniowa")).toBe(true);
    expect(isKindOfFirm("Spółdzielni Mieszkaniowej Lokatorsko-Własnościowej")).toBe(true);
    expect(isKindOfFirm("Spółdzielnia Mieszkaniowa Zorza")).toBe(false);
    expect(isKindOfFirm("Global Group")).toBe(false);
    const forms = firmNameForms("SPÓŁDZIELNIA MIESZKANIOWA „ZORZA”").map((form) => form.text);
    expect(forms).toContain("Spółdzielnia Mieszkaniowa Zorza");
    expect(forms).not.toContain("Spółdzielnia Mieszkaniowa");
    expect(firmNameForms("Lumen Park Global sp. z o.o.").map((form) => form.text)).toContain("Lumen Park");
  });

  it("a quoted name before a comma belongs to the cooperative", () => {
    const text = "zobowiązanie Spółdzielni Mieszkaniowej „Lipowa”, ul. Lipowa 2, do przedstawienia";
    const [name] = housingCommunityNames(text);
    expect(text.slice(name!.start, name!.end)).toBe("Spółdzielni Mieszkaniowej „Lipowa”");
  });

  it.skipIf(!process.env.LEX_NER_PYTHON)("a register's code after \"z powodu\" or a role is no surname", async () => {
    const recognizer = new LocalGazetteerRecognizer();
    const persons = async (text: string) => (await recognizer.recognize(text)).filter((span) => span.kind === "PERSON").map((span) => span.value);
    expect(await persons("BRAK ŹRÓDŁA występuje wyłącznie z powodu BRAK-DOK (e-mail).")).toEqual([]);
    expect(await persons("pełnomocnik BRAK")).toEqual([]);
    expect(await persons("pozew powoda Kowalskiego")).toEqual(["Kowalskiego"]);
  }, 60_000);

  it("a conversation that grows keeps the numbers of its names", async () => {
    const names = /Jan Testowy|Anna Próbna|Ewa Nowa/gu;
    const recognizer = { recognize: async (text: string) => [...text.matchAll(names)].map((match) => ({ start: match.index!, end: match.index! + match[0].length, kind: "PERSON" as const, value: match[0], confidence: 0.9, source: "AUTO" as const })) };
    const masked = async (text: string) => (await new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer as never).pseudonymize(text)).text;
    const earlier = "Powód Jan Testowy, pozwana Anna Próbna.";
    const first = await masked(earlier);
    expect(first).toContain("Powód [PII:PERSON:0001]");
    expect((await masked(`${earlier} Świadek Ewa Nowa.`)).startsWith(first)).toBe(true);
  });
});
