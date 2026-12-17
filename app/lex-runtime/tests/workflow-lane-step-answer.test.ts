import { describe, expect, it } from "vitest";
import { answersPleadingStep, asksForOtherTask } from "../src/workflow-lane.js";

describe("a message beside the running pleading", () => {
  it("an analysis asked for without the letter is not the step's answer", () => {
    expect(answersPleadingStep("Porównaj obie odpowiedzi na pozew: wskaż sprzeczności. Nie pisz pisma, tylko analiza.")).toBe(false);
    expect(answersPleadingStep("Oceń dowody pozwanych, bez pisma.")).toBe(false);
  });

  it("a task of its own is answered beside the pleading", () => {
    expect(answersPleadingStep("Znajdź orzecznictwo Sądu Najwyższego dotyczące odpowiedzialności adwokata za błąd w sprawie.")).toBe(false);
    expect(answersPleadingStep("Zbuduj chronologię sprawy na podstawie dołączonych dokumentów.")).toBe(false);
    expect(answersPleadingStep("Przygotuj raport dla klienta o stanie sprawy.")).toBe(false);
    expect(answersPleadingStep("Przygotuj krótki wniosek o doręczenie odpisu protokołu rozprawy.")).toBe(false);
    expect(answersPleadingStep("Oceń siłę dowodów złożonych przez pozwanych w obu odpowiedziach na pozew.")).toBe(false);
  });

  it("a report or a chronology asked for is another task than the pleading", () => {
    expect(asksForOtherTask("Przygotuj raport sytuacyjny tej sprawy.")).toBe(true);
    expect(asksForOtherTask("Zbuduj chronologię sprawy.")).toBe(true);
    expect(asksForOtherTask("Przygotuj replikę na obie odpowiedzi na pozew.")).toBe(false);
    expect(asksForOtherTask("Tak, kontynuuj.")).toBe(false);
    expect(asksForOtherTask("Przeprowadź analizę sądową sprawy na podstawie dołączonych akt.")).toBe(true);
    expect(asksForOtherTask("Wykonaj kolejny etap.")).toBe(false);
    expect(asksForOtherTask("Przejdź dalej")).toBe(false);
  });

  it("drafting the pleading itself stays in the pipeline", () => {
    expect(answersPleadingStep("Przygotuj replikę na obie odpowiedzi na pozew.")).toBe(true);
    expect(answersPleadingStep("Napisz projekt pisma z uwzględnieniem nowych dowodów.")).toBe(true);
  });

  it("step answers stay in the pipeline", () => {
    expect(answersPleadingStep("Odpowiedzi do CP-1a: A. tak B. nie")).toBe(true);
    expect(answersPleadingStep("Dodaj zarzut przedawnienia i przejdź dalej.")).toBe(true);
    expect(answersPleadingStep("tak")).toBe(true);
  });
});
