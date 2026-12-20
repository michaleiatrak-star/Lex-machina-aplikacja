import type { CoreActRecord, CoreLawIndex } from "./core-law-index.js";
import { normalizeArticleId } from "./source-anchor.js";

/**
 * In-app preview of a provision from the local copy of the official ELI text:
 * the whole article with the cited unit (§ / ust.) marked and anchored, so
 * the preview opens on the passage the answer relies on.
 */
export const PROVISION_ANCHOR = "lex-provision";

const ELI_IN_URL = /\/eli\/acts\/(DU|MP)\/(\d{4})\/(\d{1,6})(?:\/|$)/;
const ARTICLE = /\bart\.?\s*(\d+[a-z]{0,4}(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]{0,4}|\[\d+[a-z]{0,4}\])?)(?![\p{L}\d])/iu;
const PARAGRAPH = /§\s*(\d+[a-z]{0,3}(?:[¹²³⁴⁵⁶⁷⁸⁹⁰]+|\s*\[\d+\])?)/;
const SECTION = /\bust\.?\s*(\d+[a-z]{0,3})\b/i;
// Act named after the article: "art. 233 KK", "art. 415 k.c.", "art. 6 ustawy o VAT".
const ACT_AFTER = /\bart\.?\s*\d+[a-z]{0,4}(?:\s*(?:§|ust\.?|pkt|lit\.?)\s*\d+[a-z]{0,3})*\s+(.+)$/i;

export type ProvisionReference = { act: string | null; eli: string | null; article: string; unit: string | null };

export function provisionReference(claim: string, sourceUrl?: string): ProvisionReference | null {
  const article = ARTICLE.exec(claim)?.[1];
  if (!article) return null;
  const eli = sourceUrl ? ELI_IN_URL.exec(sourceUrl) : null;
  const paragraph = PARAGRAPH.exec(claim)?.[1];
  const section = paragraph ? undefined : SECTION.exec(claim)?.[1];
  return {
    act: ACT_AFTER.exec(claim)?.[1]?.trim() || null,
    eli: eli ? `${eli[1]}/${eli[2]}/${Number(eli[3])}` : null,
    article: normalizeArticleId(article),
    unit: paragraph ? `§ ${paragraph}` : section ? `ust. ${section}` : null
  };
}

// The ELI copy writes "§ 2¹" as "§ 2 [1] ."; without that mark § 2 ran on into § 2¹–§ 2³ (art. 25 KP).
const superscript = (label: string) => label.replace(/\s*\[(\d+)\]/gu, (_, digits: string) => [...digits].map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]).join(""));

// Offsets of the cited unit in the article text (same layout as articleUnits).
export function unitRange(text: string, unit: string | null): { start: number; end: number } | null {
  if (!unit) return null;
  // The dot of a reference ("… oraz art. 124.", "w ust. 3.") ends no sentence: the number after it is
  // the reference's target, not a new unit (legal-cite-pl #14: "ust. 3" read the "3." ending ust. 2).
  // "Art. 5." of the heading is no unit either.
  const marks = [...text.matchAll(/(?:^|\n|(?<!(?:^|[^\p{L}])(?:[Aa]rt|[Uu]st|poz|[Pp]ar|pkt|lit))\.\s)[ \t]*(?<!(?:^|[^\p{L}])(?:[Aa]rt|[Uu]st|poz|[Pp]ar|pkt|lit)\.\s*)(§\s*\d+[a-z]{0,3}(?:[¹²³⁴⁵⁶⁷⁸⁹⁰]+|\s*\[\d+\])?|\d+[a-z]{0,3}(?:[¹²³⁴⁵⁶⁷⁸⁹⁰]+|\s*\[\d+\])?)\s?\.\s/gu)].map((match) => ({
    label: match[1]!.startsWith("§") ? superscript(match[1]!).replace(/\s+/g, " ") : `ust. ${superscript(match[1]!)}`,
    start: match.index! + match[0].indexOf(match[1]!)
  }));
  const at = marks.findIndex((mark) => mark.label === superscript(unit));
  if (at < 0) return null;
  return { start: marks[at]!.start, end: marks[at + 1]?.start ?? text.length };
}

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export type ProvisionPreview = {
  kind: "html";
  html: string;
  anchor: string;
  eli: string;
  article: string;
  unit: string | null;
  unitFound: boolean;
  copyFetchedAt: string;
  sourceUrl: string;
};

export function provisionPreview(
  index: Pick<CoreLawIndex, "currentRecord" | "resolve">,
  claim: string,
  sourceUrl?: string
): ProvisionPreview | null {
  const reference = provisionReference(claim, sourceUrl);
  if (!reference) return null;
  let record: CoreActRecord | null = reference.eli ? index.currentRecord(reference.eli) : null;
  if (!record && reference.act) {
    const ref = index.resolve(reference.act);
    record = ref ? index.currentRecord(ref.eli) : null;
  }
  const text = record?.articles[reference.article];
  if (!record || !text) return null;

  const range = unitRange(text, reference.unit);
  const marked = range
    ? `${escapeHtml(text.slice(0, range.start))}<mark id="${PROVISION_ANCHOR}">${escapeHtml(text.slice(range.start, range.end))}</mark>${escapeHtml(text.slice(range.end))}`
    : `<mark id="${PROVISION_ANCHOR}">${escapeHtml(text)}</mark>`;
  const anchor = record.articleAnchors?.[reference.article];
  const official = anchor ? `${record.sourceUrl}#${anchor}` : record.sourceUrl;
  const label = `art. ${reference.article}${reference.unit ? ` ${reference.unit}` : ""}`;
  const html = [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    `<title>${escapeHtml(label)} — ${escapeHtml(record.title)}</title>`,
    "<style>body{font-family:Calibri,Arial,sans-serif;margin:16px;line-height:1.5;font-size:14px}",
    "h1{font-size:1.1em;margin:0 0 4px}.sub{color:#555;font-size:12px;margin:0 0 12px}",
    "pre{white-space:pre-wrap;font-family:inherit;margin:0}",
    "mark{background:#fff1a8;padding:2px 0;scroll-margin-top:40px}</style></head><body>",
    `<h1>${escapeHtml(record.title)}</h1>`,
    `<p class="sub">Lokalna kopia tekstu z Sejm ELI ${escapeHtml(record.eli)}, pobrana ${escapeHtml(record.fetchedAt.slice(0, 10))}. ` +
      `Zaznaczono: ${escapeHtml(label)}${reference.unit && !range ? " (jednostki nie wyodrębniono, zaznaczono cały artykuł)" : ""}. ` +
      `Oficjalny tekst: ${escapeHtml(official)}</p>`,
    `<pre>${marked}</pre>`,
    "</body></html>"
  ].join("");
  return {
    kind: "html",
    html,
    anchor: PROVISION_ANCHOR,
    eli: record.eli,
    article: reference.article,
    unit: reference.unit,
    unitFound: !reference.unit || Boolean(range),
    copyFetchedAt: record.fetchedAt,
    sourceUrl: official
  };
}
