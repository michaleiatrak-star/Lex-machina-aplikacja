import { plainText } from "./eli/readers.js";
import { firstWordDate } from "./polish-dates.js";
import type { CaseLawCard } from "./case-law-db.js";

/**
 * PrawMi (prawmi.pl): rulings of SN, NSA, WSA and the common courts, read under the licence its
 * owner granted (user 2026-12-09: download, storage, processing and use in the RAG). A secondary
 * base: a ruling held from an official source is not stored again from PrawMi, and an official
 * ruling stored later removes PrawMi's copy (case-law-db.ts dropSecondary).
 *
 * Read politely: the sitemap of rulings robots.txt points to (/api/sitemap-rulings?page=N), then one
 * ruling page at a time (/orzeczenie/<slug>, allowed by robots.txt), with the sync's pause between
 * requests.
 */
export const PRAWMI_ORIGIN = "https://prawmi.pl";
export const prawmiSitemapUrl = (page: number): string => `${PRAWMI_ORIGIN}/api/sitemap-rulings?page=${page}`;
export const prawmiRulingUrl = (slug: string): string => `${PRAWMI_ORIGIN}/orzeczenie/${slug}`;

export type PrawmiEntry = { slug: string; lastmod: string | null };

/** The rulings a sitemap page lists. */
export function prawmiSitemap(xml: string): PrawmiEntry[] {
  const entries: PrawmiEntry[] = [];
  for (const match of xml.matchAll(/<url>([\s\S]*?)<\/url>/gu)) {
    const loc = /<loc>\s*https?:\/\/(?:www\.)?prawmi\.pl\/orzeczenie\/([^<\s/?#]+)\s*<\/loc>/u.exec(match[1]!);
    if (!loc) continue;
    const lastmod = /<lastmod>\s*(\d{4}-\d{2}-\d{2})/u.exec(match[1]!);
    entries.push({ slug: decodeURIComponent(loc[1]!), lastmod: lastmod?.[1] ?? null });
  }
  return entries;
}

export type PrawmiRuling = Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256"> & { text: string };

// Repertories whose base the address alone tells ("ii-fsk-432-23", "iii-kk-326-26", "i-aca-1578-22");
// one used by more than one court ("Cz": SN and a regional court) is left to the page.
const ADMINISTRATIVE_REPERTORY = new Set(["sa", "sab", "fsk", "osk", "gsk", "ops", "fps", "gps", "fsp", "osp", "gsp"]);
const SUPREME_REPERTORY = new Set(["kk", "kzp", "ksp", "csk", "cskp", "czp", "cnp", "cnpp", "pk", "pzp", "psk", "pskp", "uk", "uzp", "usk", "unp", "nsnk", "nsnp", "nsnz", "nsnc", "nsk", "nzp", "nsp", "kio"]);
const COMMON_REPERTORY = new Set(["aca", "acz", "aga", "agz", "apa", "apz", "aua", "auz", "aka", "akz", "ca", "ga", "pa", "ua", "ka", "nc", "ns", "c", "gc", "gns", "gnc", "u", "p", "k", "w", "rc", "rca", "rcz", "nkp", "gu", "gup", "gr", "gzp"]);

/** The official base of a ruling by its address on PrawMi, when the repertory tells it; null otherwise. */
export function prawmiSourceOf(slug: string): "SN" | "CBOSA" | "SP" | null {
  const tokens = slug.toLowerCase().split("-").filter((token) => /^\p{L}+$/u.test(token) && !/^[ivx]+$/u.test(token));
  if (tokens.some((token) => ADMINISTRATIVE_REPERTORY.has(token))) return "CBOSA";
  const repertory = tokens[0];
  if (!repertory || repertory === "kio") return null;
  if (SUPREME_REPERTORY.has(repertory)) return "SN";
  if (COMMON_REPERTORY.has(repertory)) return "SP";
  return null;
}

/** "Naczelny Sąd Administracyjny" -> "ADMINISTRATIVE": the court types the official sources use. */
export function prawmiCourtType(court: string): string {
  if (/^Sąd Najwyższy/iu.test(court)) return "SUPREME";
  if (/Sąd Administracyjny/iu.test(court)) return "ADMINISTRATIVE";
  if (/Trybunał Konstytucyjny/iu.test(court)) return "CONSTITUTIONAL_TRIBUNAL";
  if (/Krajowa Izba Odwoławcza/iu.test(court)) return "KIO";
  return "COMMON";
}

const fieldText = (html: string): string => plainText(html).replace(/\s+/gu, " ").trim();

/** The "Dane orzeczenia" fields: label -> value. */
function prawmiFields(html: string): Map<string, string> {
  const start = html.indexOf('id="section-dane"');
  const end = html.indexOf('id="section-tresc"', start);
  const fields = new Map<string, string>();
  if (start < 0) return fields;
  const part = html.slice(start, end > start ? end : undefined);
  for (const match of part.matchAll(/<span class="block[^"]*uppercase[^"]*">([^<]+)<\/span><span[^>]*>([\s\S]*?)<\/span><\/div>/gu)) {
    fields.set(fieldText(match[1]!), fieldText(match[2]!));
  }
  return fields;
}

/** The full text: the ruling-content block (an official HTML part, or SP's xPart XML), as plain text. */
function prawmiText(html: string): string {
  const at = html.indexOf('<div class="ruling-content">');
  if (at < 0) return "";
  const body = html.slice(at + '<div class="ruling-content">'.length);
  const ends = ['<div class="absolute bottom-0', "<button", "</section>"].map((mark) => body.indexOf(mark)).filter((index) => index >= 0);
  const content = body.slice(0, ends.length ? Math.min(...ends) : undefined);
  return plainText(
    content
      .replace(/<\?xml[\s\S]*?\?>/gu, "")
      // SP's xPart: each text unit and heading on its own line.
      .replace(/<\/x(?:Text|Name|Unit|Block|Row|Cell|Lst|LstItem|Title)>/gu, "\n")
      .replace(/<\/?(?:td|span|section)[^>]*>/gu, (tag) => (tag.startsWith("</td") ? "\n" : " "))
  ).replace(/\n{3,}/gu, "\n\n");
}

/** The LD+JSON Article of the page (court and date when the fields are missing). */
function prawmiArticle(html: string): { headline?: string; datePublished?: string; author?: { name?: string } } | null {
  for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gu)) {
    try {
      const value = JSON.parse(match[1]!) as { "@type"?: string };
      if (value["@type"] === "Article") return value as never;
    } catch {
      // not this one
    }
  }
  return null;
}

