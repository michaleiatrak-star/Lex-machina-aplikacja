import { activeCountry } from "./jurisdiction.js";
import { criminalMatter } from "./matter-signals.js";
import { rwandaDeadline } from "./national-rag/rwanda-deadlines.js";
import { isoDate, MONTH_WORDS, monthNumber } from "./polish-dates.js";

// The last day of a deadline, counted without a model: the day a term of days, weeks or months
// ends, from the day of service (art. 111, 112, 115 KC; the same count in KPC, KPA, PPSA, KPK).
// Live test 2026-12-23: a judgment served on Wednesday 2 December, two weeks, and the model wrote
// "17 December" in bold (the rule for days, art. 111 § 2 KC, applied to weeks): an appeal a day late.
// Same rules and holidays as shared/tools/kalkulatory.py, which a chat model cannot run.
// A near miss is reported anywhere (a day off, or a day the term does not end on): another date may
// belong to another term. Any miss is reported where the paragraph itself names one term, one day of
// service and the last day to file (statedFindings).

export type TermUnit = "dni" | "tygodnie" | "miesiace";
export type Term = { count: number; unit: TermUnit };
export type DeadlineFinding = { start: number; end: number; written: string; correct: string; base: string; term: Term; notice?: true; basis?: string };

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

type Counted = { nominal: string; end: string; basis?: string };
/**
 * The last day by the rules of the chosen country, the likeliest first; a date fitting any of them is no error. Rwanda:
 * civil procedure counts working days, criminal procedure and the tax law calendar days, and a court once counted the
 * day of the event as the first. No rules held here for the country, or terms in weeks there: nothing is checked.
 */
function countedEnds(base: string, term: Term, matter: string): Counted[] {
  const country = activeCountry();
  if (country === "PL") return [deadlineEnd(base, term)];
  if (country !== "RW" || term.unit === "tygodnie") return [];
  const order = criminalMatter(matter) ? (["criminal", "civil"] as const) : (["civil", "criminal"] as const);
  return order.flatMap((procedure) => {
    const found = rwandaDeadline({ start: base, count: term.count, unit: term.unit === "dni" ? "days" : "months", procedure });
    return [{ nominal: found.nominal, end: found.lastDay, basis: found.basis }, ...(found.careful ? [{ nominal: found.careful, end: found.careful, basis: found.basis }] : [])];
  });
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
const BASE = "doręcz|wręcz|odebra|odbior|odbiór|otrzyma|ogłosz|ogłasz";
const END = "upływ|upłyn|mija|minie|minął|kończy|kończ|ostatni\\p{L}*\\s+dz?ni|ostatni\\s+dzień|najpóźniej|do\\s+dnia|wygas";
const CUE = new RegExp(`(?<![\\p{L}])(?:(${BASE})|(${END})|(począt|rozpocz|biegnie|przedłuż|sporządz|wyrok\\p{L}*\\s+z|dzisiaj|dziś|stan\\s+na))\\p{L}*`, "giu");

const RANGE_BEFORE = new RegExp(`(?<![\\p{L}])od\\s+(?:dnia\\s+)?\\d{1,2}(?:\\s+(?:${MONTH_WORDS})|\\.\\d{1,2}\\.?)?(?:\\s*\\d{4})?(?:\\s*r\\.)?\\s+do\\s+(?:dnia\\s+)?[\\s*]*$`, "iu");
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
    // "odsetki do dnia 14 lipca oraz od dnia 15 lipca": the second day begins something, it ends no term.
    const begins = Boolean(cue?.[2]) && /(?<![\p{L}])od\s+(?:dnia\s+)?[\s*]*$/iu.test(before);
    // "stopa od dnia 1 lipca do dnia 31 grudnia 2026 r.": the end of a stated range of days, no counted term.
    const ranges = Boolean(cue?.[2]) && !/(?<![\p{L}])termin/iu.test(before) && RANGE_BEFORE.test(before);
    if (ranges) { places.push({ start, end, value, role: null }); continue; }
    places.push({ start, end, value, role: cue ? (cue[1] ? "BASE" : cue[2] && !begins ? "END" : null) : after ? "BASE" : null });
  }
  return places;
}

