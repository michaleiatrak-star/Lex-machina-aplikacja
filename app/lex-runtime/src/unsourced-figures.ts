import { answerLetterLines, letterText } from "./answer-document.js";
import { PLEADING_START, pleadingStepText } from "./process-pleading-draft.js";
import { amountMatches, factProductKeys, factSumKeys, ratioKeysOnLine, statedAmounts } from "./amount-references.js";

// A figure of a letter comes from the case (documents, the user), from a text read in this turn, or
// from arithmetic on such figures. One written from the model's memory (small claim, 2026-12-25: the
// euro rate 4,1839 and the 292,87 zł counted from it stood in the petitum with no mark) becomes a
// field to fill in, and so does every figure counted from it. No model call.

export type FigureSources = {
  /** Amount keys of the case's facts (VerificationLedger.factAmountKeys). */
  factKeys: readonly string[];
  /** The user's messages and the case's documents. */
  factTexts: readonly string[];
  /** Texts read in this turn: wording of verified provisions, results of tools. */
  readTexts: readonly string[];
  /** Whether every provision the sentence cites has its wording read; an unread one is the marks' concern. */
  provisionsRead: (sentence: string) => boolean;
};

/** derived: keys of the letter's sums counted from sourced figures, the case's own for the marks that follow. */
export type FieldedFigures = { text: string; figures: string[]; derived: string[] };

type Range = { from: number; to: number };
// What a pipeline step writes into the letter: its block, the new wording of a correction, a rewritten section.
const BLOCK = /^=== PISMO ===[^\n]*\n([\s\S]*?)(?=^=== (?:KONIEC PISMA|CIĄG DALSZY) ===|(?![\s\S]))/gmu;
const NEW_WORDING = /^=== POPRAWKA ===[^\n]*\n\s*BYŁO:[ \t]*[\s\S]*?\n\s*MA BYĆ:([ \t]*[\s\S]*?)(?=\n?^=== KONIEC POPRAWKI ===)/gmu;
const NEW_SECTION = /^=== ZMIANA SEKCJI:[^\n]*\n([\s\S]*?)(?=^=== KONIEC ZMIANY ===|(?![\s\S]))/gmu;
const OLD_WORDING = /^[ \t]*BYŁO:([\s\S]*?)(?=^[ \t]*MA BYĆ:)/gmu;

const rangesOf = (answer: string, pattern: RegExp): Range[] =>
  [...answer.matchAll(pattern)].map((match) => {
    const from = match.index + match[0].lastIndexOf(match[1]!);
    return { from, to: from + match[1]!.length };
  });

/** The parts of an answer that go into the letter; a letter written outside the pipeline is found by its title. */
function letterRanges(answer: string): Range[] {
  const written = [...rangesOf(answer, BLOCK), ...rangesOf(answer, NEW_WORDING), ...rangesOf(answer, NEW_SECTION)].filter((range) => range.to > range.from);
  if (written.length) return written.sort((a, b) => a.from - b.from);
  const lines = letterText(answer) === null ? null : answerLetterLines(answer);
  if (!lines) return [];
  const all = answer.split("\n");
  const from = all.slice(0, lines.from).reduce((sum, line) => sum + line.length + 1, 0);
  return [{ from, to: from + all.slice(lines.from, lines.to).join("\n").length }];
}

/** The wording an answer writes into the letter (whole, or by corrections to the stored one); null when it writes none. */
export function writtenLetterText(answer: string): string | null {
  const text = answer.replace(/\r\n?/gu, "\n");
  const ranges = letterRanges(text);
  return ranges.length ? ranges.map((range) => text.slice(range.from, range.to).trim()).join("\n\n") : null;
}

/** An answer without the wording its corrections quote only to replace it. */
export const withoutReplacedWording = (answer: string): string => answer.replace(OLD_WORDING, "");

