import { withEliMirror } from "./eli/eli-mirror.js";
import { LocalPdfTextExtractor } from "./pdf-text-extractor.js";

// Monitor Polski, read from Sejm ELI (PDF only). The rates of statutory interest are announced there: a claim
// counted by its date needs every announcement of the period, and the model asked for "M.P. 2025 poz. 602"
// got the act of the same position in Dziennik Ustaw (live 2026-12-25).

const ELI_ACTS = "https://api.sejm.gov.pl/eli/acts";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_TEXT_CHARS = 4_000;
const MAX_ANNOUNCEMENTS = 16;

type EliFetch = (url: string, init?: RequestInit) => Promise<Response>;
export type MonitorText = { eli: string; reference: string; title: string; text: string; sourceUrl: string };
export type InterestKind = "COMMERCIAL" | "DELAY" | "CAPITAL";

const TITLES: Record<InterestKind, RegExp> = {
  COMMERCIAL: /wysokości odsetek ustawowych za opóźnienie w transakcjach handlowych\s*$/iu,
  DELAY: /wysokości odsetek ustawowych za opóźnienie\s*$/iu,
  CAPITAL: /wysokości odsetek ustawowych\s*$/iu
};

/** "M.P. z 2025 r. poz. 602", "MP/2025/602" as an ELI; null for any other reference. */
export function monitorEli(reference: string): string | null {
  const match =
    /(?<![\p{L}])M\.?\s?P\.?\s*(?:z\s*)?(\d{4})\s*(?:r\.?)?\s*,?\s*(?:nr\s*\d+\s*,?\s*)?poz\.?\s*(\d{1,5})(?!\d)/iu.exec(reference) ??
    /(?<![\p{L}])MP\/(\d{4})\/(\d{1,5})(?!\d)/iu.exec(reference);
  return match ? `MP/${match[1]}/${Number(match[2])}` : null;
}

/** The kind of statutory interest whose rates are asked for; null for a statute that only regulates interest. */
export function interestKind(act: string): InterestKind | null {
  if (/ustaw[ay]\s+(?:z\s+dnia|o\s)|(?<![\p{L}])art\.|kodeks/iu.test(act) || !/odset\p{L}+\s+ustawow\p{L}+/iu.test(act)) return null;
  if (/transakcj\p{L}+\s+handlow/iu.test(act)) return "COMMERCIAL";
  return /opóźnieni/iu.test(act) ? "DELAY" : "CAPITAL";
}

type FigureSource = { asked: RegExp; query: string; title: RegExp; publisher?: "DU"; yearly?: RegExp };

// Sums announced every quarter or year (limits of a pensioner's income, contribution base, lowest pension, wages): never
// kept here, always read from the announcement in force on the day asked (live demand 2026-12-30). First match wins.
const FIGURES: readonly FigureSource[] = [
  { asked: /roczn\p{L}*\s+(?:kwot\p{L}*\s+)?graniczn\p{L}*|graniczn\p{L}*\s+kwot\p{L}*\s+przychod\p{L}*\s+(?:dla|za)|rozliczeni\p{L}*\s+przychod/iu, query: "granicznych kwot przychodu dla", title: /granicznych kwot przychodu dla \d{4}/iu, yearly: /przychodu dla (\d{4})/iu },
  { asked: /kwot\p{L}*\s+(?:graniczn\p{L}*\s+)?przychod|graniczn\p{L}*\s+kwot\p{L}*\s+przychod|70\s*%.{0,12}130\s*%/iu, query: "kwot przychodu odpowiadających", title: /kwot przychodu odpowiadających 70/iu },
  { asked: /najniższ\p{L}*\s+(?:emerytur|rent)|maksymaln\p{L}*\s+zmniejsze|dodat\p{L}*\s+pielęgnacyjn|woln\p{L}*\s+od\s+(?:egzekucji|potrąceń)/iu, query: "najniższej emerytury", title: /kwoty najniższej emerytury/iu },
  { asked: /ograniczeni\p{L}*\s+roczn\p{L}*\s+podstaw|30-?krotno|trzydziestokrotno|prognozowan\p{L}*\s+przeciętn/iu, query: "ograniczenia rocznej podstawy wymiaru", title: /ograniczenia rocznej podstawy wymiaru składek/iu, yearly: /w roku (\d{4})/iu },
  { asked: /waloryzacj\p{L}*\s+(?:emerytur|rent)/iu, query: "wskaźnika waloryzacji emerytur i rent", title: /wskaźnika waloryzacji emerytur i rent/iu, yearly: /w (\d{4}) r/iu },
  { asked: /minimaln\p{L}*\s+(?:wynagrodzeni|stawk\p{L}*\s+godzinow|płac)/iu, query: "minimalnego wynagrodzenia za pracę oraz wysokości minimalnej stawki godzinowej", title: /minimalnego wynagrodzenia za pracę oraz wysokości minimalnej stawki godzinowej w \d{4}/iu, publisher: "DU", yearly: /w (\d{4}) r\.?\s*$/iu },
  { asked: /przeciętn\p{L}*\s+(?:miesięczn\p{L}*\s+)?wynagrodzeni\p{L}*.{0,40}(?:kwarta)/iu, query: "przeciętnego wynagrodzenia w", title: /przeciętnego wynagrodzenia w \p{L}+ kwartale \d{4}/iu },
  { asked: /przeciętn\p{L}*\s+(?:miesięczn\p{L}*\s+)?wynagrodzeni/iu, query: "przeciętnego wynagrodzenia w gospodarce narodowej", title: /przeciętnego wynagrodzenia w gospodarce narodowej w \d{4} r\.?\s*$/iu },
  { asked: /zasił\p{L}*\s+dla\s+bezrobotn/iu, query: "zasiłku dla bezrobotnych", title: /wysokości zasiłku dla bezrobotnych/iu },
  { asked: /zasił\p{L}*\s+pogrzebow/iu, query: "zasiłku pogrzebowego", title: /kwoty zasiłku pogrzebowego/iu }
];