const FILING = /(?<![\p{L}])(?:termin|odwoł|wnie[sś]|wnosi|złoż|zaskarż|apelacj|zażaleni|skarg|sprzeciw)\p{L}*(?:[^,;—–.\n]|\.(?=\s*\p{Ll}))*(?<![\p{L}])do\s+(?:dnia\s+)?[\s*]*$/iu;
const NOTICE = "okres\\p{L}*\\s+wypowiedzenia";
const PERIOD = "(?:(\\d{1,2})|(jeden|jednego|dwa|dwóch|trzy|trzech))?[\\s*-]*(miesi\\p{L}+)";
const NOTICE_PERIOD = new RegExp(`(?<![\\p{L}])${NOTICE}(?:\\s+(?:wynosi|to|trwa|jest)|:)?[\\s*]*${PERIOD}|(?<![\\p{L}])(jedno|dwu|trzy)?(miesięczn\\p{L}*)[\\s*]+${NOTICE}`, "giu");
const unmarked = (text: string) => text.replace(/\[[^\]\n]*\]/gu, (mark) => " ".repeat(mark.length));

/**
 * "Odwołanie do 14 stycznia 2027 r. — termin wynosi 21 dni od doręczenia ... doręczono 14 grudnia 2026 r."
 * (live test 2026-12-23: ten days too late, no warning): one term, one day of service and the last day to
 * file in one paragraph leave no other reading, so the date has to be the end of that term.
 */
function statedFindings(answer: string, question = ""): DeadlineFinding[] {
  const findings: DeadlineFinding[] = [];
  for (const paragraph of answer.matchAll(/[^\n]+/gu)) {
    const text = unmarked(paragraph[0]);
    const terms = termsIn(text);
    const places = datedPlaces(paragraph[0]);
    const bases = [...new Set(places.filter((place) => place.role === "BASE").map((place) => place.value))];
    if (terms.length !== 1 || bases.length !== 1 || /przywróc|przedłuż|zawiesz|przerw/iu.test(text)) continue;
    const ends = countedEnds(bases[0]!, terms[0]!, `${question}\n${answer}`);
    if (!ends.length) continue;
    for (const place of places) {
      if (place.role === "BASE" || !FILING.test(text.slice(0, place.start))) continue;
      if (ends.some((item) => place.value === item.end || place.value === item.nominal) || place.value <= bases[0]!) continue;
      findings.push({ start: paragraph.index! + place.start, end: paragraph.index! + place.end, written: place.value, correct: ends[0]!.end, base: bases[0]!, term: terms[0]!, ...(ends[0]!.basis ? { basis: ends[0]!.basis } : {}) });
    }
  }
  return findings;
}

const NOTICE_COUNT: Record<string, number> = { jeden: 1, jednego: 1, jedno: 1, dwa: 2, dwóch: 2, dwu: 2, trzy: 3, trzech: 3 };
/**
 * An employment contract given notice of months ends on the last day of a month (art. 30 § 2¹ KP). Only
 * where the answer names one period and one day of the notice; a period cut short or agreed is left alone.
 */
function noticeFindings(answer: string, question: string): DeadlineFinding[] {
  const text = unmarked(answer);
  if (!/(?<![\p{L}])(?:KP|k\.p\.|Kodeks\p{L}*\s+pracy|umow\p{L}*\s+o\s+pracę)(?![\p{L}])/iu.test(text) || /skróc|za\s+porozumieniem|porozumieni\p{L}*\s+stron/iu.test(text)) return [];
  const periods = new Set([...text.matchAll(NOTICE_PERIOD)].map((match) => (match[1] ? Number(match[1]) : NOTICE_COUNT[(match[2] ?? match[4] ?? "jeden").toLocaleLowerCase("pl")]!)));
  const own = new Set(datedPlaces(answer).filter((place) => place.role === "BASE").map((place) => place.value));
  const bases = own.size ? own : new Set(datedPlaces(question).filter((place) => place.role === "BASE").map((place) => place.value));
  if (periods.size !== 1 || bases.size !== 1) return [];
  const [count] = periods as Set<number>;
  const [base] = bases as Set<string>;
  const [year, month, day] = base!.split("-").map(Number) as [number, number, number];
  // Given on the first day of a month: whether that month counts is a matter of interpretation.
  if (day === 1) return [];
  const correct = iso(Date.UTC(year, month + count!, 0));
  return datedPlaces(answer)
    .filter((place) => place.value !== correct && place.value > base! && /(?<![\p{L}])(?:umowa|stosunek\s+pracy)[^,;.\n]{0,40}(?:rozwiąż|rozwiąz|ustani|ustaj)\p{L}*[^,;.\n\d]{0,40}$/iu.test(text.slice(Math.max(0, place.start - 120), place.start)))
    .map((place) => ({ start: place.start, end: place.end, written: place.value, correct, base: base!, term: { count: count!, unit: "miesiace" as const }, notice: true as const }));
}

/** Last days given in the answer that are not the last day of any term it names, a day off one. */
export function deadlineFindings(answer: string, question = ""): DeadlineFinding[] {
  const stated = [...statedFindings(answer, question), ...(activeCountry() === "PL" ? noticeFindings(answer, question) : [])];
  const near = nearFindings(answer, question).filter((item) => !stated.some((other) => other.start === item.start));
  return [...stated, ...near].sort((left, right) => left.start - right.start);
}

