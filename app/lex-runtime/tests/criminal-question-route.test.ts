import { expect, it } from "vitest";
import { lawQuestionFirst } from "../src/task-routing.js";

const court = { source: "ROUTER" as const, primary: "analiza-sadowa-v6", then: null, reason: "akta" };
const routed = (question: string) => lawQuestionFirst(court, question, [], () => true)?.primary;

// Live test 2026-12-23: the answer was an inventory of files that were not there.
it("a classification asked for with the facts in the message is answered, not analysed in nine steps", () => {
  expect(routed("Oskarżony wybił szybę w sklepie i zabrał telefon. Jaka kwalifikacja prawna i jakie zagrożenie karą? Odpowiedz zwięźle.")).toBe("analizator-przepisow-v2");
  expect(routed("Co mu grozi za groźby karalne?")).toBe("analizator-przepisow-v2");
  expect(routed("Przeprowadź analizę sądową tej sprawy.")).toBe("analiza-sadowa-v6");
});
