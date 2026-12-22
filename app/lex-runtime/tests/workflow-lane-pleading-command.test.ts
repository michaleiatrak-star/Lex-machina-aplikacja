import { describe, expect, it } from "vitest";
import { answersPleadingStep, asksForOtherTask, mentionsTheLetter } from "../src/workflow-lane.js";

describe("a command about the running pleading's own step (replica 2026-12-22)", () => {
  it.each([
    "Wykonaj rundę 2 recenzji wersji 5. Na pozostałe pytania: brak danych.",
    "Przeprowadź drugą recenzję pisma",
    "Zrób niezależną recenzję",
    "Wykonaj audyt końcowy pisma",
    "Przeprowadź atak na projekt"
  ])("%s stays in the pleading", (message) => {
    expect(asksForOtherTask(message)).toBe(false);
    expect(answersPleadingStep(message)).toBe(true);
  });

  it.each(["Przygotuj raport sytuacyjny", "Zrób recenzję umowy najmu", "Zrób recenzję wersji 2 umowy", "Przeprowadź audyt umowy", "Znajdź orzecznictwo SN o karze umownej", "Zbuduj chronologię sprawy"])("%s is a task of its own", (message) => {
    expect(asksForOtherTask(message)).toBe(true);
  });

  it("a question about the letter gets the stored draft, one about the law does not", () => {
    expect(mentionsTheLetter("Czy w wersji 5 powołujemy art. 415 KC?")).toBe(true);
    expect(mentionsTheLetter("Co jest w petitum naszego pisma?")).toBe(true);
    expect(mentionsTheLetter("Jaki jest termin na zażalenie?")).toBe(false);
  });
});