function nearFindings(answer: string, question: string): DeadlineFinding[] {
  const places = datedPlaces(answer);
  const ends = places.filter((place) => place.role === "END");
  if (!ends.length) return [];
  const bases = new Set([...datedPlaces(question), ...places].filter((place) => place.role === "BASE").map((place) => place.value));
  const terms = termsIn(`${question}\n${answer}`);
  const counted = [...bases].flatMap((base) => terms.flatMap((term) => countedEnds(base, term, `${question}\n${answer}`).map((item) => ({ base, term, ...item }))));
  const right = new Set(counted.map((item) => item.end));
  // Several events (a work handed over on the 14th, an invoice served on the 15th): a term belongs to one of them,
  // so a day off counts only for the event named last before the date and the term of the date's own line
  // (live contract 2026-12-25: a correct "60 dni upłynęło 14 czerwca" was marked wrong by the other event).
  const spoken = unmarked(answer);
  const events = places.filter((place) => place.role === "BASE");
  const belongs = (place: Dated, item: { base: string; term: Term }) => {
    if (bases.size < 2) return true;
    const line = spoken.slice(spoken.lastIndexOf("\n", place.start - 1) + 1, (spoken.indexOf("\n", place.end) + 1 || spoken.length + 1) - 1);
    const last = events.filter((event) => event.start < place.start).at(-1);
    return (!last || last.value === item.base) && termsIn(line).some((term) => term.count === item.term.count && term.unit === item.term.unit);
  };
  // The nominal end on a free day, with the shift said next to it, is a correct count.
  const shiftSaid = (place: Dated, item: Counted) =>
    /przesu|wolny|sobot|niedziel|święt|robocz/iu.test(spoken.slice(place.end, place.end + 160)) || places.some((other) => other.value === item.end && Math.abs(other.start - place.start) < 200);
  const findings: DeadlineFinding[] = [];
  for (const place of ends) {
    if (right.has(place.value) || bases.has(place.value)) continue;
    const nominal = counted.filter((item) => item.nominal === place.value && belongs(place, item));
    if (nominal.some((item) => shiftSaid(place, item))) continue;
    // "upływa 28 grudnia, ponieważ 26 grudnia jest dniem wolnym, a 27 grudnia niedzielą": a free day between the
    // nominal end and the true one, named beside the true one, explains the shift (objection of 2026-12-26).
    if (counted.some((item) => item.nominal < place.value && place.value < item.end && places.some((other) => other.value === item.end && Math.abs(other.start - place.start) < 300))) continue;
    // A day off the true end; or the nominal end (a day off it) that falls on a free day.
    const near = nominal[0] ?? counted.find((item) => belongs(place, item) && Math.abs(time(place.value) - time(item.end)) === DAY && place.value > item.base) ??
      counted.find((item) => belongs(place, item) && item.nominal !== item.end && Math.abs(time(place.value) - time(item.nominal)) <= DAY && place.value > item.base);
    if (near) findings.push({ start: place.start, end: place.end, written: place.value, correct: near.end, base: near.base, term: near.term, ...(near.basis ? { basis: near.basis } : {}) });
  }
  return findings;
}

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const WEEKDAYS = ["niedziela", "poniedziałek", "wtorek", "środa", "czwartek", "piątek", "sobota"];
const polish = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)} r. (${WEEKDAYS[new Date(time(day)).getUTCDay()]})`;
const termText = ({ count, unit }: Term) => unit === "dni" ? `${count} dni` : unit === "tygodnie" ? `${count} tyg.` : `${count} mies.`;
const rule = (finding: DeadlineFinding) => {
  if (finding.notice) return "okres wypowiedzenia liczony w miesiącach kończy się w ostatnim dniu miesiąca, art. 30 § 2¹ KP";
  if (finding.basis) return `${finding.basis}; święta: Presidential Order n° 062/01 of 19/10/2022`;
  const { nominal, end } = deadlineEnd(finding.base, finding.term);
  return `${finding.term.unit === "dni" ? "liczy się dni następujące po dniu doręczenia" : "termin kończy się w dniu, który nazwą lub datą odpowiada dniowi doręczenia, a nie nazajutrz"}${nominal !== end ? `; ${polish(nominal)} jest dniem wolnym, więc koniec przesuwa się na najbliższy dzień roboczy` : ""}`;
};
const said = (finding: DeadlineFinding) => `${finding.notice ? "okres wypowiedzenia" : "termin"} ${termText(finding.term)} od ${polish(finding.base)} kończy się ${polish(finding.correct)}, nie ${polish(finding.written)}`;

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
