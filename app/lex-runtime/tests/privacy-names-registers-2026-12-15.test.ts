import { describe, expect, it } from "vitest";
import { CompositeRecognizer, LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";
import { samePerson } from "../src/privacy/person-identity.js";
import { LocalPersonMorphology, type PersonEntity } from "../src/privacy/person-morphology.js";
import { LocalPolishPseudonymizer, PseudonymizationVault, roleGender, sealResidualValues } from "../src/privacy/pseudonymizer.js";
import { LocalStanzaNamedEntityRecognizer } from "../src/privacy/stanza-ner.js";
import { surnameMentions } from "../src/privacy/surname-propagation.js";

// Test of 2026-12-15 on names from the PESEL registers, outside them and of foreigners, and on TERYT towns.

const CASES = ["NOM", "GEN", "DAT", "ACC", "INS", "LOC", "VOC"] as const;
function person(canonical: string, gender: "m1" | "f", forms: Partial<Record<(typeof CASES)[number], string>>): PersonEntity {
  return {
    canonical,
    gender,
    genderAlternatives: [],
    status: "ok",
    warnings: [],
    forms: Object.fromEntries(CASES.map((grammaticalCase) => [grammaticalCase, { text: forms[grammaticalCase] ?? canonical, source: "test", confidence: 1 }])) as PersonEntity["forms"]
  };
}

describe("one foreign person in its case forms", () => {
  const kim = person("Minho Kim", "m1", {});
  it("joins a short surname with a case ending, also when the morphology does not decline it", () => {
    expect(samePerson("Minho Kima", undefined, [kim])?.entity).toBe(kim);
    expect(samePerson("Minho Kimowi", undefined, [kim])?.entity).toBe(kim);
  });
  it("marks a given name changed on both sides for the user", () => {
    expect(samePerson("Minha Kimem", undefined, [kim])?.uncertain).toMatch(/inna forma odmiany/u);
  });
  it("keeps Jan Nowak and Jana Nowak (his wife) apart", () => {
    const jan = person("Jan Nowak", "m1", { GEN: "Jana Nowaka", LOC: "Janie Nowaku" });
    expect(samePerson("Jana Nowak", undefined, [jan])).toBeNull();
    expect(samePerson("Jana Nowaka", undefined, [jan])?.entity).toBe(jan);
  });
});

describe("a lone surname of a person read twice", () => {
  it("is the person, though an oblique mention was read as a woman of its own", () => {
    const man = person("Bogumił Zgrzytuk", "m1", { GEN: "Bogumiła Zgrzytuka", DAT: "Bogumiłowi Zgrzytukowi" });
    const misread = person("Bogumiła Zgrzytuka", "f", { GEN: "Bogumiły Zgrzytuki" });
    const text = "Pozwany zaprzecza twierdzeniom Zgrzytuka.";
    const found = surnameMentions(text, [man, misread], () => false);
    expect(found.map((item) => [item.value, item.entity.canonical])).toEqual([["Zgrzytuka", "Bogumił Zgrzytuk"]]);
  });
  it("keeps the capitals of a compound surname", () => {
    const rashid = person("Mohammed Al-Rashid", "m1", { GEN: "Mohammeda Al-Rashida" });
    expect(surnameMentions("Twierdzenia Al-Rashida są sprzeczne.", [rashid], () => false).map((item) => item.value)).toEqual(["Al-Rashida"]);
  });
});

describe("gender from the context", () => {
  it("reads a procedural role before the name and the verb after it, never kinship or the genitive", () => {
    expect(roleGender("Powódka Juneyoung Park wniosła pozew.", "Juneyoung Park")).toBe("f");
    expect(roleGender("Minho Kim złożył wniosek.", "Minho Kim")).toBe("m1");
    expect(roleGender("Jan Kowalski i Anna Nowak wnieśli pozew.", "Anna Nowak")).toBeUndefined();
    expect(roleGender("Pełnomocnik Walentyny Czoskiej złożył replikę.", "Walentyny Czoskiej")).toBeUndefined();
    expect(roleGender("Żona Jana Kowalskiego zeznała.", "Jana Kowalskiego")).toBeUndefined();
    expect(roleGender("Powódka Anna Kim wniósł.", "Anna Kim")).toBeUndefined();
  });
});

describe("a town of an address that also seats an institution", () => {
  it("is sealed in free text but not in the name of a court or prosecutor's office", () => {
    const original = "Prokuratura Rejonowa w Tarnowie wszczęła postępowanie. Świadek zamieszkały w Tarnowie zeznał. Sąd Okręgowy w Tarnowie.";
    const start = original.indexOf("Tarnowie zeznał");
    const protectedText = original.slice(0, start) + "[PII:ADDRESS:0001]" + original.slice(start + "Tarnowie".length);
    const sealed = sealResidualValues(original, protectedText, [{ start, end: start + "Tarnowie".length, token: "[PII:ADDRESS:0001]" }]);
    expect(sealed.text).toBe("Prokuratura Rejonowa w Tarnowie wszczęła postępowanie. Świadek zamieszkały w [PII:ADDRESS:0001] zeznał. Sąd Okręgowy w Tarnowie.");
  });
});

const fullStack = Boolean(process.env.LEX_NER_PYTHON && process.env.STANZA_RESOURCES_DIR);
describe.skipIf(!fullStack)("full local stack: registers, foreigners, spouses", () => {
  const run = async (text: string) => {
    const vault = new PseudonymizationVault();
    const recognizer = new CompositeRecognizer([new LocalStanzaNamedEntityRecognizer(), new LocalGazetteerRecognizer()]);
    const out = await new LocalPolishPseudonymizer(vault, recognizer, new LocalPersonMorphology()).pseudonymize(text);
    return { text: out.text, persons: [...new Set(out.text.match(/\[PII:PERSON:\d{4}\]/gu) ?? [])], vault };
  };
  it("one token for a surname outside PESEL in all its forms and alone", async () => {
    const out = await run("Powód Bogumił Zgrzytuk wniósł pozew. Pełnomocnik Bogumiła Zgrzytuka złożył replikę. Pozwany zaprzecza twierdzeniom Zgrzytuka.");
    expect(out.persons).toHaveLength(1);
  }, 300_000);
  it("one token for a foreigner, two for spouses, a woman's foreign name not declined", async () => {
    expect((await run("Powód Minho Kim wniósł pozew. Pełnomocnik Minho Kima złożył replikę. Doręczono Minho Kimowi.")).persons).toHaveLength(1);
    expect((await run("Powód Jan Nowak i jego żona Jana Nowak wnieśli pozew.")).persons).toHaveLength(2);
    const park = await run("Powódka Juneyoung Park wniosła pozew.");
    expect(park.vault.restore(park.persons[0]!, "GEN").text).toBe("Juneyoung Park");
  }, 300_000);
});
