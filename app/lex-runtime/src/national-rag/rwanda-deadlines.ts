/**
 * Rwanda: the last day of a procedural time limit. Holidays: Presidential Order n° 062/01 of 19/10/2022, art. 27-28.
 * Counting: Law n° 22/2018, art. 275-277 (civil, commercial, labour, administrative), Law n° 027/2019, art. 262-263 (criminal).
 */
export type RwandaTerm = { start: string; count: number; unit: "days" | "months" | "years"; procedure: "civil" | "criminal" };
/** `careful`: the day to file by, where a court counted the day of the event as the first one. */
export type RwandaDeadline = { nominal: string; lastDay: string; careful?: string; carefulWhy?: string; skipped: string[]; uncertain: string[]; basis: string };

const DAY = 86_400_000;
const time = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const iso = (value: number): string => new Date(value).toISOString().slice(0, 10);
const weekend = (day: string): boolean => [0, 6].includes(new Date(time(day)).getUTCDay());

function easter(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const cache = new Map<number, Map<string, string>>();
/** The holidays with a date known in advance, with the days given for a weekend or a coincidence (art. 28). */
export function rwandaHolidays(year: number): Map<string, string> {
  const held = cache.get(year);
  if (held) return held;
  const sunday = easter(year);
  let friday = Date.UTC(year, 7, 1);
  while (new Date(friday).getUTCDay() !== 5) friday += DAY;
  const own: Array<[string, string]> = [
    [`${year}-01-01`, "New Year's Day"], [`${year}-01-02`, "Day after New Year's Day"], [`${year}-02-01`, "National Heroes' Day"],
    [iso(sunday - 2 * DAY), "Good Friday"], [iso(sunday + DAY), "Easter Monday"], [`${year}-04-07`, "Genocide Memorial Day"],
    [`${year}-05-01`, "Labour Day"], [`${year}-07-01`, "Independence Day"], [`${year}-07-04`, "Liberation Day"], [iso(friday), "Umuganura Day"],
    [`${year}-08-15`, "Assumption Day"], [`${year}-12-25`, "Christmas Day"], [`${year}-12-26`, "Boxing Day"]
  ];
  const days = new Map<string, string>();
  const owed: Array<[string, string]> = [];
  for (const [day, name] of own) {
    if (days.has(day)) owed.push([day, name]);
    else days.set(day, name);
    // Two weekend holidays in a row are compensated by one day.
    if (weekend(day) && name !== "Genocide Memorial Day" && !(name === "Day after New Year's Day" && weekend(`${year}-01-01`)) && !(name === "Boxing Day" && weekend(`${year}-12-25`))) owed.push([day, name]);
  }
  for (const [day, name] of owed) {
    let next = iso(time(day) + DAY);
    while (weekend(next) || days.has(next)) next = iso(time(next) + DAY);
    days.set(next, `${name} (art. 28)`);
  }
  cache.set(year, days);
  return days;
}

const hijri = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { day: "numeric", month: "numeric", timeZone: "UTC" });
/** Around Eid al-Fitr and Eid al-Adha: the day is announced each year, so the calendar only warns. */
export function nearEid(day: string): string | null {
  for (const shift of [-1, 0, 1]) {
    const parts = Object.fromEntries(hijri.formatToParts(time(day) + shift * DAY).map((part) => [part.type, part.value]));
    if (parts.month === "10" && parts.day === "1") return "Eid al-Fitr";
    if (parts.month === "12" && parts.day === "10") return "Eid al-Adha";
  }
  return null;
}

const free = (day: string): boolean => weekend(day) || rwandaHolidays(Number(day.slice(0, 4))).has(day);

export function rwandaDeadline({ start, count, unit, procedure }: RwandaTerm): RwandaDeadline {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(start) || Number.isNaN(time(start)) || !Number.isInteger(count) || count < 1 || count > 3_650) throw new Error("COUNTRY_DEADLINE_INPUT");
  const skipped: string[] = [];
  let day = start;
  if (unit === "days" && procedure === "civil") {
    for (let left = count; left > 0;) {
      day = iso(time(day) + DAY);
      if (free(day)) skipped.push(day);
      else left -= 1;
    }
  } else if (unit === "days") day = iso(time(start) + count * DAY);
  else {
    // "From the first date to the eve of the last day": 10 March, one month, ends on 9 April.
    const [year, month, date] = start.split("-").map(Number) as [number, number, number];
    const at = month - 1 + count * (unit === "years" ? 12 : 1);
    day = iso(Date.UTC(year, at, Math.min(date, new Date(Date.UTC(year, at + 1, 0)).getUTCDate())) - DAY);
  }
  // RCOMAA 00007/2025/CA: pronounced on Friday 20.12.2024, three working days "elapsed on Tuesday, 24/12/2024", so the
  // Court of Appeal counted the Friday, against the words of art. 275.
  let careful: string | undefined;
  if (unit === "days" && procedure === "civil" && !free(start)) {
    careful = start;
    for (let left = count - 1; left > 0;) {
      careful = iso(time(careful) + DAY);
      if (!free(careful)) left -= 1;
    }
  }
  const nominal = day;
  while (free(day)) {
    skipped.push(day);
    day = iso(time(day) + DAY);
  }
  const uncertain = new Set<string>();
  // A movable feast matters where days are counted one by one, or at the end.
  for (let at = time(unit === "days" && procedure === "civil" ? start : nominal) ; at <= time(day); at += DAY) {
    const feast = nearEid(iso(at));
    if (feast) uncertain.add(`${feast} (ok. ${iso(at)})`);
  }
  return {
    nominal, lastDay: day, ...(careful ? { careful, carefulWhy: "Court of Appeal, RCOMAA 00007/2025/CA (https://www.amategeko.gov.rw/view/doc/11021/11596) policzył dzień ogłoszenia jako pierwszy" } : {}), skipped, uncertain: [...new Map([...uncertain].map((item) => [item.split(" (")[0]!, item])).values()],
    basis: procedure === "civil" ? `Law n° 22/2018, art. ${unit === "days" ? "275-276" : "276-277"}` : `Law n° 027/2019, art. ${unit === "days" ? "262" : "262-263"}`
  };
}
