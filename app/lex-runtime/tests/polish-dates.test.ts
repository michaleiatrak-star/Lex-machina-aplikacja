import { describe, expect, it } from "vitest";
import { datesIn, firstWordDate, isoDate } from "../src/polish-dates.js";
import { polishDate } from "../src/case-law-sync.js";
import { isoDates } from "../src/supervised-content.js";
import { polishDateToIso } from "../src/event-date-check.js";
import { futureDate } from "../src/core-law-footnotes.js";
import { datesIn as caseDates } from "../src/case-register.js";

describe("polish dates: one parser for every module", () => {
  it("checks the calendar", () => {
    expect(isoDate(2024, 2, 29)).toBe("2024-02-29");
    expect(isoDate(2023, 2, 29)).toBeNull();
    expect(isoDate(2025, 4, 31)).toBeNull();
  });

  it("reads month words with or without diacritics and at a capital", () => {
    expect(firstWordDate("z dnia 16 czerwca 2005 r.")).toBe("2005-06-16");
    expect(firstWordDate("dnia 3 wrzesnia 2021 r.")).toBe("2021-09-03");
    expect(firstWordDate("Warszawa, 7 Pazdziernika 2020")).toBe("2020-10-07");
    expect(firstWordDate("31 lutego 2020 r., 2 marca 2020 r.")).toBe("2020-03-02");
  });

  it("lists every form in the order written", () => {
    expect(datesIn("Umowa z 15.03.2025, aneks 2025-04-01, wypowiedzenie 3 maja 2025 r.")).toEqual(["2025-03-15", "2025-04-01", "2025-05-03"]);
    expect(datesIn("kwota 12.50.2025 i 31.02.2025")).toEqual([]);
  });

  it("is what the former parsers now return", () => {
    expect(polishDate("wyrok z dnia 1 wrzesnia 2010 r.")).toBe("2010-09-01");
    expect([...isoDates("31.04.2024 i 30.04.2024")]).toEqual(["2024-04-30"]);
    expect(polishDateToIso("1 października 2023")).toBe("2023-10-01");
    expect(polishDateToIso("1 pazdziernika 2023")).toBe("2023-10-01");
    expect(futureDate("Zmiana wejdzie w życie z dniem 30 lutego 2027 r.")).toBeNull();
    expect(futureDate("Zmiana wejdzie w życie z dniem 28 października 2026 r.")).toBe("2026-10-28");
    expect(caseDates("Dnia 5 maja 1850 r. i 5 maja 2020 r.")).toEqual(["2020-05-05"]);
  });
});
