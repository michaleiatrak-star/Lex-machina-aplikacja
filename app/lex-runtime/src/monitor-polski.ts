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

const texts = new Map<string, MonitorText>();
export const clearMonitorTexts = (): void => texts.clear();

export class MonitorPolski {
  constructor(
    private readonly fetcher: EliFetch,
    private readonly pdf: { extract(data: Uint8Array): Promise<{ text: string }> } = new LocalPdfTextExtractor()
  ) {}

  private async get(path: string, accept: string): Promise<Response> {
    const response = await withEliMirror(this.fetcher)(`${ELI_ACTS}/${path}`, {
      headers: { Accept: accept, "User-Agent": "LexMachina-monitor-polski/1.0" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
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
      reference: `M.P. ${year} poz. ${position}`,
      title: String(meta.title ?? ""),
      text: text.replace(/\s+/gu, " ").trim().slice(0, MAX_TEXT_CHARS),
      sourceUrl: `${ELI_ACTS}/${eli}/text.pdf`
    };
    if (!item.title || !item.text) throw new Error("MONITOR_POLSKI_TEXT_EMPTY");
    texts.set(eli, item);
    return item;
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
