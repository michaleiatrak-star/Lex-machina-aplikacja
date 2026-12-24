/**
 * Dzisiejsza data (YYYY-MM-DD) w czasie polskim (Europe/Warsaw), nie w UTC:
 * o 00:30 w dniu wejścia w życie noweli UTC wskazuje jeszcze dzień poprzedni.
 */
const WARSAW_DATE = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function todayWarsaw(now: number | string | Date = Date.now()): string {
  const moment = now instanceof Date ? now : new Date(now);
  return WARSAW_DATE.format(moment);
}

/**
 * The turn with today's date after it (the cached part before it stays the same). No model was told
 * the date: ChatGPT called 31.10.2026 "the future" on 23.12.2026 and refused a demand letter (live test).
 */
export function withToday(content: string, now?: number | string | Date): string {
  return `${content}\n\n[DATA DZISIEJSZA (zegar aplikacji): ${todayWarsaw(now)}]`;
}