const NUMBER = "\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?:,\\d+)?|\\d+(?:,\\d+)?";
const UNIT = "(?:\\s*(?:zł(?:otych)?|PLN|%|dni))?";
// A verification marker or a document reference between a figure and what follows it.
const NOTE = "(?:\\s*(?:(?:⚠️?|✅|🟨)\\uFE0F?\\s*\\[[^\\]\\r\\n]*\\]|\\[\\[LEXDOC[^\\]\\r\\n]*\\]\\]))*";
const OPERATOR = "\\s*[×x*·+−–:/-]\\s*";
const EQUATION = new RegExp(`((?:${NUMBER})${UNIT}${NOTE}(?:${OPERATOR}(?:${NUMBER})${UNIT}${NOTE})+)\\s*=\\s*(${NUMBER})`, "gu");
const PERCENT_EQUATION = /(?<![\d,.])(\d{1,3})\s*(?:dni\s*)?[×x*·]\s*(\d{1,2}(?:,\d+)?)\s*%\s*=\s*(\d{1,3}(?:,\d+)?)\s*%/gu;
// A calculation shown in a table of the step's report: "182 040 × 15,75% × 14/365, M.P. 2024 poz. 1106 ✅ [VER: …] | 1 099,72 zł".
const TABLE_EQUATION = new RegExp(`((?:${NUMBER})${UNIT}${NOTE}(?:${OPERATOR}(?:${NUMBER})${UNIT}${NOTE})+)(?:,[^|\\n=]{0,300})?\\s*\\|\\s*(${NUMBER})\\s*(?:zł|PLN)`, "gu");
// The calculation after its result: "najwyżej 38 480,00 zł (13 × 2% × 148 000,00 zł)".
const RESULT_FIRST = new RegExp(`(?<![\\d,.])(${NUMBER})\\s*(?:zł|PLN)\\s*\\(((?:${NUMBER})${UNIT}(?:${OPERATOR}(?:${NUMBER})${UNIT})+)\\)`, "gu");
// Also before a comma or a full stop of the sentence ("kurs 4,2791, tabela nr …" was not looked at).
const RATE = /(?<![\d,.])\d{1,2},\d{4}(?!\d|[,.]\d)/gu;
// The party's own choice (a sum it proposes) is no fact to source; court fees have their own marks (tariffs of an act).
// So is the level to which it asks the court to reduce a penalty ("zmniejszenie kary do kwoty nie wyższej niż 12 295 zł").
const OWN_CHOICE = /zadośćuczynieni|proponuj|propozycj|ugod|szacun|szacuj|(?:zmniejszeni|obniżeni|miarkowani)\p{L}*\s[^.;]{0,60}?do\s+(?:kwoty|sumy|poziomu)(?![\p{L}])/iu;
const NET_AND_GROSS = /(?<![\p{L}])netto(?![\p{L}])[^\n]*(?<![\p{L}])brutto(?![\p{L}])|(?<![\p{L}])brutto(?![\p{L}])[^\n]*(?<![\p{L}])netto(?![\p{L}])|(?<![\p{L}])(?:VAT|podatk\p{L}*\s+od\s+towarów)(?![\p{L}])/iu;
const VAT_RATES = [23, 8, 7, 5];
const FEE = /(?<![\p{L}])(?:opłat|koszt\p{L}*\s+(?:procesu|zastępstwa|postępowania|sądow)|wynagrodzeni\p{L}*\s+(?:pełnomocnik|adwokat|radc))/iu;

// A share of one sum of the case in another ("kara odpowiada 28% wynagrodzenia": 42 000 of 150 000).
const SHARE = /(?<![\p{L}])(?:(?:odpowiada\p{L}*|stanowi\p{L}*)\s+(?:\p{L}+\s+){0,2}(?:ok\.\s+)?\d{1,3}(?:,\d+)?\s*%|(?:sięga\p{L}*|to\s+jest|czyli|tj\.)\s+(?:\p{L}+\s+){0,2}\d{1,3}(?:,\d+)?\s*%\s+(?:\p{L}+\s+)?(?:wynagrodzeni|cen|wartoś|należnoś|kwot|sum))/iu;
// An item of the claim's list or of a table: the total above or below it is their sum.
const ITEM_LINE = /^\s*(?:\p{Ll}\)|\d{1,2}[.)]|[-–•*]|\|)\s*/u;
const ITEMS_AT_MOST = 12;
/** Totals of lines that follow one another in a list, by the first sourced sum of each ("a) 122 040 zł … d) 425,07 zł"). */
function listTotals(letter: string, amountsOf: (line: string) => number[]): Set<number> {
  const totals = new Set<number>();
  let run: number[] = [];
  const close = () => {
    for (let from = 0; from < run.length; from += 1) {
      let total = run[from]!;
      for (let to = from + 1; to < run.length; to += 1) totals.add((total += run[to]!));
    }
    run = [];
  };
  for (const line of letter.split("\n")) {
    const first = ITEM_LINE.test(line) ? amountsOf(line)[0] : undefined;
    if (first === undefined || run.length >= ITEMS_AT_MOST) close();
    if (first !== undefined) run.push(first);
  }
  close();
  return totals;
}
/** Totals of the rows that follow one another in a table, column by column ("Razem | | | | 772,03 zł" under a base and its interest). */
function columnTotals(letter: string, centsOf: (cell: string) => number | undefined): Set<number> {
  const totals = new Set<number>();
  let columns: number[][] = [];
  for (const line of letter.split("\n")) {
    if (!/^\s*\|/u.test(line)) { columns = []; continue; }
    if (/^[\s|:-]+$/u.test(line)) continue;
    const cells = line.split("|").slice(1, -1);
    if (!/^[\s*_]*(?:razem|suma|łącznie|ogółem)/iu.test(cells.find((cell) => cell.trim()) ?? "")) {
      cells.forEach((cell, at) => { const value = centsOf(cell); if (value !== undefined) (columns[at] ??= []).push(value); });
      continue;
    }
    for (const column of columns) if (column && column.length > 1) totals.add(column.reduce((sum, value) => sum + value, 0));
  }
  return totals;
}
const RATE_LINE = /(?<![\p{L}])kurs\p{L}*(?![\p{L}])[^\n]*\d,\d{4}/iu;

