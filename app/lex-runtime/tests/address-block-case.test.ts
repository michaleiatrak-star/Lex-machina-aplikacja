import { describe, expect, it } from "vitest";
import { nominativeAddressBlocks, PseudonymizationVault } from "../src/privacy/pseudonymizer.js";
import { PERSON_CASES, type PersonEntity } from "../src/privacy/person-morphology.js";
import { restoreWithReport } from "../src/privacy/restoration-report.js";
import { ordersStagedSkill } from "../src/workflow-lane.js";

const vault = new PseudonymizationVault();
const nominative = "ul. Próbna 1, Warszawa";
const locative = "ul. Próbnej 1, Warszawie";
const token = vault.getOrCreate("ADDRESS", nominative, {
  canonical: nominative,
  gender: "f",
  genderAlternatives: [],
  status: "ok",
  warnings: [],
  forms: Object.fromEntries(
    PERSON_CASES.map((item) => [item, { text: item === "LOC" ? locative : nominative, source: "sgjp", confidence: 1 }])
  )
} as unknown as PersonEntity);
const loc = token.replace("]", "|LOC]");

describe("address in a letter's header", () => {
  it("alone in its line or after its label: the nominative, whatever case the model wrote", () => {
    for (const text of [`Jan Testowy  \n${loc}\n\nWezwanie`, `**${loc}**, 00-001`, `- ${loc}<br>`, `Adres do doręczeń: ${loc}`]) {
      expect(restoreWithReport(text, vault).text).toBe(text.replace(loc, nominative));
    }
  });

  it("in a sentence, or after a preposition closing the line before: the model's case stays", () => {
    for (const text of [`Zamieszkały przy ${loc}.`, `lokal położony przy\n${loc}`, `Pod adresem ${loc} nikt nie mieszka.`]) {
      expect(restoreWithReport(text, vault).text).toBe(text.replace(loc, locative));
    }
  });

  it("works for the aliases of a case's documents and leaves other symbols alone", () => {
    expect(nominativeAddressBlocks("[LMPII:D01:PERSON:0001|GEN], [LMPII:D01:ADDRESS:0001|LOC]")).toBe(
      "[LMPII:D01:PERSON:0001|GEN], [LMPII:D01:ADDRESS:0001|NOM]"
    );
  });
});

describe("staged work ordered by the message", () => {
  it("a guide question with a court word orders no court analysis", () => {
    expect(ordersStagedSkill("Dostałem nakaz zapłaty z sądu i nie wiem, co robić.", "analiza-sadowa-v6")).toBe(false);
    expect(ordersStagedSkill("Przeprowadź analizę sądową tej sprawy.", "analiza-sadowa-v6")).toBe(true);
  });
});
