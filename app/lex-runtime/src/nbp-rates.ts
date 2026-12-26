import { activeCountry } from "./jurisdiction.js";

// The average euro rate of the last working day of the month before a due month (art. 10 ust. 1a of the act on late
// payment in commercial transactions): a letter that claims the compensation needs it, and from memory it is a guess.

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const WORDED = new RegExp(`(?<!\\d)\\d{1,2}\\s+(${MONTHS.join("|")})\\s+(\\d{4})(?!\\d)`, "giu");
const NUMERIC = /(?<!\d)(?:\d{1,2}[./](\d{1,2})[./](\d{4})|(\d{4})-(\d{2})-\d{2})(?!\d)/gu;
const NEEDED = /(?<![\p{L}])(?:euro|rekompensat\p{L}*)(?![\p{L}])/iu;
/** The months of a case are few; more dates than this mean a long file, and the most frequent months win. */
export const RATE_MONTHS = 8;

/** The months (YYYY-MM) named in the text, the most frequent first. */
export function monthsNamed(text: string): string[] {
  const counts = new Map<string, number>();
  const add = (year: string, month: number) => {
    if (month < 1 || month > 12) return;
    const key = `${year}-${String(month).padStart(2, "0")}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  for (const match of text.matchAll(WORDED)) add(match[2]!, MONTHS.indexOf(match[1]!.toLocaleLowerCase("pl")) + 1);
  for (const match of text.matchAll(NUMERIC)) add(match[2] ?? match[3]!, Number(match[1] ?? match[4]));
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, RATE_MONTHS).map(([month]) => month).sort();
}

type Rates = { rates?: Array<{ no?: string; effectiveDate?: string; mid?: number }> };

/** One line per month named in the text: the rate that applies to a claim due in it. Only the months leave the application. */
export async function euroRatesForDueMonths(text: string, fetcher: typeof fetch = fetch, today = new Date()): Promise<string> {
  if (activeCountry() !== "PL" || !NEEDED.test(text)) return "";
  const lines = await Promise.all(monthsNamed(text).map(async (month) => {
    const [year, number] = month.split("-").map(Number) as [number, number];
    const end = new Date(Date.UTC(year, number - 1, 0));
    if (end >= today || year < 2003) return "";
    const day = (date: Date) => date.toISOString().slice(0, 10);
    const start = new Date(end.getTime() - 10 * 86_400_000);
    try {
      const response = await fetcher(`https://api.nbp.pl/api/exchangerates/rates/a/eur/${day(start)}/${day(end)}/?format=json`, { signal: AbortSignal.timeout(8_000) });
      const last = response.ok ? ((await response.json()) as Rates).rates?.at(-1) : undefined;
      if (typeof last?.mid !== "number" || !last.effectiveDate) return "";
      return `- wymagalność w miesiącu ${month}: ${last.mid.toFixed(4).replace(".", ",")} zł za 1 euro, kurs z ${last.effectiveDate} (tabela nr ${last.no ?? "?"})`;
    } catch {
      return "";
    }
  }));
  return lines.filter(Boolean).join("\n");
}
