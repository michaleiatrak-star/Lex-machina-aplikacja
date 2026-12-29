import { documentProvenance, type DocumentKind } from "./document-kind.js";

// What each case document sets by itself: the amounts written in their function ("Razem", "Do
// zapłaty") and measured quantities. A letter repeating them is no source: a demand took its sums and
// even the name of an offer from the client's own complaint (lawyer's report, 2026-12-29). No model call.

/** "6 361,20", "6.361,20", "6361.20", "10 000" as one value: "6361,2" never differs from "6361,20". */
export function moneyValue(text: string): string {
  const number = text.replace(/[^\d,.]/gu, "").replace(/[,.]+$/u, "");
  const decimal = /[,.](\d{1,2})$/u.exec(number);
  const whole = (decimal ? number.slice(0, decimal.index) : number).replace(/[,.]/gu, "").replace(/^0+(?=\d)/u, "");
  const cents = (decimal?.[1] ?? "").padEnd(2, "0");
  return cents === "00" ? whole : `${whole},${cents}`;
}

const SPACE = "[ \\u00a0\\u202f]";
const NUMBER = `\\d{1,3}(?:${SPACE}\\d{3})+\\.\\d{2}(?!\\d)|\\d{1,3}(?:(?:${SPACE}|\\.)\\d{3})+(?:,\\d{1,2})?|\\d+(?:[,.]\\d{1,2})?`;
// What is measured or counted in a bill of any trade: energy, volume, distance, weight, working hours.
const UNIT = "kWh|MWh|GJ|m³|m3|m²|m2|mb|km|kg|t|litr(?:y|ów)?|godz\\.?|godzin\\p{L}*|rbh|r-g|szt\\.?";
const CURRENCY = "(?:zł|złotych|PLN)(?![\\p{L}])";
// With its currency on either side, or with grosze (a table's column gives the currency once, in its heading).
const WRITTEN_MONEY = new RegExp(`(?<![\\p{L}\\d,.])(?:(?:PLN|zł)\\s*(${NUMBER})(?![\\d])|(${NUMBER})\\s*${CURRENCY}|((?:\\d{1,3}(?:(?:${SPACE}|\\.)\\d{3})+|\\d{1,7}),\\d{2}|(?:\\d{1,3}(?:${SPACE}\\d{3})+|\\d{3,7})\\.\\d{2})(?![\\d%]|[.,]\\d|\\s*(?:%|${UNIT}|h)(?![\\p{L}])))`, "gu");

export type WrittenMoney = { value: string; start: number; end: number };

/** Every sum of a document, however it is written ("6361,20" of an invoice's table, "PLN 6 361.20"). */
export function writtenMoney(text: string): WrittenMoney[] {
  return [...text.matchAll(WRITTEN_MONEY)].map((match) => ({ value: moneyValue(match[1] ?? match[2] ?? match[3]!), start: match.index, end: match.index + match[0].length }));
}

const FUNCTION_BEFORE = /(?<![\p{L}])(?:razem|ogółem|łącznie|suma|do\s+zapłaty|należność|wartość|cena|koszt\p{L}*|kwota|brutto|zapłacono|pozostało)(?![\p{L}])[^\n\d]{0,40}$/iu;

/** Whether the sum stands in its function in this document ("Razem brutto: 6 361,20"). */
export function inFunction(text: string, at: number): boolean {
  return FUNCTION_BEFORE.test(text.slice(Math.max(0, at - 80), at));
}

const TOTAL = new RegExp(`(?<![\\p{L}])(razem(?:\\s+(?:brutto|do\\s+zapłaty))?|ogółem|łącznie|suma|do\\s+zapłaty|zapłacono|pozostało(?:\\s+do\\s+zapłaty)?|wartość\\s+brutto|cena\\s+brutto|kwota\\s+brutto|koszt\\s+całkowity)(?![\\p{L}])[^\\n\\d]{0,40}?(${NUMBER})\\s*(${CURRENCY})?`, "giu");
const QUANTITY = new RegExp(`(?<![\\p{L}\\d,.])(${NUMBER})\\s*(${UNIT})(?![\\p{L}\\d])`, "gu");

export type SourceFigure = { text: string; value: string; unit: string };

