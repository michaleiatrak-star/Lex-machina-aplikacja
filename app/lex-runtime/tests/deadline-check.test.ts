import { describe, expect, it } from "vitest";
import { deadlineEnd, deadlineFindings, deadlineWarning, isFreeDay, markWrongDeadlines, termsIn } from "../src/deadline-check.js";

const ASKED = "Jaki jest termin na wniesienie apelacji, gdy wyrok z uzasadnieniem doręczono pełnomocnikowi 2 grudnia 2026 r.?";
// The answer of a live turn (Grok, 2026-12-23), shortened.
const WRONG = [
  "Termin na apelację wynosi dwa tygodnie i upływa **17 grudnia 2026 r.** (czwartek).",
  "",
  "Dnia doręczenia (środa 2 grudnia 2026 r.) nie wlicza się. Początkiem terminu jest czwartek 3 grudnia 2026 r. Termin tygodniowy kończy się w czwartek **17 grudnia 2026 r.**",
  "",
  "Jeżeli sąd przedłużył termin sporządzenia uzasadnienia, termin wynosi trzy tygodnie. Przy takim zawiadomieniu ostatnim dniem byłby 24 grudnia 2026 r."
].join("\n");

describe("the last day of a deadline", () => {
  it("counts days, weeks and months and moves off free days", () => {
    expect(deadlineEnd("2026-12-02", { count: 2, unit: "tygodnie" }).end).toBe("2026-12-16");
    expect(deadlineEnd("2026-12-10", { count: 14, unit: "dni" })).toEqual({ nominal: "2026-12-24", end: "2026-12-28" });
    expect(deadlineEnd("2027-01-31", { count: 1, unit: "miesiace" })).toEqual({ nominal: "2027-02-28", end: "2027-03-01" });
    expect(isFreeDay("2024-12-24")).toBe(false);
    expect(isFreeDay("2025-12-24")).toBe(true);
    expect(isFreeDay("2026-06-04")).toBe(true);
  });

  it("reads the terms a text names", () => {
    expect(termsIn("w terminie dwutygodniowym albo trzech tygodni, 14 dni, siedmiodniowy, w terminie miesiąca, po kilku dniach")).toEqual([
      { count: 2, unit: "tygodnie" }, { count: 3, unit: "tygodnie" }, { count: 14, unit: "dni" }, { count: 7, unit: "dni" }, { count: 1, unit: "miesiace" }
    ]);
  });

  it("finds a week term ended a day late, in every place it is given", () => {
    const found = deadlineFindings(WRONG, ASKED);
    expect(found.map((item) => [item.written, item.correct])).toEqual([["2026-12-17", "2026-12-16"], ["2026-12-17", "2026-12-16"], ["2026-12-24", "2026-12-23"]]);
    const marked = markWrongDeadlines(WRONG, ASKED);
    expect(marked.split("\n")[0]).toBe("Termin na apelację wynosi dwa tygodnie i upływa **17 grudnia 2026 r.** ⚠️ [BŁĘDNIE POLICZONY TERMIN: powinno być 16 grudnia 2026 r. (środa)] (czwartek).");
    expect(deadlineWarning(found)).toContain("termin 2 tyg. od 2 grudnia 2026 r. (środa) kończy się 16 grudnia 2026 r. (środa), nie 17 grudnia 2026 r. (czwartek)");
  });

  it("finds an end left on a free day", () => {
    const answer = "Decyzję doręczono 11 grudnia 2026 r. Termin 14 dni upływa 25 grudnia 2026 r.";
    expect(deadlineFindings(answer).map((item) => item.correct)).toEqual(["2026-12-28"]);
  });

  it("leaves right answers and other dates alone", () => {
    for (const answer of [
      // Live answers of two other models to the same question.
      "Przy doręczeniu pełnomocnikowi **2 grudnia 2026 r.** termin upływa **16 grudnia 2026 r.** (włącznie). Jeśli wskazano termin trzytygodniowy, ostatnim dniem byłby **23 grudnia 2026 r.**; dwa tygodnie to zasada.",
      "Dwa tygodnie od doręczenia 2 grudnia 2026 r. Ostatnim dniem terminu był 16 grudnia 2026 r. Wyrok ogłoszono 20 listopada 2026 r. Stan na 23 grudnia 2026 r.",
      "Decyzję doręczono 11 grudnia 2026 r. Termin 14 dni upływa 28 grudnia 2026 r., bo 25 i 26 grudnia to święta.",
      "Umowa z terminem 14 dni wygasa 31 marca 2027 r. Pismo doręczono 2 grudnia 2026 r.",
      "Termin wynosi dwa tygodnie. Daty doręczenia nie podano."
    ]) expect(deadlineFindings(answer), answer).toEqual([]);
    expect(markWrongDeadlines("Termin upływa 16 grudnia 2026 r.", ASKED)).toBe("Termin upływa 16 grudnia 2026 r.");
  });
});
