import { isoDate, MONTH_WORDS, monthNumber } from "./polish-dates.js";

// The last day of a deadline, counted without a model: the day a term of days, weeks or months
// ends, from the day of service (art. 111, 112, 115 KC; the same count in KPC, KPA, PPSA, KPK).
// Live test 2026-12-23: a judgment served on Wednesday 2 December, two weeks, and the model wrote
// "17 December" in bold (the rule for days, art. 111 § 2 KC, applied to weeks): an appeal a day late.
// Same rules and holidays as shared/tools/kalkulatory.py, which a chat model cannot run.
// Only a near miss is reported (a day off, or a day the term does not end on): another date may
// belong to another term.

export type TermUnit = "dni" | "tygodnie" | "miesiace";
export type Term = { count: number; unit: TermUnit };
export type DeadlineFinding = { start: number; end: number; written: string; correct: string; base: string; term: Term };

const DAY = 86_400_000;
const time = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const iso = (value: number) => new Date(value).toISOString().slice(0, 10);

function easter(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const freeDays = new Map<number, Set<string>>();
/** Saturday, Sunday or a statutory holiday (6 January since 2011, 24 December since 2025). */
export function isFreeDay(day: string): boolean {
  const weekday = new Date(time(day)).getUTCDay();
  if (weekday === 0 || weekday === 6) return true;
  const year = Number(day.slice(0, 4));
  let free = freeDays.get(year);
  if (!free) {
    const sunday = easter(year);
    free = new Set([
      ...["01-01", "05-01", "05-03", "08-15", "11-01", "11-11", "12-25", "12-26", ...(year >= 2011 ? ["01-06"] : []), ...(year >= 2025 ? ["12-24"] : [])].map((item) => `${year}-${item}`),
      ...[1, 60].map((offset) => iso(sunday + offset * DAY))
    ]);
    freeDays.set(year, free);
  }
  return free.has(day);
}

/** The day of the event is not counted; the end moves off a free day to the next working one. */
export function deadlineEnd(base: string, term: Term): { nominal: string; end: string } {
  let nominal: string;
  if (term.unit === "miesiace") {
    const [year, month, day] = base.split("-").map(Number) as [number, number, number];
    const last = new Date(Date.UTC(year, month - 1 + term.count + 1, 0)).getUTCDate();
    nominal = iso(Date.UTC(year, month - 1 + term.count, Math.min(day, last)));
  } else nominal = iso(time(base) + term.count * (term.unit === "tygodnie" ? 7 : 1) * DAY);
  let end = nominal;
  while (isFreeDay(end)) end = iso(time(end) + DAY);
  return { nominal, end };
}

const NUMBER: Record<string, number> = {
  jeden: 1, jednego: 1, dwa: 2, dwu: 2, dwóch: 2, trzy: 3, trzech: 3, cztery: 4, czterech: 4, pięć: 5, pięciu: 5, sześć: 6, sześciu: 6,
  siedem: 7, siedmiu: 7, siedmio: 7, dziesięć: 10, dziesięciu: 10, dziesięcio: 10, czternaście: 14, czternastu: 14, czternasto: 14,
  dwadzieścia: 20, dwudziestu: 20, trzydzieści: 30, trzydziestu: 30, trzydziesto: 30, sześćdziesiąt: 60, sześćdziesięciu: 60
};
const WORDS = Object.keys(NUMBER).sort((a, b) => b.length - a.length).join("|");
const TERM = new RegExp(`(?<![\\p{L}\\d.,/-])(?:(\\d{1,3})|(${WORDS}))?[\\s-]*(dni(?:ow\\p{L}*|ach|om)?|tygodni\\p{L}*|tydzień|miesięcy|miesiąc\\p{L}*|miesięczn\\p{L}*)(?![\\p{L}])`, "giu");

/** Terms named in a text: "14 dni", "dwutygodniowy", "w terminie miesiąca". */
export function termsIn(text: string): Term[] {
  const terms = new Map<string, Term>();
  for (const match of text.matchAll(TERM)) {
    const word = match[3]!.toLocaleLowerCase("pl");
    const unit: TermUnit = word.startsWith("dni") ? "dni" : word.startsWith("ty") ? "tygodnie" : "miesiace";
    const said = match[1] ? Number(match[1]) : match[2] ? NUMBER[match[2].toLocaleLowerCase("pl")]! : 0;
    // "tygodniowy", "w terminie miesiąca": one; "dni" with no number is no term.
    const count = said || (unit !== "dni" && /^(?:tygodniow|tydzień|tygodnia$|miesięczn|miesiąca$|miesiąc$)/u.test(word) ? 1 : 0);
    if (count) terms.set(`${count}${unit}`, { count, unit });
  }
  return [...terms.values()];
}

const DATE = new RegExp(`(?<![\\d.])(?:(\\d{1,2})\\s+(${MONTH_WORDS})\\s+(\\d{4})|(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})|(\\d{4})-(\\d{2})-(\\d{2}))(?!\\d)(?:\\s*r\\.)?`, "giu");
const BASE = "doręcz|odebra|odbior|odbiór|otrzyma|ogłosz|ogłasz";
const END = "upływ|upłyn|mija|minie|minął|kończy|kończ|ostatni\\p{L}*\\s+dz?ni|ostatni\\s+dzień|najpóźniej|do\\s+dnia|wygas";
const CUE = new RegExp(`(?<![\\p{L}])(?:(${BASE})|(${END})|(począt|rozpocz|biegnie|przedłuż|sporządz|wyrok\\p{L}*\\s+z|dzisiaj|dziś|stan\\s+na))\\p{L}*`, "giu");

type Dated = { start: number; end: number; value: string; role: "BASE" | "END" | null };
export function datedPlaces(written: string): Dated[] {
  const places: Dated[] = [];
  // Dates and words of a source mark or the application's own note say nothing of the case.
  const text = written.replace(/\[[^\]\n]*\]/gu, (mark) => " ".repeat(mark.length));
  for (const match of text.matchAll(DATE)) {
    const value = match[1] ? isoDate(match[3]!, monthNumber(match[2]!) ?? 0, match[1]) : match[4] ? isoDate(match[6]!, match[5]!, match[4]) : isoDate(match[7]!, match[8]!, match[9]!);
    if (!value) continue;
    const start = match.index!;
    const end = start + match[0].length;
    // The nearest word in the same sentence that says what the day is.
    const before = text.slice(Math.max(0, start - 140), start).split(/\n|(?<=\p{L}{3}[.;])\s+(?=[\p{Lu}*])/u).at(-1)!;
    const cue = [...before.matchAll(CUE)].at(-1);
    const after = cue ? null : new RegExp(`^[\\s*,()]*(?:\\p{L}+\\s+){0,2}(?:${BASE})`, "iu").exec(text.slice(end, end + 60));
    places.push({ start, end, value, role: cue ? (cue[1] ? "BASE" : cue[2] ? "END" : null) : after ? "BASE" : null });
  }
  return places;
}

