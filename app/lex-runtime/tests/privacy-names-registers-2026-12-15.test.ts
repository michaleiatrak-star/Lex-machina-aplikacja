import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CompositeRecognizer, LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";
import { samePerson } from "../src/privacy/person-identity.js";
import { LocalPersonMorphology, type PersonEntity } from "../src/privacy/person-morphology.js";
import { LocalPolishPseudonymizer, PseudonymizationVault, placeCase, roleGender, sealResidualValues } from "../src/privacy/pseudonymizer.js";
import { restoreWithReport } from "../src/privacy/restoration-report.js";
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

describe("a place token without a case", () => {
  it("takes the case its preposition requires, never for a person", () => {
    expect(placeCase("zamieszkały w ")).toBe("LOC");
    expect(placeCase("przeprowadził się do ")).toBe("GEN");
    expect(placeCase("koło ")).toBe("GEN");
    expect(placeCase("pojechał na ")).toBeUndefined();
  });
});

const fullStack = Boolean(process.env.LEX_NER_PYTHON && process.env.STANZA_RESOURCES_DIR);
describe.skipIf(!fullStack)("full local stack: registers, foreigners, spouses", () => {
  const run = async (text: string) => {
    const vault = new PseudonymizationVault();
    const recognizer = new CompositeRecognizer([new LocalStanzaNamedEntityRecognizer(), new LocalGazetteerRecognizer()]);
    const out = await new LocalPolishPseudonymizer(vault, recognizer, new LocalPersonMorphology()).pseudonymize(text);
    return { text: out.text, findings: out.findings, persons: [...new Set(out.text.match(/\[PII:PERSON:\d{4}\]/gu) ?? [])], vault };
  };
  it("keeps the seats of prosecutors, courts and offices readable, also towns named like surnames", async () => {
    const text =
      "Zawiadomienie złożono do Prokuratury Rejonowej Katowice-Zachód w Katowicach. Prokuratura Rejonowa w Pszczynie, Sąd Rejonowy w Kole " +
      "i Prokuratura Rejonowa w Bochni przesłuchały świadka Jana Kowalskiego. Komenda Miejska Policji w Rybniku.";
    const out = await run(text);
    expect(out.persons).toHaveLength(1);
    for (const seat of ["Katowice-Zachód w Katowicach", "w Pszczynie", "w Kole", "w Bochni", "w Rybniku"]) expect(out.text).toContain(seat);
  }, 300_000);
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
  it("masks a home town outside TERYT and puts every place back in its case (Poufnik test, E5/R5)", async () => {
    const lwow = "Prokuratura Rejonowa w Lwowie wszczęła postępowanie. Świadek zamieszkały w Lwowie przy ul. Długiej 5 zeznał. Spotkanie odbyło się w Lwowie.";
    const out = await run(lwow);
    expect(out.text).toMatch(/^Prokuratura Rejonowa w Lwowie /u);
    expect(out.text).toMatch(/zamieszkały w \[PII:ADDRESS:\d{4}\]/u);
    expect(sealResidualValues(lwow, out.text, out.findings).text).not.toMatch(/odbyło się w Lwowie/u);
    const tarnow = "Świadek zamieszkały w Tarnowie przy ul. Długiej 5 zeznał. Pozwany przyjechał do Tarnowa.";
    const masked = await run(tarnow);
    expect(masked.vault.deanonymize(masked.text)).toBe(tarnow);
    expect(restoreWithReport(masked.text, masked.vault).restorations.every((item) => item.status === "ok")).toBe(true);
    expect((await run("Pozwany zamieszkały w Stanach Zjednoczonych i w Polsce.")).text).not.toMatch(/PII:ADDRESS/u);
  }, 300_000);
});

describe("other countries' name lists and the person's country (2026-12-15)", () => {
  it("passes the words naming the origin or residence to the morphology", async () => {
    const { originContext } = await import("../src/privacy/pseudonymizer.js");
    expect(originContext("Jean Murphy, obywatelka Irlandii, wniosła pozew.", "Jean Murphy")).toContain("Irlandii");
    expect(originContext("Jan Kowalski wniósł pozew.", "Jan Kowalski")).toBeUndefined();
  });

  it.runIf(fullStack)("reads the sex from the country's list and declines foreign names by the PWN norm", async () => {
    const morphology = new LocalPersonMorphology();
    const [jeanIe, jeanFr, kelli, toomas, navratilova, ineza] = await morphology.analyze(
      ["Jean Murphy", "Jean Murphy", "Kelli Saar", "Toomasa Kaska", "Eva Navrátilová", "Inezy Uwase"],
      [
        { contextHint: ", obywatelka Irlandii, zamieszkała w Dublinie" },
        { contextHint: ", obywatel Francji" },
        undefined, undefined, undefined, undefined
      ]
    );
    expect(jeanIe?.gender).toBe("f");
    expect(jeanFr?.gender).toBe("m1");
    expect(kelli?.canonical).toBe("Kelli Saar");
    expect(toomas?.canonical).toBe("Toomas Kask");
    expect(navratilova?.forms.GEN.text).toBe("Evy Navrátilovej");
    expect(ineza?.canonical).toBe("Ineza Uwase");
    expect(ineza?.gender).toBe("f");
    morphology.close();
  }, 120_000);

  it.runIf(fullStack)("knows Finnish and Hungarian given names with their sex (DVV, Belügyminisztérium)", async () => {
    const morphology = new LocalPersonMorphology();
    const [tuula, juha, zsofia] = await morphology.analyze(
      ["Tuula Korhonen", "Juha Virtanen", "Zsófia Lőrincz"],
      [{ contextHint: ", obywatelka Finlandii" }, { contextHint: ", obywatel Finlandii" }, { contextHint: ", obywatelka Węgier" }]
    );
    expect(tuula?.gender).toBe("f");
    expect(juha?.gender).toBe("m1");
    expect(zsofia?.gender).toBe("f");
    morphology.close();
  }, 120_000);
});

describe("country of a person from the place named after a residence cue", () => {
  const privacy = fileURLToPath(new URL("../../privacy/", import.meta.url));
  const country = (context: string) =>
    execFileSync(process.env.LEX_NER_PYTHON ?? "python3", ["-c", "import sys; from person_country import person_country; print(person_country(sys.argv[1], None))", context], { cwd: privacy, encoding: "utf-8" }).trim();

  it("reads a small municipality from the official register (Statistik Austria), not only GeoNames", () => {
    expect(country(", zamieszkała w Aflenz")).toBe("AT");
  });

  it("reads an Estonian village from the EHAK register (Maa- ja Ruumiamet)", () => {
    expect(country(", zamieszkała w Andineeme")).toBe("EE");
  });

  it("keeps a Polish town Polish when a small foreign village has its name (Lipno)", () => {
    expect(country(", zamieszkały w Lipno")).toBe("None");
    expect(country(", zamieszkały w Berlin")).toBe("DE");
  });
});
