// Dates as Polish texts write them: "15 marca 2025 r.", "15.03.2025", "2025-03-15". One month
// table and one calendar check (2026-12: merged from eight parsers; before, only one rejected
// 31.02, two read "wrzesnia" without the diacritic, some missed "Marca" at a capital).

const MONTH_NUMBER: Record<string, number> = {
  stycznia: 1, lutego: 2, marca: 3, kwietnia: 4, maja: 5, czerwca: 6, lipca: 7, sierpnia: 8,
  września: 9, wrzesnia: 9, października: 10, pazdziernika: 10, listopada: 11, grudnia: 12
};
/** The month words (genitive, with or without diacritics) for a pattern; use with the "i" flag. */
export const MONTH_WORDS = "stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|wrze[sś]nia|pa[zź]dziernika|listopada|grudnia";

/** "marca" -> 3, "Wrzesnia" -> 9; null when not a month word. */
export function monthNumber(word: string): number | null {
  return MONTH_NUMBER[word.toLocaleLowerCase("pl")] ?? null;
}

/** yyyy-mm-dd of a real calendar day (no 31.02), years 1000-2999; null otherwise. */
export function isoDate(year: number | string, month: number | string, day: number | string): string | null {
  const [y, m, d] = [Number(year), Number(month), Number(day)];
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d) || y < 1000 || y > 2999 || m < 1 || m > 12 || d < 1) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const WORD_DATE = new RegExp(String.raw`(?<!\d)(\d{1,2})\s+(${MONTH_WORDS})\s+(\d{4})(?!\d)`, "giu");
const NUMERIC_DATE = /(?<![\d.])(\d{1,2})[./-](\d{1,2})[./-]((?:1[89]|2\d)\d{2})(?!\d)/gu;
const ISO_DATE = /(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/gu;

/** "z dnia 16 czerwca 2005 r." -> "2005-06-16": the first date written with a month word. */
export function firstWordDate(text: string): string | null {
  for (const match of text.matchAll(WORD_DATE)) {
    const value = isoDate(match[3]!, monthNumber(match[2]!) ?? 0, match[1]!);
    if (value) return value;
  }
  return null;
}

/** Every date in a text, in the order written, each once per place (word, d.m.yyyy, ISO). */
export function datesIn(text: string): string[] {
  const found: Array<{ at: number; value: string }> = [];
  for (const match of text.matchAll(WORD_DATE)) {
    const value = isoDate(match[3]!, monthNumber(match[2]!) ?? 0, match[1]!);
    if (value) found.push({ at: match.index, value });
  }
  for (const match of text.matchAll(NUMERIC_DATE)) {
    const value = isoDate(match[3]!, match[2]!, match[1]!);
    if (value) found.push({ at: match.index, value });
  }
  for (const match of text.matchAll(ISO_DATE)) {
    const value = isoDate(match[1]!, match[2]!, match[3]!);
    if (value) found.push({ at: match.index, value });
  }
  return found.sort((a, b) => a.at - b.at).map((item) => item.value);
}