/** Last days given in the answer that are not the last day of any term it names, a day off one. */
export function deadlineFindings(answer: string, question = ""): DeadlineFinding[] {
  const places = datedPlaces(answer);
  const ends = places.filter((place) => place.role === "END");
  if (!ends.length) return [];
  const bases = new Set([...datedPlaces(question), ...places].filter((place) => place.role === "BASE").map((place) => place.value));
  const terms = termsIn(`${question}\n${answer}`);
  const counted = [...bases].flatMap((base) => terms.map((term) => ({ base, term, ...deadlineEnd(base, term) })));
  const right = new Set(counted.map((item) => item.end));
  const findings: DeadlineFinding[] = [];
  for (const place of ends) {
    if (right.has(place.value) || bases.has(place.value)) continue;
    // A day off the true end; or the nominal end (a day off it) that falls on a free day.
    const near = counted.find((item) => Math.abs(time(place.value) - time(item.end)) === DAY && place.value > item.base) ??
      counted.find((item) => item.nominal !== item.end && Math.abs(time(place.value) - time(item.nominal)) <= DAY && place.value > item.base);
    if (near) findings.push({ start: place.start, end: place.end, written: place.value, correct: near.end, base: near.base, term: near.term });
  }
  return findings;
}

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];
const polish = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)} r. (${WEEKDAYS[new Date(time(day)).getUTCDay()]})`;
const termText = ({ count, unit }: Term) => unit === "dni" ? `${count} dni` : unit === "tygodnie" ? `${count} tyg.` : `${count} mies.`;
const rule = (finding: DeadlineFinding) => {
  const { nominal, end } = deadlineEnd(finding.base, finding.term);
  return `${finding.term.unit === "dni" ? "liczy się dni następujące po dniu doręczenia" : "termin kończy się w dniu, który nazwą lub datą odpowiada dniowi doręczenia, a nie nazajutrz"}${nominal !== end ? `; ${polish(nominal)} jest dniem wolnym, więc koniec przesuwa się na najbliższy dzień roboczy` : ""}`;
};
const said = (finding: DeadlineFinding) => `termin ${termText(finding.term)} od ${polish(finding.base)} kończy się ${polish(finding.correct)}, nie ${polish(finding.written)}`;

const each = (findings: DeadlineFinding[]) => [...new Map(findings.map((item) => [`${item.written}${item.correct}${item.base}`, item])).values()];

export function deadlineCorrectionPrompt(findings: DeadlineFinding[]): string {
  return [
    "KONTROLA TERMINÓW (obliczenie aplikacji, nie modelu). Popraw datę końca terminu wszędzie, gdzie ją podajesz, razem z nazwą dnia tygodnia i opisem liczenia:",
    ...each(findings).map((item) => `- ${said(item)}: ${rule(item)}.`)
  ].join("\n");
}

export function deadlineWarning(findings: DeadlineFinding[]): string {
  return each(findings).map((item) => `⚠️ Kontrola aplikacji, BŁĘDNIE POLICZONY TERMIN: ${said(item)} (${rule(item)}).`).join("\n");
}

/** The mark right after each wrong date: a reader who stops at the first line sees it. */
export function markWrongDeadlines(answer: string, question = ""): string {
  let marked = answer;
  for (const item of deadlineFindings(answer, question).reverse()) {
    const close = /^\*{1,2}/u.exec(marked.slice(item.end))?.[0].length ?? 0;
    const at = item.end + close;
    marked = `${marked.slice(0, at)} ⚠️ [BŁĘDNIE POLICZONY TERMIN: powinno być ${polish(item.correct)}]${marked.slice(at)}`;
  }
  return marked;
}
