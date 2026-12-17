import { describe, expect, it } from "vitest";
import { answersPleadingStep } from "../src/workflow-lane.js";

describe("a message beside the running pleading", () => {
  it("an analysis asked for without the letter is not the step's answer", () => {
    expect(answersPleadingStep("Porównaj obie odpowiedzi na pozew: wskaż sprzeczności. Nie pisz pisma, tylko analiza.")).toBe(false);
    expect(answersPleadingStep("Oceń dowody pozwanych, bez pisma.")).toBe(false);
  });

  it("step answers stay in the pipeline", () => {
    expect(answersPleadingStep("Odpowiedzi do CP-1a: A. tak B. nie")).toBe(true);
    expect(answersPleadingStep("Dodaj zarzut przedawnienia i przejdź dalej.")).toBe(true);
    expect(answersPleadingStep("tak")).toBe(true);
  });
});
