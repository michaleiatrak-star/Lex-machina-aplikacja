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
  it("a free day named to explain the shift is no wrong end (objection of 2026-12-26)", () => {
    const text = "Nakaz doręczono 12 grudnia 2026 r., termin wynosi dwa tygodnie.\n\nTermin do wniesienia sprzeciwu upływa 28 grudnia 2026 r., ponieważ 26 grudnia 2026 r. jest sobotą i dniem ustawowo wolnym od pracy, a 27 grudnia 2026 r. niedzielą.";
    expect(deadlineFindings(text)).toEqual([]);
    expect(deadlineFindings("Nakaz doręczono 12 grudnia 2026 r., termin wynosi dwa tygodnie i upływa 27 grudnia 2026 r.")).toHaveLength(1);
  });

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

  // Live test 2026-12-23 (ChatGPT): both answers went out without a warning.
  it("finds a last day many days off where the paragraph names one term and one day of service", () => {
    const answer = "Może wnieść odwołanie do **14 stycznia 2027 r.** — termin wynosi 21 dni od doręczenia wypowiedzenia (**art. 264 § 1 KP (Dz.U. 2026 poz. 1245)** ✅ [VER: https://x, 2026-11-19]). Liczę przy założeniu, że pismo doręczono 14 grudnia 2026 r.; sam dzień doręczenia nie wchodzi do biegu terminu.";
    expect(deadlineFindings(answer).map((item) => [item.written, item.correct])).toEqual([["2027-01-14", "2027-01-04"]]);
    expect(markWrongDeadlines(answer)).toContain("**14 stycznia 2027 r.** ⚠️ [BŁĘDNIE POLICZONY TERMIN: powinno być 4 stycznia 2027 r. (poniedziałek)]");
    expect(deadlineFindings(answer.replace("14 stycznia", "4 stycznia"))).toEqual([]);
  });

  it("finds a contract ended in another month than its notice period gives", () => {
    const answer = "Umowa rozwiąże się **31 marca 2027 r.**, a odwołanie do sądu pracy można wnieść do **4 stycznia 2027 r.** — przy założeniu, że wypowiedzenie doręczono 14 grudnia 2026 r.\n\nPrzy zatrudnieniu od 1 marca 2025 r. okres wypowiedzenia wynosi **miesiąc**, bo staż przekraczał sześć miesięcy, ale nie trzy lata (art. 36 § 1 KP).";
    const found = deadlineFindings(answer);
    expect(found.map((item) => [item.written, item.correct])).toEqual([["2027-03-31", "2027-01-31"]]);
    expect(deadlineWarning(found)).toContain("okres wypowiedzenia 1 mies. od 14 grudnia 2026 r. (poniedziałek) kończy się 31 stycznia 2027 r.");
    expect(deadlineFindings(answer.replace("31 marca 2027", "31 stycznia 2027"))).toEqual([]);
  });

  it("leaves right answers and other dates alone", () => {
    for (const answer of [
      "Ewa ma **trzymiesięczny okres wypowiedzenia**. Umowa o pracę rozwiąże się **31 marca 2027 r.**, przy założeniu, że wypowiedzenie wręczono 14 grudnia 2026 r.",
      "Odwołanie wnosi się w terminie 21 dni od doręczenia (14 grudnia 2026 r.), a umowa o pracę trwa do 31 marca 2027 r.",
      "Okres wypowiedzenia wynosi 3 miesiące; pracodawca może go skrócić do miesiąca, wtedy umowa o pracę rozwiąże się 31 stycznia 2027 r. Wypowiedzenie wręczono 14 grudnia 2026 r.",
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

describe("another country's law", () => {
  it("is not counted by the Polish rules", () => {
    const before = process.env.LEX_JURISDICTION_COUNTRY;
    try {
      delete process.env.LEX_JURISDICTION_COUNTRY;
      expect(deadlineFindings(WRONG, ASKED).length).toBeGreaterThan(0);
      process.env.LEX_JURISDICTION_COUNTRY = "RW";
      expect(deadlineFindings(WRONG, ASKED)).toEqual([]);
      // Rwanda, 30 days from Monday 2 November 2026: working days end on 14 December, calendar days on 2 December; both are right.
      const said = (day: string) => deadlineFindings(`Wyrok doręczono 2 listopada 2026 r., a termin 30 dni na apelację upływa ${day} grudnia 2026 r.`);
      expect(said("14")).toEqual([]);
      expect(said("2")).toEqual([]);
      expect(said("15")).toEqual([expect.objectContaining({ correct: "2026-12-14" })]);
      expect(deadlineWarning(said("15"))).toContain("Law n° 22/2018, art. 275-276");
    } finally {
      if (before === undefined) delete process.env.LEX_JURISDICTION_COUNTRY;
      else process.env.LEX_JURISDICTION_COUNTRY = before;
    }
  });
});

describe("several events in one answer (live contract and pleading, 2026-12-25)", () => {
  const EVENTS = [
    "Oddanie nastąpiło, dzieło odebrano 14 kwietnia 2025 r. Zapłata: 60 dni albo 90 dni.",
    "Skutek dla dat (fakturę doręczono 15 kwietnia 2025 r.):"
  ].join("\n");
  it("does not count a term from the other event", () => {
    expect(deadlineFindings(`${EVENTS}\n60 dni upłynęło 14 czerwca 2025 r. (sobota, więc termin mógł przesunąć się na 16 czerwca), a 90 dni 14 lipca 2025 r.`)).toEqual([]);
  });
  it("still finds a day off in the term of its own event", () => {
    expect(deadlineFindings(`${EVENTS}\n90 dni upływa 15 lipca 2025 r.`)).toEqual([expect.objectContaining({ base: "2025-04-15", correct: "2025-07-14" })]);
    expect(deadlineFindings(`${EVENTS}\n60 dni upływa 14 czerwca 2025 r.`)).toEqual([expect.objectContaining({ base: "2025-04-15", correct: "2025-06-16" })]);
  });
  it("takes a day interest runs from for no end of a term", () => {
    expect(deadlineFindings("Wezwanie doręczono 30 czerwca 2025 r., termin 14 dni. Powód wnosi o odsetki do dnia 14 lipca 2025 r. oraz odsetki od kwoty 122 040 zł od dnia 15 lipca 2025 r.")).toEqual([]);
  });
  it("takes the end of a stated range of days for no end of a term", () => {
    const served = "Fakturę doręczono 16 grudnia 2026 r., termin zapłaty wynosi 14 dni od doręczenia.\n\n";
    expect(deadlineFindings(`${served}Stopa odsetek od dnia 1 lipca do dnia 31 grudnia 2026 r. wynosi 13,75%.`)).toEqual([]);
    expect(deadlineFindings(`${served}Termin zapłaty upływa 31 grudnia 2026 r.`)).toEqual([expect.objectContaining({ correct: "2026-12-30" })]);
    expect(deadlineFindings(`${served}Termin zapłaty biegnie od 17 grudnia 2026 r. do dnia 31 grudnia 2026 r.`)).toEqual([expect.objectContaining({ correct: "2026-12-30" })]);
  });
});