// A rate of an earlier answer with the act it was read in: "15,75%, M.P. 2024 poz. 1106 ✅ [VER: …]" (the marker is the ledger's).
// or in the marker itself: "15,75% ✅ [VER: M.P. 2024 poz. 1106, …]".
const VERIFIED_RATE = /\d{1,2}(?:,\d{1,2})?\s*%(?:[^|\n%]{0,80}?(?:M\.\s?P\.|Dz\.\s?U\.)[^|\n%[\]]{0,60}(?=✅\uFE0F?\s*\[VER:)|\s*✅\uFE0F?\s*\[VER:\s*(?:M\.\s?P\.|Dz\.\s?U\.|https:\/\/api\.sejm\.gov\.pl\/eli\/acts\/(?:MP|DU)\/)[^\]\n]{0,120}\])/gu;
// The rate and days of an interest calculation of the report: "× 15,75% × 14/365".
const PERIOD = /[×x*·]\s*(\d{1,2}(?:,\d{1,2})?)\s*%\s*[×x*·]\s*(\d{1,3})\s*\/\s*365(?!\d)/gu;
const DAY = 86_400_000;
const MONTH_STEMS = ["stycz", "lut", "mar", "kwie", "maj", "czerw", "lip", "sierp", "wrze", "paźdz", "listop", "grud"];
const MONTH_NAME = "(stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)(?![\\p{L}])";
/** "18 września – 28 grudnia 2026 r." and "17 – 30 października 2026 r." as "18.9–28.12.2026" and "17.10–30.10.2026". */
function numericPeriods(line: string): string {
  const month = (name: string) => MONTH_STEMS.findIndex((stem) => name.toLocaleLowerCase("pl").startsWith(stem)) + 1;
  // "od 1 do 15 października 2026 r.", "od 16 października do 30 grudnia 2026 r."
  return line
    .replace(new RegExp(`(?<![\\p{L}])od\\s+(?:dnia\\s+)?(\\d{1,2}(?:\\s+(?!do(?![\\p{L}]))\\p{L}+)?(?:\\s+\\d{4}\\s*(?:r\\.)?)?)\\s+do\\s+(?:dnia\\s+)?(?=\\d{1,2}\\s+${MONTH_NAME})`, "giu"), "$1 – ")
    .replace(new RegExp(`(?<![\\d.,])(\\d{1,2})\\.?\\s*[–-]\\s*(\\d{1,2})\\s+${MONTH_NAME}`, "giu"), (_whole, from: string, to: string, name: string) => `${from}.${month(name)}–${to}.${month(name)}`)
    .replace(new RegExp(`(?<![\\d.,])(\\d{1,2})\\s+${MONTH_NAME}`, "giu"), (_whole, day: string, name: string) => `${day}.${month(name)}`)
    .replace(/(?<![\d.,])(\d{1,2}\.\d{1,2})\s+(\d{4})(?!\d)/gu, "$1.$2");
}
/** Days of the periods a line names: "(14 dni)", "17.06–30.06.2025", "17 – 30 października 2026 r.", both days counted. */
function daysOf(written: string): Set<number> {
  const line = numericPeriods(written);
  const days = new Set([...line.matchAll(/(?<![\d,.])(\d{1,3})\s+dni(?!\p{L})/gu)].map((match) => Number(match[1])));
  for (const match of line.matchAll(/(?<!\d)(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?\s*(?:r\.\s*)?[–-]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/gu)) {
    const from = Date.UTC(Number(match[3] ?? match[6]), Number(match[2]) - 1, Number(match[1]));
    const to = Date.UTC(Number(match[6]), Number(match[5]) - 1, Number(match[4]));
    if (to >= from) days.add((to - from) / DAY + 1);
  }
  return days;
}

const valueOf = (written: string): number => Number(written.replace(/[^\d,.]/gu, "").replace(",", "."));
const cents = (value: number): number => Math.round(value * 100);
const keyValue = (key: string): number => valueOf(key.slice(0, -1));
const sentencesOf = (line: string): string[] => line.split(/(?<=[.;])\s+(?=[\p{Lu}(])/u);
const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

type Known = { money: Set<number>; rates: Set<string>; counts: Set<number>; amounts: number[] };

function knownFigures(sources: FigureSources, ownFiguresOnly = false): Known {
  const money = new Set<number>();
  const rates = new Set<string>();
  const facts = [...new Set([...sources.factKeys, ...sources.factTexts.flatMap((text) => statedAmounts(text).map((item) => item.key))])];
  for (const key of [...facts, ...factSumKeys(facts), ...factProductKeys(facts)]) {
    if (key.endsWith("Z")) money.add(cents(keyValue(key)));
    if (key.endsWith("P")) rates.add(String(keyValue(key)));
  }
  for (const text of ownFiguresOnly ? [] : sources.readTexts) {
    for (const item of statedAmounts(text)) if (item.key.endsWith("Z")) money.add(cents(keyValue(item.key)));
  }
  // Rates literally, with a comma or a point ("mid":4.1839).
  for (const text of [...sources.factTexts, ...sources.readTexts]) {
    for (const match of text.matchAll(/(?<![\d,.])\d{1,3}(?:[.,]\d{1,4}(?![\d]|[.,]\d)|(?=\s*(?:%|proc)))/gu)) rates.add(String(valueOf(match[0])));
  }
  const counts = new Set<number>();
  for (const text of sources.factTexts) for (const match of text.matchAll(/(?<![\d,./-])\d{1,4}(?![\d,./-]\d|\d)/gu)) counts.add(Number(match[0]));
  // The price of one of the 50 chairs, and of the few of them in dispute.
  const amounts = facts.filter((key) => key.endsWith("Z")).map(keyValue).slice(0, 40);
  for (const amount of amounts) {
    for (const count of [...counts].filter((value) => value > 1).slice(0, 60)) {
      for (let pieces = 1; pieces <= Math.min(10, count - 1); pieces += 1) money.add(cents((amount / count) * pieces));
    }
  }
  return { money, rates, counts, amounts };
}

/** The value of "4 000,00 zł × 15,75% × 27/365", products before sums; null when it is no such expression. */
function evaluate(expression: string): number | null {
  const plain = expression.replace(new RegExp(NOTE, "gu"), "");
  const tokens = [...plain.matchAll(new RegExp(`(${NUMBER})(\\s*%)?|([×x*·+−–:/-])`, "gu"))];
  let sum = 0;
  let product: number | null = null;
  let sign = 1;
  let operator = "";
  for (const token of tokens) {
    if (token[3]) { operator = token[3]; continue; }
    const value = valueOf(token[1]!) / (token[2] ? 100 : 1);
    if (product === null) product = value;
    else if (/[×x*·]/u.test(operator)) product *= value;
    else if (/[:/]/u.test(operator)) { if (!value) return null; product /= value; }
    else { sum += sign * product; product = value; sign = operator === "+" ? 1 : -1; }
  }
  return product === null ? null : sum + sign * product;
}

/** Figures of the letter nothing in the case or in the texts read carries, as written. */
export function unsourcedFigures(letter: string, sources: FigureSources): string[] {
  return reviewFigures(letter, sources).figures;
}

const keyOfCents = (value: number): string => `${value % 100 === 0 ? value / 100 : `${Math.floor(value / 100)},${String(value % 100).padStart(2, "0")}`}Z`;

function reviewFigures(letter: string, sources: FigureSources, report = "", ownFiguresOnly = false): { figures: string[]; derived: string[] } {
  const known = knownFigures(sources, ownFiguresOnly);
  const given = new Set(known.money);
  // The gross sum counted in one step: "142 000,00 zł × 123% = 174 660,00 zł" or "× 1,23" at the 23% of the case.
  const vatRates = VAT_RATES.filter((rate) => known.rates.has(String(rate)));
  for (const rate of vatRates) known.rates.add(String(100 + rate));
  const vatFactors = new Set(vatRates.map((rate) => (100 + rate) / 100));
  // A mark inside a sentence does not end it: "… do dnia 31 grudnia 2026 r. ⚠️ [… (środa)] wynosi 13,75%" (demand of 2026-12-26).
  const clean = letter.replace(/\u00a0|\u202f/gu, " ").replace(/[ \t]*⚠\uFE0F?[ \t]*\[[^\]\r\n]*\]/gu, "");
  const moneyIn = (text: string) => statedAmounts(text).filter((item) => item.key.endsWith("Z"));
  for (const sentence of clean.split("\n").flatMap(sentencesOf)) {
    if (!ownFiguresOnly && OWN_CHOICE.test(sentence)) for (const item of moneyIn(sentence)) known.money.add(cents(keyValue(item.key)));
  }
  const operandKnown = (operand: string): boolean => {
    const value = valueOf(operand);
    if (/%/u.test(operand)) return known.rates.has(String(value));
    if (vatFactors.has(value)) return true;
    if (/^\s*\d{1,2},\d{4}/u.test(operand)) return known.rates.has(String(value));
    return known.money.has(cents(value)) || periodInterest.has(cents(value)) || (Number.isInteger(value) && (value <= 366 || known.counts.has(value)));
  };
  // "kara obejmowałaby 13 dni, czyli 38 480,00 zł": the case's daily rate for the days the sentence names.
  const caseRates = [...new Set([...sources.factKeys, ...sources.factTexts.flatMap((text) => statedAmounts(text).map((item) => item.key))])].filter((key) => key.endsWith("P")).map(keyValue);
  for (const sentence of clean.split("\n").flatMap(sentencesOf)) {
    const days = [...sentence.matchAll(/(?<![\d,.])(\d{1,3})\s+dni(?!\p{L})/gu)].map((match) => Number(match[1]));
    if (!days.length) continue;
    const possible = new Set(days.flatMap((count) => caseRates.flatMap((rate) => known.amounts.map((amount) => cents((amount * rate * count) / 100)))));
    for (const item of moneyIn(sentence)) if (possible.has(cents(keyValue(item.key)))) known.money.add(cents(keyValue(item.key)));
  }
  const accept = (line: string, possible: ReadonlySet<number>) => {
    for (const item of moneyIn(line)) if (possible.has(cents(keyValue(item.key)))) known.money.add(cents(keyValue(item.key)));
  };
  // "17.06–30.06.2025 (14 dni) | 182 040,00 zł | 15,75% | 1 099,72 zł": interest at a rate read, on a sum of the case, for the days of the row.
  // The same rate and days on another sum of the case ("460,27 + 362,47 + 350,96": interest on the part paid before the claim).
  const counted = new Set<number>();
  const periods = new Map<string, number>();
  // The row may stand only in the step's report: "4 000 zł, 11.04–7.05.2025 (27 dni × 15,75%) | 46,60 zł".
  const calculations = `${clean}\n${report.replace(/\u00a0|\u202f/gu, " ")}`;
  for (const line of new Set(calculations.split("\n"))) {
    const rates = statedAmounts(line).filter((item) => item.key.endsWith("P")).map((item) => keyValue(item.key)).filter((rate) => known.rates.has(String(rate)));
    const days = rates.length ? [...daysOf(line)] : [];
    const interest = new Set(days.flatMap((count) => rates.flatMap((rate) => known.amounts.flatMap((amount) => [365, 366].map((year) => cents((amount * rate * count) / 100 / year))))));
    for (const item of moneyIn(line)) {
      if (!interest.has(cents(keyValue(item.key)))) continue;
      counted.add(cents(keyValue(item.key)));
      for (const rate of rates) for (const count of days) periods.set(`${rate}/${count}`, (rate * count) / 100 / 365);
    }
  }
  for (const match of report.replace(/\u00a0|\u202f/gu, " ").matchAll(PERIOD)) {
    const rate = valueOf(match[1]!);
    if (known.rates.has(String(rate))) periods.set(`${rate}/${match[2]}`, (rate * Number(match[2])) / 100 / 365);
  }
  // "Bez tego dnia kara wynosiłaby 38 480,00 zł": the case's penalty less one day of it.
  for (const sentence of clean.split("\n").flatMap(sentencesOf).filter((item) => /bez\s+tego\s+dnia/iu.test(item))) {
    accept(sentence, new Set(known.amounts.flatMap((whole) => caseRates.flatMap((rate) => known.amounts.map((amount) => cents(whole - (amount * rate) / 100))))));
  }
  // "Ich stopa … wynosi 13,75%", then a table whose rows name the sum and the days only, and "10,63 zł za każdy dzień":
  // interest at a rate the letter itself states and a source gives (demand of 2026-12-26: every correct sum of a
  // 29 898,27 zł demand became a field, the words beside it left). The sum it runs on may be a sourced difference.
  // Both may stand in the report only: "Stopa 13,75% rocznie", then "9 840,00 zł | 18.09–28.12.2026 | 102 | 378,10 zł" (2026-12-27).
  // "Należą się odsetki … (art. 481 KC). Od 5 marca 2026 r. wynoszą one 9,25% w stosunku rocznym": the paragraph names them (live 2026-12-30).
  const statedRates = [...new Set(calculations.split("\n").filter((item) => /odset|stop[aąęy](?![\p{L}])|%\s*(?:rocznie|w\s+(?:stosunku\s+rocznym|skali\s+roku))/iu.test(item))
    .flatMap((item) => statedAmounts(item)).filter((item) => item.key.endsWith("P")).map((item) => keyValue(item.key)))].filter((rate) => known.rates.has(String(rate)));
  // "od dnia 16 października 2026 r." in the demand and "Na dzień 30 grudnia 2026 r. odsetki wynoszą 193,48 zł" below it.
  const datesIn = (line: string, before = "") => [...numericPeriods(line).matchAll(new RegExp(`${before}(?<![\\d.])(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})(?!\\d)`, "giu"))].map((match) => Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  const starts = [...new Set(clean.split("\n").flatMap((line) => datesIn(line, "(?<![\\p{L}])od\\s+(?:dnia\\s+)?")))].slice(0, 6);
  const daysSince = (line: string): number[] => /odset/iu.test(line) ? datesIn(line).flatMap((to) => starts.filter((from) => to > from).map((from) => (to - from) / DAY + 1)) : [];
  // The demand sums up what the table below counts ("odsetki za okres od 1 października do 30 grudnia", "ok. 2,53 zł"):
  // a line about interest, or a row of the table, is counted for every period the answer names, not only its own.
  const named = [...new Set(calculations.split("\n").flatMap((line) => [...daysOf(line)]))].slice(0, 12);
  const interestRows = !statedRates.length ? [] : [...new Set(calculations.split("\n"))].flatMap((line) => {
    // A line with its own rate is counted by that rate, also on a sum the letter derived ("10 045,62 zł | 9,25% | 76 | 193,48 zł"
    // after a part payment went to interest first, live 2026-12-30: the right sum became a field).
    const own = statedAmounts(line).filter((item) => item.key.endsWith("P")).map((item) => keyValue(item.key)).filter((rate) => known.rates.has(String(rate)));
    const days = [...daysOf(line), ...daysSince(line), ...(/(?:za\s+(?:każdy|jeden)\s+(?:kolejny\s+|dalszy\s+)?dzień|dziennie)(?![\p{L}])/iu.test(line) ? [1] : []), ...(/odset|^\s*\|/iu.test(line) ? named : [])];
    // "10,63 zł za każdy dzień" is one day's interest, whatever periods the table below names.
    const sums = moneyIn(line).map((item) => ({ value: cents(keyValue(item.key)), daily: /^\*{0,2}\s*(?:za\s+(?:każdy|jeden)\s+(?:kolejny\s+|dalszy\s+)?dzień|dziennie)(?![\p{L}])/iu.test(line.slice(item.end)) }));
    return days.length ? [{ days, rates: own.length ? own : statedRates, sums }] : [];
  });
  const interestCounted = new Set<number>();
  const acceptInterest = () => {
    // Never interest on interest counted here (art. 482 § 1 KC).
    const bases = stated.filter((value) => known.money.has(value) && !interestCounted.has(value));
    for (const { days, rates, sums } of interestRows) {
      const possible = (daily: boolean) => new Set((daily ? [1] : days).flatMap((count) => rates.flatMap((rate) => bases.flatMap((base) => [365, 366].map((year) => Math.round((base * rate * count) / 100 / year))))));
      const [periods, oneDay] = [possible(false), possible(true)];
      for (const { value, daily } of sums) if ((daily ? oneDay : periods).has(value)) {
        if (!known.money.has(value)) interestCounted.add(value);
        known.money.add(value);
        counted.add(value);
      }
    }
  };
  const chosen = new Set([...known.money].filter((value) => !given.has(value)));
  for (const value of counted) known.money.add(value);
  const periodInterest = new Set([...periods.values()].flatMap((share) => known.amounts.map((amount) => cents(amount * share))));
  const equations = [
    ...[...calculations.matchAll(EQUATION), ...calculations.matchAll(TABLE_EQUATION)].map((match) => [match[0], match[1]!, match[2]!] as const),
    ...[...calculations.matchAll(RESULT_FIRST)].map((match) => [match[0], match[2]!, match[1]!] as const)
  ];
  // "14 × 2% = 28% wynagrodzenia netto": a share counted from the case's daily rate and a number of days.
  for (const match of calculations.matchAll(PERCENT_EQUATION)) {
    const days = valueOf(match[1]!);
    if (known.rates.has(String(valueOf(match[2]!))) && operandKnown(match[1]!) && Math.abs(days * valueOf(match[2]!) - valueOf(match[3]!)) < 0.006) {
      known.rates.add(String(valueOf(match[3]!)));
    }
  }
  const stated = [...new Set(moneyIn(clean).map((item) => cents(keyValue(item.key))))];
  const results = new Set<number>();
  for (let round = 0, size = -1; round < 5 && size !== known.money.size; round += 1) {
    size = known.money.size;
    acceptInterest();
    for (const match of equations) {
      const operands = [...match[1]!.replace(new RegExp(NOTE, "gu"), "").matchAll(new RegExp(`(?:${NUMBER})(?:\\s*%)?`, "gu"))].map((item) => item[0]);
      const value = evaluate(match[1]!);
      if (value !== null && operands.every(operandKnown) && Math.abs(value - valueOf(match[2]!)) < 0.011) {
        known.money.add(cents(valueOf(match[2]!)));
        results.add(cents(valueOf(match[2]!)));
      }
    }
    // A total of the letter's own sourced items, and a sum rounded up to full złote (the value in dispute).
    // With the interest of single periods the report counts: "227,12 zł" of an invoice is 64,87 zł and 162,25 zł.
    const items = [...new Set([...stated.filter((value) => known.money.has(value)).slice(0, 16), ...[...counted].slice(0, 8)])];
    let totals = new Set<number>(items);
    for (let depth = 0; depth < 2; depth += 1) totals = new Set([...totals, ...[...totals].flatMap((total) => items.map((item) => total + item))]);
    for (const total of listTotals(clean, (line) => moneyIn(line).map((item) => cents(keyValue(item.key))).filter((value) => known.money.has(value)))) totals.add(total);
    for (const total of columnTotals(clean, (cell) => moneyIn(cell).map((item) => cents(keyValue(item.key))).find((value) => known.money.has(value)))) totals.add(total);
    // "142 000,00 zł netto, czyli 174 660,00 zł brutto": at a VAT rate the case or a source gives.
    for (const sentence of clean.split("\n").flatMap(sentencesOf).filter((item) => NET_AND_GROSS.test(item))) {
      const sums = moneyIn(sentence).map((item) => cents(keyValue(item.key)));
      const factors = VAT_RATES.filter((rate) => known.rates.has(String(rate))).map((rate) => 1 + rate / 100);
      for (const sum of sums) {
        if (sums.some((base) => base !== sum && known.money.has(base) && factors.some((factor) => Math.abs(base * factor - sum) < 1.5 || Math.abs(base / factor - sum) < 1.5))) known.money.add(sum);
      }
    }
    // What is left of one after another ("at least 13 712,00 zł stays due": 14 450 less 738).
    for (const whole of items) for (const part of items) if (whole > part) totals.add(whole - part);
    // "czwartą część, czyli 1 558 zł": the quarter of 5% of the value in dispute, rounded up as the court counts it.
    for (const sentence of clean.split("\n").flatMap(sentencesOf).filter((item) => /czwart\p{L}*\s+częś/iu.test(item))) {
      for (const item of moneyIn(sentence)) {
        const fee = keyValue(item.key);
        if (items.some((value) => value > 2_000_000 && (Math.ceil(value / 8_000) === fee || Math.ceil(Math.ceil(value / 2_000) / 4) === fee))) known.money.add(cents(fee));
      }
    }
    for (const value of stated) {
      if (totals.has(value) || (value % 100 === 0 && [...totals, ...results].some((total) => total < value && value - total < 100))) known.money.add(value);
    }
  }

  const found = new Set<string>();
  for (const match of clean.matchAll(RATE)) if (!known.rates.has(String(valueOf(match[0])))) found.add(match[0]);
  for (const line of clean.split("\n")) {
    const ratios = new Set(ratioKeysOnLine(line));
    for (const sentence of sentencesOf(line)) {
      if (SHARE.test(sentence)) {
        // The sum the share is of may stand in the sentence itself ("1 480,00 zł, to jest 1% wynagrodzenia netto").
        const parts = [...known.amounts, ...moneyIn(sentence).filter((entry) => known.money.has(cents(keyValue(entry.key)))).map((entry) => keyValue(entry.key))];
        for (const item of statedAmounts(sentence).filter((entry) => entry.key.endsWith("P"))) {
          // "ok. 8,3%" is rounded to the place it is written to.
          const rounded = /(?:ok\.|około)\s*$/iu.test(sentence.slice(0, item.start));
          const near = rounded ? 0.5 / 10 ** (/,(\d+)/u.exec(item.text)?.[1]?.length ?? 0) + 0.0001 : 0.006;
          if (parts.some((part) => known.amounts.some((whole) => part < whole && Math.abs((part / whole) * 100 - keyValue(item.key)) < near))) ratios.add(item.key);
        }
      }
      if (OWN_CHOICE.test(sentence) || FEE.test(sentence) || !sources.provisionsRead(sentence)) continue;
      for (const item of statedAmounts(sentence)) {
        const written = new RegExp(NUMBER, "u").exec(item.text)?.[0];
        if (!written) continue;
        if (/,\d{4}$/u.test(written)) continue;
        if (item.key.endsWith("Z") && !known.money.has(cents(keyValue(item.key)))) found.add(written);
        if (item.key.endsWith("P") && !known.rates.has(String(keyValue(item.key))) && !ratios.has(item.key) && ![50, 100].includes(keyValue(item.key))) found.add(`${written}%`);
      }
    }
  }
  const rates = [...clean.matchAll(RATE)].filter((match) => known.rates.has(String(valueOf(match[0])))).map((match) => `${match[0]}Z`);
  return { figures: [...found], derived: [...new Set([...stated.filter((value) => known.money.has(value) && !given.has(value) && !chosen.has(value)).map(keyOfCents), ...rates])] };
}

/**
 * The answer with a field in place of every unsourced figure it writes into the letter; the rest as written. A
 * correction to the stored letter is judged with it: a figure the earlier step wrote with no mark passed its check.
 */
export function fieldUnsourcedFigures(answer: string, sources: FigureSources, stored: string | null = null): FieldedFigures {
  const text = answer.replace(/\r\n?/gu, "\n");
  const ranges = letterRanges(text);
  if (!ranges.length) return { text: answer, figures: [], derived: [] };
  const step = text.includes(PLEADING_START) || stored ? pleadingStepText(text, stored) : null;
  const whole = step?.kind === "FULL" ? step.text : ranges.map((range) => text.slice(range.from, range.to)).join("\n");
  const passed = (stored ?? "").split("\n").filter((line) => !line.includes("NIEWERYFIKOWANE")).join("\n");
  // The attack's corrections quote the block of the same answer: a figure that block no longer has goes from the quote too.
  const quoted = text.includes(PLEADING_START) ? rangesOf(text, OLD_WORDING) : [];
  const review = reviewFigures(whole, passed ? { ...sources, readTexts: [...sources.readTexts, passed] } : sources, text);
  // Only what this answer writes: a marked figure of the stored letter keeps its mark.
  const own = ranges.map((range) => text.slice(range.from, range.to)).join("\n").replace(/\u00a0|\u202f/gu, " ");
  // A sum in a sentence about a settlement is the party's choice and may still be the case's arithmetic ("1 954,38 zł");
  // so may one the previous answer already carried (interest marked in the letter corrected next, live 2026-12-30).
  // The notes under the letter count too ("Kapitał wyniósłby wtedy 10 045,62 zł"); there a round sum may be a fee, so it stays to the marks.
  const derived = [...new Set([...review.derived, ...reviewFigures(whole, sources, text, true).derived, ...reviewFigures(text, sources, "", true).derived.filter((key) => key.includes(","))])];
  const figures = review.figures.filter((figure) => own.includes(figure.replace(/%$/u, "")));
  if (!figures.length) return { text: answer, figures: [], derived };
  let out = text;
  for (const range of [...ranges, ...quoted].sort((a, b) => b.from - a.from)) {
    out = `${out.slice(0, range.from)}${withFields(out.slice(range.from, range.to), figures)}${out.slice(range.to)}`;
  }
  return { text: out, figures, derived };
}

function withFields(passage: string, figures: readonly string[]): string {
  let letter = passage;
  const spaced = (value: string) => escaped(value).replace(/ /gu, "[ \\u00a0\\u202f]");
  // Longest first: "14 292,87" is not "292,87".
  for (const figure of [...figures].sort((a, b) => b.length - a.length)) {
    const rate = /^\d{1,2},\d{4}$/u.test(figure);
    const percent = figure.endsWith("%");
    // Neutral fields, as the letter markup asks (never "[UZUPEŁNIJ …]" in the file).
    const field = rate ? "[Kurs waluty ze źródła]" : percent ? "[Stopa ze źródła]" : "[Kwota do ustalenia] zł";
    const number = percent ? `${spaced(figure.slice(0, -1))}\\s*%` : `${spaced(figure)}(?:\\s*(?:zł(?:otych)?|PLN)(?![\\p{L}]))?`;
    letter = letter.replace(
      new RegExp(`(?<![\\d,.]|\\d[ \\u00a0\\u202f])${number}(?![\\d]|,\\d)(?:\\s*⚠️?\\uFE0F?\\s*\\[NIEWERYFIKOWANE[^\\]\\r\\n]*\\])?(?:(\\*{0,2})\\s*\\((?:słownie:?\\s*)?\\p{L}[^()\\d]*?(?:złot|grosz|\\d{2}\\/100)[^()]*\\))?`, "gu"),
      (_found, bold?: string) => `${field}${bold ?? ""}`
    );
  }
  return letter;
}

/** Exchange rates of the text a source or the case gives, and the sums their line counts from euro by them, as amount keys. */
export function sourcedRates(text: string, given: readonly string[]): string[] {
  const read = new Set(given.flatMap((item) => [...item.matchAll(/(?<![\d,.])\d{1,2}[.,]\d{4}(?![\d]|[.,]\d)/gu)].map((match) => String(valueOf(match[0])))));
  const keys = new Set<string>();
  for (const line of text.split("\n")) {
    const rates = [...line.matchAll(RATE)].map((match) => match[0]).filter((rate) => read.has(String(valueOf(rate))));
    const euros = [...line.matchAll(new RegExp(`(?<![\\d,.])(${NUMBER})\\s*(?:euro|EUR|€)(?![\\p{L}])`, "giu"))].map((match) => valueOf(match[1]!));
    for (const rate of rates) {
      keys.add(`${rate}Z`);
      for (const euro of euros) keys.add(keyOfCents(cents(euro * valueOf(rate))));
    }
  }
  // "rekompensata 425,07 zł" in a table, its "100 euro" and the rate read at the NBP standing elsewhere or only in the
  // source: the product of the two all the same (live court analysis 2026-12-31).
  const named = [...new Set([...text.matchAll(new RegExp(`(?<![\\d,.])(${NUMBER})\\s*(?:euro|EUR|€)(?![\\p{L}])`, "giu"))].map((match) => valueOf(match[1]!)))].slice(0, 10);
  const counted = new Set([...text.matchAll(/(?<![\d,.])\d{1,3}(?:[ \u00a0\u202f]?\d{3})*,\d{2}(?=\s*zł)/gu)].map((match) => keyOfCents(cents(valueOf(match[0])))));
  for (const euro of named) for (const rate of read) {
    const key = keyOfCents(cents(euro * Number(rate)));
    if (Number(rate) > 1 && counted.has(key)) keys.add(key);
  }
  return [...keys];
}

/** Rates of interest an earlier answer gave with the minister's notice and no mark ("9,25% (M.P. 2026 poz. 367)"), as keys. */
export function earlierNoticeRates(earlier: string): string[] {
  return [...new Set(earlier.split("\n").filter((line) => /M\.\s?P\.\s*(?:z\s*)?\d{4}/u.test(line) && /odset|stop[aąęy](?![\p{L}])/iu.test(line))
    .flatMap((line) => statedAmounts(line)).filter((item) => item.key.endsWith("P")).map((item) => item.key))];
}

const COUNTED_LINE = /odset|aliment|zaległ|składk|zasił|emerytur|(?<![\p{L}])(?:razem|łącznie)(?![\p{L}])/iu;

/**
 * Sums an earlier answer counted and rates of interest that follow from the acts, both unmarked there: the corrected
 * letter repeats them without counting again (live 2026-12-30: "193,48 zł" right in the first turn, ⚠️ in the second).
 * `earlier` comes from earlierSourcedLines, so a marked or refused figure is not in it.
 */
export function earlierCountedKeys(earlier: string, statutory: (rate: number) => boolean): string[] {
  return [...new Set(earlier.split("\n").flatMap((line) => statedAmounts(line).map((item) => item.key).filter((key) =>
    key.endsWith("Z") ? key.includes(",") || COUNTED_LINE.test(line) : key.endsWith("P") && /odset|stop[aąęy](?![\p{L}])|w\s+stosunku\s+rocznym/iu.test(line) && statutory(keyValue(key)))))];
}

const WARNING = "w piśmie wstawiono pola zamiast liczb bez źródła";

/**
 * Lines of the thread's earlier answers whose rates and statutory sums passed that turn's checks: a rate
 * read from the NBP in one step stays in the letter corrected in the next one, whose tools do not read it
 * again. A line with a mark, and a figure an earlier turn turned into a field, carry nothing.
 */
export function earlierSourcedLines(query: string): string {
  const answers = query.split(/\n\n(?=Użytkownik: |Asystent: )/u).filter((part) => part.startsWith("Asystent: "));
  const refused = answers.flatMap((answer) => [...answer.matchAll(new RegExp(`${WARNING} \\(([^)]*)\\)`, "gu"))].flatMap((match) => match[1]!.split("; ")));
  const rates = answers.flatMap((answer) => [...answer.matchAll(VERIFIED_RATE)].map((match) => match[0].trim()));
  return [...rates, ...answers
    .flatMap((answer) => answer.split("\n"))
    .filter((line) => !line.includes("NIEWERYFIKOWANE") && !line.includes(WARNING) && (amountMatches(line).length > 0 || RATE_LINE.test(line) || /\d\s*%[^\n]*w\s+stosunku\s+rocznym/iu.test(line)) && !refused.some((figure) => line.includes(figure)))]
    .join("\n");
}

export const unsourcedFiguresWarning = (figures: readonly string[]): string =>
  `⚠️ Kontrola aplikacji: ${WARNING} (${figures.slice(0, 8).join("; ")}${figures.length > 8 ? ` i ${figures.length - 8} innych` : ""}). Podaj wartość ze źródła, a kwoty zostaną przeliczone.`;
