import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { detectIdentifiers } from "../src/privacy/identifiers.js";
import { LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";
import { LocalPersonMorphology } from "../src/privacy/person-morphology.js";
import { LocalPolishPseudonymizer, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { registryKeys } from "../src/privacy/registry-enrichment.js";

const morphology = new LocalPersonMorphology();
const morfeusz = (() => {
  try {
    execFileSync(process.env.LEX_NER_PYTHON ?? "python3", ["-c", "import morfeusz2"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("anonymization of a contract case (invented data, 2026-12-24)", () => {
  it("masks a NIP after its label also when its check digit is wrong, without asking the registers", () => {
    for (const text of ["KRS 0000918273, NIP 7792518346, reprezentowaną", "NIP: 779-251-83-46.", "NIP nr PL7792518346", "NIP UE: PL 7792518346"]) {
      expect(detectIdentifiers(text).filter((span) => span.kind === "NIP"), text).toHaveLength(1);
      expect(registryKeys(text).filter((key) => key.source === "nip"), text).toEqual([]);
    }
    // Ten digits with no label and a wrong check digit are no NIP.
    expect(detectIdentifiers("numer zamówienia 7792518346").filter((span) => span.kind === "NIP")).toEqual([]);
  });

  it.skipIf(!morfeusz)("gives a firm's name in another case the same symbol, whichever form came first", async () => {
    const vault = new PseudonymizationVault();
    const pseudonymizer = new LocalPolishPseudonymizer(vault, undefined, morphology);
    const note = await pseudonymizer.pseudonymize("Nota obciąża Stolarnię Jarzębina sp. z o.o. karą umowną.");
    const contract = await pseudonymizer.pseudonymize("Stolarnia Jarzębina sp. z o.o. z siedzibą w Gnieźnie.");
    const token = /\[PII:FIRM:\d{4}\]/u.exec(contract.text)![0];
    expect(note.text).toContain(token);
    expect(vault.restore(token, null).text).toBe("Stolarnia Jarzębina");
    expect(vault.entity(token)).toMatchObject({ type: "organization", legalForm: "sp. z o.o." });
    const other = await pseudonymizer.pseudonymize("Stolarnia Kalina sp. z o.o. z siedzibą w Gnieźnie.");
    expect(other.text).not.toContain(token);
  });

  it.skipIf(!morfeusz)("declines the common noun and its adjectives, never the firm's own name", async () => {
    const names = ["Przedsiębiorstwem Transportowym Wir", "Zakładów Mięsnych Kania", "Zakładem Usług Leśnych Bór", "Biurowe Przestrzenie Sowa", "Zielonego Lasu", "Hotelu Bank", "GRUPĄ BUDOWLANĄ OMEGA"];
    expect((await morphology.analyzeFirms(names)).map((entity) => entity?.canonical)).toEqual([
      "Przedsiębiorstwo Transportowe Wir", "Zakłady Mięsne Kania", "Zakład Usług Leśnych Bór", "Biurowe Przestrzenie Sowa", "Zielony Las", "Hotel Bank", "GRUPA BUDOWLANA OMEGA"
    ]);
    expect(await morphology.analyzeFirms(["Mostbud", "Jan Nowak Transport"])).toEqual([null, null]);
  });

  it.skipIf(!morfeusz)("finds the nominative of a surname outside the dictionaries from its case form", async () => {
    const forms = ["Grzegorza Brzęczyszczykiewicza", "Grzegorzem Brzęczyszczykiewiczem", "Adamowi Zgrzytukowi", "Annę Brzdękotę", "Michała Wiatrak"];
    expect((await morphology.analyze(forms)).map((entity) => entity?.canonical)).toEqual([
      "Grzegorz Brzęczyszczykiewicz", "Grzegorz Brzęczyszczykiewicz", "Adam Zgrzytuk", "Anna Brzdękota", "Michał Wiatrak"
    ]);
  });

  it.skipIf(!morfeusz)("finds the nominative of a surname declined as an adjective", async () => {
    const forms = ["Janem Przykładowym", "Janowi Testowemu", "Jana Testowego", "Anny Testowej", "Igorem Maksym"];
    const read = await morphology.analyze(forms);
    expect(read.map((entity) => entity?.canonical)).toEqual(["Jan Przykładowy", "Jan Testowy", "Jan Testowy", "Anna Testowa", "Igor Maksym"]);
    expect(read[0]?.forms.GEN.text).toBe("Jana Przykładowego");
  });

  it.skipIf(!morfeusz)("knows a person addressed by the given name alone, unless two persons have it", async () => {
    const named = (values: string[]) => ({
      recognize: async (text: string) => values.filter((value) => text.includes(value)).map((value) => ({
        start: text.indexOf(value), end: text.indexOf(value) + value.length, kind: "PERSON" as const, value, confidence: 0.9, source: "AUTO" as const
      }))
    });
    const vault = new PseudonymizationVault();
    const pseudonymizer = new LocalPolishPseudonymizer(vault, named(["Oksana Kravchuk", "Oksano", "Oksana Melnyk", "Oksanie"]), morphology);
    expect((await pseudonymizer.pseudonymize("Odbiór potwierdziła Oksana Kravchuk.")).text).toContain("[PII:PERSON:0001]");
    expect((await pseudonymizer.pseudonymize("Pani Oksano, proszę o termin.")).text).toBe("Pani [PII:PERSON:0001], proszę o termin.");
    // Without the form of address the given name alone may be someone else (a child of the same name).
    expect((await pseudonymizer.pseudonymize("Prezent dla Oksanie wręczono.")).text).not.toContain("[PII:PERSON:0001]");
    await pseudonymizer.pseudonymize("Umowę podpisała Oksana Melnyk.");
    expect((await pseudonymizer.pseudonymize("Szanowna Pani Oksano!")).text).not.toMatch(/PERSON:000[13]\]/u);
  });

  it("does not take the header word of an e-mail for a person", async () => {
    const text = "Od: Bogumił Cichy. Do: Oksana Kravchuk.";
    const recognizer = {
      recognize: async () => ["Od", "Bogumił Cichy", "Oksana Kravchuk"].map((value) => ({
        start: text.indexOf(value), end: text.indexOf(value) + value.length, kind: "PERSON" as const, value, confidence: 0.9, source: "AUTO" as const
      }))
    };
    const result = await new LocalPolishPseudonymizer(new PseudonymizationVault(), recognizer).pseudonymize(text);
    expect(result.text).toMatch(/^Od: \[PII:PERSON:0001\]\. Do: \[PII:PERSON:0002\]\.$/u);
  });

  // Pleading test 2026-12-25: the model read "w [PII:ADDRESS] stanowiska pracy", without their number.
  it.skipIf(!morfeusz)("leaves the number after a town whose street has its own house number", async () => {
    const pseudonymizer = new LocalPolishPseudonymizer(new PseudonymizationVault(), new LocalGazetteerRecognizer(), morphology);
    expect((await pseudonymizer.pseudonymize("Montaż w biurze przy ul. Chłodnej 14 w Poznaniu 24 stanowisk pracy.")).text).toMatch(/w \[PII:ADDRESS:\d{4}\] 24 stanowisk pracy/u);
    expect((await pseudonymizer.pseudonymize("Pozwany zamieszkały w Dąbrowie 24 nie stawił się.")).text).toMatch(/zamieszkały w \[PII:ADDRESS:\d{4}\] nie stawił/u);
  });
});
