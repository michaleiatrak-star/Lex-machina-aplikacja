import path from "node:path";
import { expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { resolveAdditionalSkills } from "../src/skill-selection.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const workflow = (question: string) =>
  resolveAdditionalSkills(registry, question, "dr-03-prawo-karne-wykroczenia-egzekucja", true, []).workflowExecutionSkill;

// Live test 2026-12-23 (ChatGPT, Gemini): the answer was an inventory of files that were not there.
it("a classification asked for with the facts in the message is answered, not analysed in nine steps", () => {
  expect(workflow("Zmyślona sprawa. Oskarżony w nocy wybił szybę w zamkniętym sklepie (szkoda 900 zł), wszedł i zabrał telefon wart 650 zł. Był 4 lata temu skazany za kradzież, karę 8 miesięcy pozbawienia wolności odbył w całości i wyszedł 3 lata temu. Jaka kwalifikacja prawna i jakie zagrożenie karą? Uwzględnij zbieg i recydywę. Odpowiedz zwięźle.")).toBe("analizator-przepisow-v2");
  expect(workflow("Oskarżony pobił sąsiada. Co mu grozi?")).toBe("analizator-przepisow-v2");
  expect(workflow("Przeprowadź analizę sądową tej sprawy.")).toBe("analiza-sadowa-v6");
});