/** The announced figure asked for by its name; null for a statute or any other act. */
export function figureKind(act: string): FigureSource | null {
  if (/ustaw[ay]\s+(?:z\s+dnia|o\s)|(?<![\p{L}])art\.|kodeks|poz\.\s*\d/iu.test(act)) return null;
  return FIGURES.find((item) => item.asked.test(act)) ?? null;
}

const RETRY_DELAY_MS = 400;
const texts = new Map<string, MonitorText>();
export const clearMonitorTexts = (): void => texts.clear();

export class MonitorPolski {
  constructor(
    private readonly fetcher: EliFetch,
    private readonly pdf: { extract(data: Uint8Array): Promise<{ text: string }> } = new LocalPdfTextExtractor()
  ) {}

  private async get(path: string, accept: string): Promise<Response> {
    const ask = () => withEliMirror(this.fetcher)(`${ELI_ACTS}/${path}`, {
      headers: { Accept: accept, "User-Agent": "LexMachina-monitor-polski/1.0" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    // A dropped connection or a passing 5xx is asked once more: one such failure left a report with no rate of interest,
    // read without trouble a minute later (live report 2026-12-29).
    let response = await ask().catch(() => null);
    if (!response || response.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      response = await ask();
    }
    if (!response.ok) throw new Error(`ELI_HTTP_${response.status}`);
    return response;
  }

  /** A published item: its title and the beginning of its text (an announcement in full). */
  async read(eli: string): Promise<MonitorText> {
    const held = texts.get(eli);
    if (held) return held;
    const [, year, position] = eli.split("/");
    const [meta, file] = await Promise.all([
      this.get(eli, "application/json").then((response) => response.json() as Promise<{ title?: unknown }>),
      this.get(`${eli}/text.pdf`, "application/pdf").then((response) => response.arrayBuffer())
    ]);
    const { text } = await this.pdf.extract(new Uint8Array(file));
    const item: MonitorText = {
      eli,
      reference: `${eli.startsWith("DU/") ? "Dz.U." : "M.P."} ${year} poz. ${position}`,
      title: String(meta.title ?? ""),
      text: text.replace(/\s+/gu, " ").trim().slice(0, MAX_TEXT_CHARS),
      sourceUrl: `${ELI_ACTS}/${eli}/text.pdf`
    };
    if (!item.title || !item.text) throw new Error("MONITOR_POLSKI_TEXT_EMPTY");
    texts.set(eli, item);
    return item;
  }

  /** The announcements of a figure in force on the day given: the one of its year, or the two newest until that day. */
  async figures(source: FigureSource, day: string): Promise<MonitorText[]> {
    const query = `search?publisher=${source.publisher ?? "MP"}&title=${encodeURIComponent(source.query)}&limit=500`;
    const found = (await (await this.get(query, "application/json")).json()) as { items?: Array<{ ELI?: string; title?: string; announcementDate?: string }> };
    const all = (found.items ?? [])
      .filter((item) => item.ELI && item.announcementDate && source.title.test(item.title ?? ""))
      .sort((a, b) => b.announcementDate!.localeCompare(a.announcementDate!));
    const ofYear = source.yearly ? all.filter((item) => source.yearly!.exec(item.title!)?.[1] === day.slice(0, 4)) : [];
    // An announcement often starts to apply weeks later ("od dnia 1 grudnia"), so the one before it comes along.
    const wanted = ofYear.length ? ofYear.slice(0, 2) : all.filter((item) => item.announcementDate! <= day).slice(0, 2)
      // The one before it only when it is recent: a sum of 2010 beside the present one misleads.
      .filter((item, index, list) => index === 0 || Date.parse(list[0]!.announcementDate!) - Date.parse(item.announcementDate!) < 400 * 86_400_000);
    return Promise.all(wanted.map((item) => this.read(item.ELI!)));
  }

  /** The announcements of one kind of interest from the rate in force on the day given to the newest one, oldest first. */
  async interest(kind: InterestKind, from: string): Promise<{ items: MonitorText[]; earlier: boolean }> {
    const query = `search?publisher=MP&title=${encodeURIComponent("wysokości odsetek ustawowych")}&limit=500`;
    const found = (await (await this.get(query, "application/json")).json()) as { items?: Array<{ ELI?: string; title?: string; announcementDate?: string }> };
    const all = (found.items ?? [])
      .filter((item) => item.ELI && item.announcementDate && TITLES[kind].test(item.title ?? ""))
      .sort((a, b) => b.announcementDate!.localeCompare(a.announcementDate!));
    const before = all.findIndex((item) => item.announcementDate! <= from);
    const wanted = all.slice(0, before < 0 ? all.length : before + 1);
    const items = await Promise.all(wanted.slice(0, MAX_ANNOUNCEMENTS).map((item) => this.read(item.ELI!)));
    return { items: items.reverse(), earlier: before < 0 || wanted.length > MAX_ANNOUNCEMENTS };
  }
}