/** The figures a source document sets: at most `limit`, totals first, then the quantities measured. */
export function sourceFigures(text: string, limit = 5): SourceFigure[] {
  const found: SourceFigure[] = [];
  const add = (label: string, number: string, unit: string) => {
    const value = moneyValue(number);
    if (!value || found.some((item) => item.value === value && item.unit === unit)) return;
    found.push({ text: `${label}${number.replace(/\s+/gu, " ")} ${unit}`, value, unit });
  };
  for (const match of text.matchAll(TOTAL)) {
    // "Razem 3 osoby", "Razem 23%" are no sums: a currency or grosze.
    // "Zapłacono 14.04.2026", "do zapłaty 10-05-2026": the day of a date is no sum.
    if (/^[.\/-]\s*\d/u.test(text.slice(match.index + match[0].length))) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const unit = match[3] ? undefined : new RegExp(`^\\s*(${UNIT})(?![\\p{L}\\d])`, "u").exec(after)?.[1];
    if (/^\s*%/u.test(after) || (!unit && !match[3] && !/[,.]\d{2}$/u.test(match[2]!))) continue;
    add(`${match[1]!.toLocaleLowerCase("pl").replace(/\s+/gu, " ")}: `, match[2]!, unit ?? "zł");
  }
  // No total named: the only quantity of its unit is the document's result; several are its rows.
  if (!found.length) {
    const quantities = [...text.matchAll(QUANTITY)].map((match) => ({ number: match[1]!, unit: match[2]! }));
    for (const item of quantities) if (quantities.filter((other) => other.unit === item.unit).every((other) => moneyValue(other.number) === moneyValue(item.number))) add("", item.number, item.unit);
  }
  return found.slice(0, limit);
}

const CLAIMS = /(?<![\p{L}])(?:wezwani\p{L}*\s+do\s+zapłaty|wzywam\p{L}*|poz(?:ew|wu|wie)|wykaz\p{L}*\s+roszcze\p{L}*|roszcze\p{L}*|rozliczeni\p{L}*|żądam\p{L}*|domagam\p{L}*)(?![\p{L}])/iu;

export type SourceDocument = { label: string; figures: readonly SourceFigure[] };

/**
 * The reverse review of a list of claims (rule M-4): source documents none of whose figures the answer
 * carries. Only for an answer that states claims with sums; a question about one document is not one.
 */
export function unusedSourceDocuments(answer: string, documents: readonly SourceDocument[]): SourceDocument[] {
  if (!CLAIMS.test(answer)) return [];
  const sums = new Set(writtenMoney(answer).map((item) => item.value));
  if (sums.size < 2) return [];
  const numbers = new Set([...answer.matchAll(new RegExp(`(?<![\\d,.])(${NUMBER})(?!\\d)`, "gu"))].map((match) => moneyValue(match[1]!)));
  const withFigures = documents.filter((document) => document.figures.length);
  const unused = withFigures.filter((document) => !document.figures.some((figure) => numbers.has(figure.value)));
  // None of them used: the claims rest on something else than these documents.
  return unused.length < withFigures.length ? unused : [];
}

export const unusedSourcesWarning = (documents: readonly SourceDocument[]): string =>
  `⚠️ Kontrola aplikacji: dokumenty źródłowe z kwotami lub ilościami, których odpowiedź nie uwzględnia: ${documents.slice(0, 6).map((document) => `${document.label} (${document.figures.slice(0, 2).map((figure) => figure.text).join(", ")})`).join("; ")}. Dodaj pozycję albo wskaż powód pominięcia.`;

/** 0 the document that sets the figure, 1 a ruling or decision, 2 unrecognised, 3 a letter that only repeats it. */
export function sourceRank(kind: DocumentKind): number {
  return { ZRODLO: 0, ROZSTRZYGNIECIE: 1, INNE: 2, PISMO: 3 }[documentProvenance(kind)];
}

/** A sum counted in the answer from its other sums ("6 361,20 + 10 000 = 16 361,20"): no document holds it. */
export function isSumOf(value: string, others: readonly string[]): boolean {
  const cents = (item: string) => Math.round(Number(item.replace(",", ".")) * 100);
  const wanted = cents(value);
  const parts = [...new Set(others)].filter((item) => item !== value).map(cents).filter((item) => item > 0 && item < wanted).slice(0, 12);
  for (let choice = 1; choice < 1 << parts.length; choice += 1) {
    if ((choice & (choice - 1)) === 0) continue;
    let sum = 0;
    for (let index = 0; index < parts.length; index += 1) if (choice & (1 << index)) sum += parts[index]!;
    if (sum === wanted) return true;
  }
  return false;
}

/** The answer's own calculation in quotation marks („859,20 kWh × cena = ⬛ zł”), never a document's words. */
export const isFormula = (quote: string): boolean => /[×⬛=]|\d\s*[*·]\s*[\d\p{L}]/u.test(quote);
