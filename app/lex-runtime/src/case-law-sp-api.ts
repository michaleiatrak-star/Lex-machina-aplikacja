import type { CaseLawCard } from "./case-law-db.js";
import { spCourtName, spDivisionName } from "./case-law-sp-courts.js";
import { decodeEntities } from "./eli/readers.js";

/**
 * The official interface of the common courts' portal (the Court of Appeal in Wrocław runs both): the
 * list of every ruling with its dates, the text and the record. No picture code, which the portal's own
 * pages ask for after some 20 texts. First source of the common courts' base (user 2027-01-01); the
 * portal's pages are read only when the interface does not answer.
 */
export const SP_API_HOST = "apiorzeczenia.wroclaw.sa.gov.pl";
const API = `https://${SP_API_HOST}/ncourt-api`;
export const SP_API_PAGE = 500;
/** No ruling was published earlier (the interface's own list, 2027-01-01). */
export const SP_API_FIRST = "2012-01-01";

export type SpApiItem = { id: string; signature: string; date: string | null; published: string | null; updated: string | null; court: string; form: string | null };
/** `date` is the day of the ruling; `publicationDate` and `lastUpdate` are moments, so their upper limit is the next day. */
export type SpApiRange = { by: "date" | "publicationDate" | "lastUpdate"; from: string; to: string };

const DATE_FILTER = { date: "date", publicationDate: "publicationDate", lastUpdate: "lastUpdate" } as const;
export const spApiListUrl = (range: SpApiRange, offset: number, limit = SP_API_PAGE): string =>
  `${API}/judgements?limit=${limit}&offset=${offset}&sort=date-asc&${DATE_FILTER[range.by]}From=${range.from}&${DATE_FILTER[range.by]}To=${range.to}`;
export const spApiSignatureUrl = (signature: string, limit = 50): string => `${API}/judgements?limit=${limit}&offset=0&signature=${encodeURIComponent(signature)}`;
export const spApiTextUrl = (id: string): string => `${API}/judgement/content?id=${encodeURIComponent(id)}`;
export const spApiRecordUrl = (id: string): string => `${API}/judgement/details?id=${encodeURIComponent(id)}`;

const plain = (value: string): string => decodeEntities(value.replace(/<[^>]+>/gu, "")).replace(/\s+/gu, " ").trim();
const field = (xml: string, name: string): string | null => plain(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "u").exec(xml)?.[1] ?? "") || null;
const fields = (xml: string, name: string): string[] => [...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "gu"))].map((match) => plain(match[1]!)).filter(Boolean);
// The moments are in Polish time already: "2013-12-04 01:00:00.0 CET".
const day = (value: string | null): string | null => /^\d{4}-\d{2}-\d{2}/u.exec(value ?? "")?.[0] ?? null;

export function spApiList(xml: string): { total: number; items: SpApiItem[] } {
  const total = /<judgements\b[^>]*\btotal="(\d+)"/u.exec(xml)?.[1];
  // Another answer (a maintenance page) is not "no rulings".
  if (total === undefined) throw new Error("SP_API_SCHEMA_DRIFT: wykaz Portalu Orzeczeń bez liczby orzeczeń");
  const items: SpApiItem[] = [];
  for (const [, item] of xml.matchAll(/<judgement>([\s\S]*?)<\/judgement>/gu)) {
    const id = field(item!, "id");
    const signature = field(item!, "signature");
    if (id && signature) items.push({ id, signature, date: day(field(item!, "date")), published: day(field(item!, "publicationDate")), updated: day(field(item!, "lastUpdate")), court: field(item!, "courtId") ?? "", form: field(item!, "type") });
  }
  return { total: Number(total), items };
}

/** The ruling's text: paragraphs and the numbers of points each in a line of their own. */
export function spApiText(xml: string): string {
  // The first name is the file's own ("Wyrok+Uzasadnienie"), not the ruling's.
  const body = xml.replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->/gu, "").replace(/^\s*<xPart\b[^>]*>\s*<xName\b[^>]*>[^<]*<\/xName>/u, "");
  return decodeEntities(body
    .replace(/\s*\n\s*/gu, " ")
    .replace(/<xName\b[^>]*\bxSffx="([^"]*)"[^>]*>([\s\S]*?)<\/xName>/gu, "\n$2$1 ")
    .replace(/<\/(?:xText|xTitle|xName|xUnit|xBlock|xClmn|xRow)>|<xBRx?\b[^>]*>/gu, "\n")
    .replace(/<[^>]+>/gu, ""))
    .replace(/[ \t\u00a0]+/gu, " ").replace(/ *\n[ \n]*/gu, "\n").trim();
}

const FORMS: Record<string, string> = { SENTENCE: "Wyrok", DECISION: "Postanowienie", RESOLUTION: "Uchwała", REGULATION: "Zarządzenie", REASON: "Uzasadnienie" };

/** A court opened after the list of names was made: its name from the head of its own ruling. */
const courtInText = (text: string): string | null => /^[^\n]*?Sąd (?:Rejonowy|Okręgowy|Apelacyjny)(?: (?!Wydział|[IVX]+(?!\p{L}))(?:dla|w|we|\p{Lu}[\p{L}\p{Pd}]*))+/mu.exec(text.slice(0, 1_000))?.[0].replace(/^.*?(?=Sąd )/u, "") ?? null;

export function spApiCard(item: SpApiItem, record: string | null, text: string | null): Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256"> {
  const form = (item.form ?? "").split(",")[0]!.trim();
  return {
    source: "SP", sourceId: item.id, court: spCourtName(item.id) ?? courtInText(text ?? "") ?? "Sąd powszechny", courtType: "COMMON", division: spDivisionName(item.id), signatures: [item.signature],
    date: item.date, kind: FORMS[form] ?? (form || null), judges: record ? fields(record, "judge") : [], keywords: record ? fields(record, "themePhrase") : [],
    legalBases: record ? fields(record, "legalBasis") : [], summary: record ? field(record, "thesis") : null,
    url: `https://orzeczenia.ms.gov.pl/details/$N/${item.id}`, modified: item.updated ?? item.published
  };
}