/**
 * The ruling's date. PrawMi gives the day of the ruling ("2025-12-05") or, for some common-court
 * rulings, the moment it was published ("2024-08-08 19:30:04.0 CEST", for a ruling of 8 May 2024):
 * then the day is read from the text's heading ("Dnia 8 maja 2024 r.").
 */
export function prawmiDate(value: string | undefined, text: string): string | null {
  const day = /^(\d{4}-\d{2}-\d{2})(\s+\d)?/u.exec(value ?? "");
  if (day && !day[2]) return day[1]!;
  const heading = text.slice(0, 1500);
  const dated = /\b(?:Dnia|dnia)\s+(\d{1,2}\s+\p{L}+\s+\d{4})\s*r/u.exec(heading);
  return (dated ? firstWordDate(dated[1]!) : null) ?? firstWordDate(heading) ?? day?.[1] ?? null;
}

/** A ruling page as a card and its text; null when the page holds no ruling. */
export function prawmiRuling(html: string, slug: string): PrawmiRuling | null {
  const fields = prawmiFields(html);
  const article = prawmiArticle(html);
  const signature = fields.get("Sygnatura") ?? /<h1[^>]*>([^<]+)<\/h1>/u.exec(html)?.[1]?.trim();
  const text = prawmiText(html);
  if (!signature || text.length < 40) return null;
  const court = fields.get("Sąd") ?? article?.author?.name ?? "";
  const division = fields.get("Wydział");
  const judges = (fields.get("Sędziowie") ?? "")
    // Names are sometimes glued ("Paweł KowalskiTomasz Kolanowski").
    .split(/,\s*|(?<=\p{Ll})(?=\p{Lu}\p{Ll})/u)
    .map((name) => name.replace(/\s*\([^)]*\)\s*$/u, "").replace(/^sędzia\s+/iu, "").trim())
    .filter((name, index, all) => name.length > 2 && all.indexOf(name) === index);
  const bases = (fields.get("Podstawy prawne") ?? "").split(/;\s*/u).map((item) => item.trim()).filter(Boolean);
  const tags = /<p[^>]*>Słowa kluczowe<\/p>\s*<div[^>]*>([\s\S]*?)<\/div>/u.exec(html)?.[1] ?? "";
  const keywords = [...tags.matchAll(/<a[^>]*>([^<]+)<\/a>/gu)].map((match) => fieldText(match[1]!)).filter(Boolean);
  const thesis = fieldText(/<article id="section-teza"[\s\S]*?<\/header>([\s\S]*?)<section data-testid="ruling-question-box"/u.exec(html)?.[1] ?? "");
  return {
    source: "PRAWMI",
    sourceId: slug,
    court,
    courtType: prawmiCourtType(court),
    division: division && division !== court ? division : null,
    signatures: [fieldText(signature)],
    date: prawmiDate(fields.get("Data orzeczenia") ?? article?.datePublished, text),
    kind: fields.get("Rodzaj orzeczenia") ?? null,
    judges,
    keywords,
    legalBases: bases,
    summary: thesis.length > 20 ? thesis : null,
    url: prawmiRulingUrl(slug),
    modified: null,
    text
  };
}
