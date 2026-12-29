import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { applyArticleChanges, type ArticleChange } from "./amendment-instructions.js";
import {
  DEFAULT_PDF_MAX_BYTES,
  LocalPdfTextExtractor,
  PdfTextExtractionError,
  type PdfTextExtractor
} from "./pdf-text-extractor.js";
import { provisionExcerpt } from "./provision-excerpt.js";
import { articleWording, extractPageFootnotes } from "./core-law-footnotes.js";
import { todayWarsaw } from "./warsaw-date.js";
import {
  anchoredUrl,
  htmlUnitFragment,
  pageFragment,
  pdfArticlePage
} from "./source-anchor.js";
import type {
  VerificationKind,
  VerificationRecord
} from "./verification-ledger.js";
import { withEliMirror } from "./eli/eli-mirror.js";


// Extracted texts of immutable ELI PDFs (see the fetch below); a few acts, the largest ~2.6 MB of text.
const PDF_TEXT_CACHE_MAX = 12;

// A Dz.U. text in ELI (…/DU/<year>/<pos>/text.pdf) never changes once published: its extracted text
// is kept on disk too (user 2026-12-03: "raz pobrany dokument z sieci używaj dalej"). The version
// in the file name changes with the extraction rules, so an older extraction is not reused.
const PDF_TEXT_DISK_VERSION = 1;
const PDF_TEXT_DISK_MAX = 400;
type CachedPdfText = { body: string; pageTexts?: string[]; footnotes: Record<string, string> };
let pdfTextDir: string | null = null;

export function configurePdfTextCache(dir: string | null): void {
  pdfTextDir = dir;
}

function pdfTextFile(key: string): string | null {
  return pdfTextDir ? path.join(pdfTextDir, `v${PDF_TEXT_DISK_VERSION}-${createHash("sha256").update(key).digest("hex").slice(0, 40)}.json`) : null;
}

function readPdfTextFromDisk(key: string): CachedPdfText | undefined {
  const file = pdfTextFile(key);
  if (!file) return undefined;
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8")) as CachedPdfText & { key?: string };
    return value.key === key && typeof value.body === "string" && value.body.length > 0
      ? { body: value.body, ...(Array.isArray(value.pageTexts) ? { pageTexts: value.pageTexts } : {}), footnotes: value.footnotes ?? {} }
      : undefined;
  } catch {
    return undefined;
  }
}

function writePdfTextToDisk(key: string, value: CachedPdfText): void {
  const file = pdfTextFile(key);
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ key, ...value }), "utf8");
    fs.renameSync(temporary, file);
    const files = fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith(".json"));
    if (files.length > PDF_TEXT_DISK_MAX) {
      const byAge = files.map((name) => ({ name, at: fs.statSync(path.join(path.dirname(file), name)).mtimeMs })).sort((a, b) => a.at - b.at);
      for (const old of byAge.slice(0, files.length - PDF_TEXT_DISK_MAX)) fs.rmSync(path.join(path.dirname(file), old.name), { force: true });
    }
  } catch {
    // the text stays in memory; only the next start converts the PDF again
  }
}

export type LegalSourceFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export type LegalSourceVerificationRequest = {
  claim: string;
  kind: VerificationKind;
  url: string;
  toolCallId: string;
  expectedTitle?: string;
  // The consolidated text prints a change of this article not yet in force (ELI relations):
  // verified only when its footnotes say which wording is in force today.
  requireFootnoteWording?: boolean;
  // The date the wording is chosen for (historical mode); today by default.
  asOf?: string;
  // Amendments in force after the consolidated text that change this article (their own text):
  // the evidence is the wording after them, not the consolidated text's.
  articleChanges?: ReadonlyArray<ArticleChange & { eli: string; from?: string }>;
};

export type LegalSourceVerificationResult = {
  record: VerificationRecord;
  matched: boolean;
  host: string;
};

const NSA_WSA_SNAPSHOT_HOSTS = new Set<string>([
  "nsa.gov.pl",
  "orzeczenia.nsa.gov.pl"
]);

export const OFFICIAL_LEGAL_SOURCE_HOSTS = [
  "eli.gov.pl",
  "isap.sejm.gov.pl",
  "api.sejm.gov.pl",
  "orzeczenia.ms.gov.pl",
  "www.orzeczenia.ms.gov.pl",
  "nsa.gov.pl",
  "orzeczenia.nsa.gov.pl",
  "sn.pl",
  "www.sn.pl",
  // Monitor Polski: official journal, R1 like Dziennik Ustaw (ELI serves it as MP/...).
  "monitorpolski.gov.pl",
  "www.monitorpolski.gov.pl"
] as const;

const OFFICIAL_SOURCE_HOSTS = new Set<string>([
  ...OFFICIAL_LEGAL_SOURCE_HOSTS
]);

const MAX_SOURCE_CHARS = 2_000_000;
export const MAX_EVIDENCE_CHARS = 12_000;

function decodeHtmlEntities(
  value: string
): string {
  const named: Record<string, string> = {
    nbsp: " ",
    sect: "§",
    amp: "&",
    quot: '"',
    apos: "'",
    lt: "<",
    gt: ">"
  };

  return value.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/giu,
    (match, token: string) => {
      const lower = token.toLocaleLowerCase("en");
      if (lower.startsWith("#x")) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(code)
          ? String.fromCodePoint(code)
          : match;
      }
      if (lower.startsWith("#")) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(code)
          ? String.fromCodePoint(code)
          : match;
      }
      return named[lower] ?? match;
    }
  );
}

// "Art. 11<sup>1</sup>", "art. 11¹" and "art. 11^1" are one unit, never Art. 11 or Art. 111.
const SUPERSCRIPT_DIGITS: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9" };
export function superscriptsAsCaret(value: string): string {
  return value
    .replace(/<sup\b[^>]*>\s*(\d{1,3})\s*<\/sup>/giu, "^$1")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, (digits) => `^${[...digits].map((digit) => SUPERSCRIPT_DIGITS[digit]).join("")}`)
    // The PDF text extractor writes a superscript as " [1] " ("Art. 449 [1] .").
    // One with a letter too ("Art. 505 [29a] ." is art. 505²⁹ᵃ k.p.c., live 2026-12-29: never confirmed).
    .replace(/(\d)\s*\[(\d{1,3}[a-z]{0,2})\](?=\s|[.,;§)]|$)/gu, "$1^$2")
    .replace(/(\d)\s+\^(\d)/gu, "$1^$2");
}

const SOURCE_FETCH_TIMEOUT_MS = 60_000;

// A whole act's text is worked out once, not for every provision read from it (a pleading's check went over the
// same code a dozen times and held the server for seconds, live pleading 2026-12-22). The last few acts are kept.
const LARGE_TEXT = 20_000;
const LARGE_TEXTS_KEPT = 8;

function oncePerLargeText(work: (value: string) => string): (value: string) => string {
  const kept = new Map<string, string>();
  return (value) => {
    if (value.length < LARGE_TEXT) return work(value);
    const found = kept.get(value);
    const result = found ?? work(value);
    kept.delete(value);
    kept.set(value, result);
    if (kept.size > LARGE_TEXTS_KEPT) kept.delete(kept.keys().next().value!);
    return result;
  };
}

const readableText = oncePerLargeText(readableTextOf);
const normalize = oncePerLargeText(normalizeOf);

function readableTextOf(value: string): string {
  return decodeHtmlEntities(
    superscriptsAsCaret(value)
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
      .replace(/<\s*(?:br\b[^>]*|\/?(?:body|main|section|article|header|footer|title|p|div|li|tr|td|th|h[1-6])\b[^>]*)>/giu, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(
    /[.*+?^$()|[\]\\{}]/g,
    (match) => "\\" + match
  );
}
// The structure heading of the next part ("Rozdział 1", "CZĘŚĆ WOJSKOWA" and its title) and a
// stray journal note ("(Dz. U. poz. 1638).") at the end of an article are not its text
// (legal-cite-pl b6113a5: k.p.c. art. 15, k.k. art. 316, k.c. art. 430 in older t.j.).
const STRUCTURE_HEADING = /^(?:DZIAŁ|Dział|ROZDZIAŁ|Rozdział|ODDZIAŁ|Oddział|TYTUŁ|Tytuł|KSIĘGA|Księga|CZĘŚĆ|Część)(?=\s|$)[^\n]*$|^[A-ZĄĆĘŁŃÓŚŹŻ][A-ZĄĆĘŁŃÓŚŹŻ ]{3,60}$/u;
const STRAY_JOURNAL_NOTE = /^\(Dz\.\s*U\.[^)]{0,60}\)\.?$/u;
export function withoutTrailingStructure(section: string): string {
  const lines = section.replace(/\s+$/u, "").split("\n");
  // From the end: a stray note, or a heading (and the short title lines after it).
  for (let at = lines.length - 1; at > 0; at -= 1) {
    const line = lines[at]!.trim();
    if (STRAY_JOURNAL_NOTE.test(line)) {
      lines.splice(at, 1);
      continue;
    }
    const heading = lines.slice(0, at + 1).findLastIndex((candidate, index) => index > 0 && STRUCTURE_HEADING.test(candidate.trim()));
    if (heading > 0 && lines.slice(heading + 1, at + 1).every((title) => title.trim().length <= 120 && !/[.;:]$/u.test(title.trim()))) {
      lines.splice(heading);
      at = lines.length;
      continue;
    }
    break;
  }
  return lines.join("\n");
}

export function articleSection(
  claim: string,
  body: string
): string | null {
  const article = articleToken(claim);
  if (!article) return null;

  const readable = readableText(body);
  const strictHeading = new RegExp(
    "(?:^|\\n)\\s*Art\\.?\\s+" +
      escapeRegExp(article) +
      "(?=\\s*(?:\\.|§|$))",
    "u"
  );
  const fallbackHeading = new RegExp(
    "\\bArt\\.?\\s+" +
      escapeRegExp(article) +
      "(?=\\s*(?:\\.|§|$))",
    "u"
  );
  // A consolidated text of ELI may swap "l" and "1" in the number ("Art. 5891." for art. 589l,
  // "Art. 61ls." for art. 611s; legal-cite-pl b6113a5, k.p.k. t.j. 2016). Tried only when the
  // number itself is not printed, and only as an article heading at the start of a line.
  const variants = [
    article.replace(/l/gu, "1"),
    ...[...article.matchAll(/1/gu)].map((one) => article.slice(0, one.index) + "l" + article.slice(one.index! + 1))
  ].filter(
    (variant) =>
      variant !== article &&
      // Never a number an ordinary article may have ("70l" is not art. 701): above 1500, or an "l" inside the digits.
      (Number(/^\d+/u.exec(variant)?.[0] ?? 0) > 1500 || /^\d+l[a-z]+$/u.test(variant))
  );
  const swapped = () => {
    for (const variant of variants) {
      const found = new RegExp("(?:^|\\n)\\s*Art\\.?\\s+" + escapeRegExp(variant) + "(?=\\s*(?:\\.|§|$))", "u").exec(readable);
      if (found) return found;
    }
    return null;
  };
  const match =
    strictHeading.exec(readable) ??
    fallbackHeading.exec(readable) ??
    swapped();
  if (!match) return null;

  const start =
    match.index +
    (match[0].startsWith("\n") ? 1 : 0);
  const afterHeading =
    match.index + match[0].length;
  const nextHeading = /\n\s*Art\.?\s+\d+(?:\^\d+)?[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]*(?=\s*(?:\.|§|$))/u.exec(
    readable.slice(afterHeading)
  );
  const end = nextHeading
    ? afterHeading + nextHeading.index
    : readable.length;
  const section = withoutTrailingStructure(readable.slice(start, end)).trim();
  return section ? provisionExcerpt(section, claim, superscriptsAsCaret(claim), MAX_EVIDENCE_CHARS) : null;
}

function normalizeOf(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/giu, " ")
    .replace(/&sect;/giu, "§")
    .replace(/&amp;/giu, "&")
    .normalize("NFKC")
    .toLocaleLowerCase("pl")
    // The register writes "ustawy - Prawo", the act's own text "ustawy – Prawo".
    .replace(/[‐‑–—]/gu, "-")
    .replace(/[.,;:()[\]{}§]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function articleToken(claim: string): string | null {
  const match = superscriptsAsCaret(claim).match(
    /\bart\.?\s+(\d+(?:\^\d+)?[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]*)/iu
  );
  return match?.[1]?.toLocaleLowerCase("pl") ?? null;
}

function journalTokens(claim: string): string[] {
  const normalized = normalize(claim);
  const year = normalized.match(/\b(20\d{2}|19\d{2})\b/u)?.[1];
  const position = normalized.match(/\bpoz\s+(\d+)\b/u)?.[1];
  return [year, position].filter(
    (value): value is string => Boolean(value)
  );
}

function caseSignature(claim: string): string | null {
  const normalized = normalize(
    claim.replace(/^.*?sygn\.?\s*(?:akt\s*)?/iu, "")
  );
  return normalized || null;
}

function titleMatches(
  expectedTitle: string | undefined,
  body: string,
  kind: VerificationKind
): boolean {
  if (kind !== "statute" && kind !== "journal") {
    return true;
  }

  const expected = normalize(expectedTitle ?? "");
  if (expected.length < 4) return false;
  const text = normalize(body);
  if (text.includes(expected)) return true;
  // The promulgated PDF spaces its heading out ("US T AW A z dnia …").
  return kind === "journal" && text.replace(/\s/gu, "").includes(expected.replace(/\s/gu, ""));
}

function journalAddressMatches(claim: string, url: URL): boolean {
  const address = /^\/eli\/acts\/DU\/(\d{4})\/(\d+)(?:\/|$)/u.exec(url.pathname);
  const tokens = journalTokens(claim);
  return Boolean(address) && tokens.length === 2 && tokens[0] === address![1] && tokens[1] === address![2];
}

function matchesClaim(
  claim: string,
  kind: VerificationKind,
  body: string
): boolean {
  const haystack = normalize(body);
  if (!haystack) return false;

  if (kind === "statute") {
    return Boolean(
      articleSection(
        claim,
        body
      )
    );
  }

  if (kind === "journal") {
    const tokens = journalTokens(claim);
    return tokens.length >= 2 && tokens.every((token) =>
      haystack.includes(token)
    );
  }

  if (kind === "case") {
    const signature = caseSignature(claim);
    return Boolean(signature && haystack.includes(signature));
  }

  return haystack.includes(normalize(claim));
}

function evidenceSnippet(
  claim: string,
  kind: VerificationKind,
  body: string
): string | undefined {
  if (kind === "statute") {
    return articleSection(
      claim,
      body
    ) ?? undefined;
  }

  const normalizedBody = normalize(body);
  const needle =
    kind === "case"
      ? caseSignature(claim) ?? normalize(claim)
      : normalize(claim);

  if (!needle) return undefined;
  const index = normalizedBody.indexOf(needle);
  if (index < 0) return undefined;
  const start = Math.max(0, index - 160);
  return normalizedBody
    .slice(start, start + MAX_EVIDENCE_CHARS)
    .trim();
}
function sourceTier(host: string): "R1" | "R2A" {
  return host === "eli.gov.pl" ||
    host === "isap.sejm.gov.pl" ||
    host === "api.sejm.gov.pl"
    ? "R1"
    : "R2A";
}

function isPdfResponse(
  url: URL,
  contentType: string
): boolean {
  return (
    contentType.includes("application/pdf") ||
    url.pathname.toLowerCase().endsWith(".pdf")
  );
}

// " Dz.U. 2023 poz. 2119" for a message about the text that was read (which consolidated text).
function sourceJournal(url: string): string {
  const match = /\/DU\/(\d{4})\/(\d+)\b/u.exec(url);
  return match ? ` Dz.U. ${match[1]} poz. ${match[2]}` : "";
}

export class LegalSourceVerificationError extends Error {
  constructor(
    message: string,
    readonly code:
      | "INVALID_SOURCE_URL"
      | "SOURCE_NOT_OFFICIAL"
      | "SOURCE_FETCH_FAILED"
      | "SOURCE_TOO_LARGE"
      | "UNSUPPORTED_SOURCE_CONTENT"
      | "PDF_EXTRACTION_FAILED",
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "LegalSourceVerificationError";
  }
}


// ELI HTML puts each footnote into a tooltip at its marker ("<a class=\"gloss-link\"><sup>25)</sup>
// <span class=\"tooltip-text\">W brzmieniu ustalonym przez…</span></a>"); readable text had the
// footnote inside the provision. The marker stays as "25 )" (the form the PDF reading gives) and
// the footnote text goes to the map the wording choice reads.
const GLOSS_LINK =
  /<a\b[^>]*class="[^"]*gloss-link[^"]*"[^>]*>\s*<sup>\s*(\d{1,3})\s*\)\s*<\/sup>\s*<span class="tooltip-text">([\s\S]*?)<\/span>\s*<\/a>/giu;

export function htmlFootnotes(html: string): { html: string; footnotes: Record<string, string> } {
  const footnotes: Record<string, string> = {};
  const marked = html.replace(GLOSS_LINK, (_match, number: string, note: string) => {
    footnotes[number] ??= readableText(note).replace(/\s+/gu, " ").trim();
    return ` ${number} )`;
  });
  return { html: marked, footnotes };
}

const REPEALED_ARTICLE = /^Art\.?\s*[^\s.]+\s*\.?\s*\((?:uchylony|uchylona|uchylone|skreślony|pominięty)\)/iu;

export type StatuteWording = {
  evidence: string;
  pending: Array<{ from: string | null; text: string }>;
  unresolved: boolean;
  repealed: boolean;
  footnotes: boolean;
};

/**
 * The article as in force on `today`: of two wordings the consolidated text prints (the current
 * one and one entering into force later, told apart by the footnotes) the current one, a unit
 * added with a future date left out; the later wording comes back as `pending`.
 */
export function statuteWording(
  section: string,
  footnotes: Record<string, string>,
  today: string
): StatuteWording {
  const marked = Object.keys(footnotes).length > 0 && /\d{1,3} \)/u.test(section);
  const wording = marked ? articleWording(section, footnotes, today) : null;
  // A page header of the Journal ("Dziennik Ustaw – 46 – Poz. 1245") is not provision text.
  const evidence = (wording?.text ?? section)
    .replace(/^\s*Dziennik Ustaw\s*[–-]\s*\d+\s*[–-]\s*Poz\.\s*\d+\s*$/gmu, "")
    .replace(/\n{2,}/gu, "\n")
    .trim();
  return {
    evidence,
    // Footnote markers ("13 )") out of the later wording as out of the evidence.
    pending: (wording?.pending ?? []).map((item) => ({
      from: item.from,
      text: item.text
        .replace(/(?<![\p{L}\d])(\d{1,3}) \)/gu, (marker, number: string) => (footnotes[number] === undefined ? marker : ""))
        .replace(/[ \t]{2,}/gu, " ")
        .slice(0, 2_000)
    })),
    unresolved: wording?.unresolved ?? false,
    repealed: REPEALED_ARTICLE.test(evidence),
    footnotes: marked
  };
}


export type UnitState =
  | { state: "IN_FORCE" | "REPEALED" | "MISSING" | "NOT_CHECKED" }
  | { state: "PENDING"; from: string | null };

const escapeUnit = (value: string) => value.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&");

/**
 * The unit the claim names below the article (§ 3, ust. 2, or pkt 2c when neither): in force,
 * repealed, printed only for later (pendingWording), or absent from an article that has units
 * of that kind. Not checked when the article shows no such units (a layout we do not read).
 */
export function claimedUnitState(claim: string, printed: string, pending: ReadonlyArray<{ from: string | null; text: string }>): UnitState {
  // The stored copy of an act keeps the PDF's "§ 2 [1] .": art. 193 § 2^1 KPC was "missing" (live replica 2026-12-22).
  const evidence = superscriptsAsCaret(printed);
  const text = superscriptsAsCaret(claim).replace(/\s+/gu, " ");
  const unit = "(\\d+(?:\\^\\d+)?[a-z]{0,2})(?![a-z\\d])";
  const para = new RegExp(`§\\s*${unit}`, "u").exec(text)?.[1];
  const ust = para ? undefined : new RegExp(`\\bust\\.?\\s*${unit}`, "u").exec(text)?.[1];
  const pkt = para || ust ? undefined : new RegExp(`\\bpkt\\s*${unit}`, "u").exec(text)?.[1];
  const label = para ?? ust ?? pkt;
  if (!label) return { state: "NOT_CHECKED" };
  const at = (value: string) =>
    para
      ? new RegExp(`(?:^|\\n|\\.\\s)§\\s*${escapeUnit(value)}\\s*\\.`, "u")
      : ust
        ? // Ust. 1 stands on the article's heading line ("Art. 83a. 1. Prawo…"), the next ones open a line.
          new RegExp(`(?:^|\\n|\\bArt\\.\\s*\\d+[\\d\\[\\]^a-z ]{0,12}?\\.\\s*)${escapeUnit(value)}\\s*\\.\\s`, "u")
        : new RegExp(`(?:^|\\n)${escapeUnit(value)}\\)\\s`, "u");
  const anyOfKind = para ? /(?:^|\n|\.\s)§\s*\d/u : ust ? /\n\d+[a-z]*\.\s/u : /\n\d+[a-z]*\)\s/u;
  const found = at(label).exec(evidence);
  if (found) {
    const after = evidence.slice(found.index + found[0].length, found.index + found[0].length + 40);
    return /^\s*\((?:uchylon|skreślon|pominięt)/u.test(after) ? { state: "REPEALED" } : { state: "IN_FORCE" };
  }
  const later = pending.find((item) => at(label).test(`\n${superscriptsAsCaret(item.text)}`));
  if (later) return { state: "PENDING", from: later.from };
  // A cut evidence (a very long article) may hold the unit past its end. "§ N." is unmistakable,
  // so a § the article does not have is missing; a "2." or "2)" only when the article shows such units.
  if (evidence.length >= MAX_EVIDENCE_CHARS - 500) return { state: "NOT_CHECKED" };
  // "art. 6 ust. 3 KC": art. 6 KC is one sentence with no units at all, so no ust. 3 either (C12-018,
  // VERIFIED before). An article with units of another kind ("§ 1." for an "ust. 1" claim) or
  // none shown is not proof the unit exists.
  const noUnitsAtAll = !/(?:^|\n|\.\s)§\s*\d|\n\d+[a-z]*[.)]\s/u.test(evidence) && !/\bArt\.\s*\d+[\d^a-z]*\.\s*1\.\s/u.test(evidence);
  return para || anyOfKind.test(evidence) || noUnitsAtAll ? { state: "MISSING" } : { state: "NOT_CHECKED" };
}

/**
 * The article's wording after the amendments in force that the consolidated text does not hold
 * yet: a new wording or word substitutions applied; a unit replaced or added is read from the
 * amendment's quoted text (the unit check sees it); the amendment's points go with the evidence
 * when they could not be applied, so the wording is never the old one alone.
 */
function amendedWording(
  consolidated: string,
  changes: ReadonlyArray<ArticleChange & { eli: string; from?: string }>,
  claim: string
): { evidence: string; unitText: string; repealedUnit?: string } {
  const result = applyArticleChanges(consolidated, changes);
  const quoted = changes.flatMap((change) => [...change.instruction.matchAll(/„([^]*?)”/gu)].map((match) => match[1]!.trim()));
  const unit = /§\s*(\d+[a-z]{0,2})(?![a-z\d])|\bust\.?\s*(\d+[a-z]{0,2})(?![a-z\d])/u.exec(superscriptsAsCaret(claim));
  const label = unit?.[1] ? `§ ${unit[1]}` : unit?.[2] ? `ust. ${unit[2]}` : null;
  const repealed = label
    ? changes.find((change) =>
        // "uchyla się § 2", "uchyla się § 1 i 2", "§ 2 uchyla się" - not "w § 2 uchyla się pkt 3".
        new RegExp(
          `uchyla\\s+się\\s+(?:(?:§|ust\\.)?\\s*\\d+[a-z]*\\s*(?:,|\\si\\s|\\soraz\\s)\\s*)*(?:${escapeUnit(label)}|(?<=(?:§|ust\\.)\\s*\\d+[a-z]*\\s*(?:,|\\si|\\soraz)\\s*)${escapeUnit(label.replace(/^\\S+\\s/u, ""))})(?![\\d\\p{L}])|(?<!w\\s)${escapeUnit(label)}\\s+uchyla\\s+się(?!\\s+(?:pkt|lit|zdani|zd\\.|ust|wyraz|część))`,
          "u"
        ).test(change.instruction.replace(/„[^]*?”/gu, "„…”"))
      )
    : undefined;
  const notes = result.applied
    ? ""
    : `\n\n[Zmiany artykułu wprowadzone po tekście jednolitym, obowiązujące:]\n${changes.map((change) => `${change.from ? `od ${change.from} ` : ""}(ELI ${change.eli}): ${change.instruction}`).join("\n")}`;
  return {
    evidence: `${result.text}${notes}`,
    unitText: `${result.text}\n${quoted.join("\n")}`,
    ...(repealed ? { repealedUnit: `ELI ${repealed.eli}${repealed.from ? `, od ${repealed.from}` : ""}` } : {})
  };
}

export class OfficialLegalSourceVerifier {
  constructor(
    private readonly fetcher: LegalSourceFetch =
      globalThis.fetch.bind(globalThis),
    private readonly now: () => string =
      () => new Date().toISOString(),
    private readonly pdfTextExtractor:
      PdfTextExtractor =
      // Lines and small print kept: "Art. N." starts a line and the footnotes (small print at
      // the page bottom) say which wording of a unit is in force.
      new LocalPdfTextExtractor(undefined, { lines: true, markSmallLines: true })
  ) {}

  // Extracted texts of immutable ELI PDFs, per verifier (the server keeps one for its lifetime),
  // and on disk when configured, so a restart does not download and convert the act again.
  private readonly pdfTextCache = new Map<string, { body: string; pageTexts?: string[]; footnotes: Record<string, string> }>();

  supportsPdf(): boolean {
    return Boolean(this.pdfTextExtractor);
  }

  async verify(
    request: LegalSourceVerificationRequest
  ): Promise<LegalSourceVerificationResult> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      throw new LegalSourceVerificationError(
        "Legal source URL is invalid.",
        "INVALID_SOURCE_URL"
      );
    }

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password
    ) {
      throw new LegalSourceVerificationError(
        "Legal verification requires credential-free HTTPS.",
        "INVALID_SOURCE_URL"
      );
    }

    const host = url.hostname.toLowerCase();
    if (!OFFICIAL_SOURCE_HOSTS.has(host)) {
      throw new LegalSourceVerificationError(
        "Legal source host is not on the official-source allowlist.",
        "SOURCE_NOT_OFFICIAL"
      );
    }

    // A Dz.U. text in ELI (api.sejm.gov.pl/eli/acts/DU/<year>/<pos>/text.pdf) never changes: its
    // extracted text is kept, so the next provision of the same act needs no new download (live
    // run 2026-11-24: the same KPC t.j. fetched four times, 9-15 s each).
    const pdfCacheKey = host === "api.sejm.gov.pl" && /^\/eli\/acts\/(?:DU|MP)\/\d{4}\/\d+\/text\.pdf$/u.test(url.pathname) ? url.toString() : null;
    const cachedPdf = pdfCacheKey ? this.pdfTextCache.get(pdfCacheKey) ?? readPdfTextFromDisk(pdfCacheKey) : undefined;
    let response: Response;
    if (cachedPdf) {
      response = new Response(null, { status: 200, headers: { "content-type": "application/pdf" } });
    } else try {
      response = await withEliMirror(this.fetcher as never)(String(url), {
        method: "GET",
        redirect: "error",
        // A hung official server is an outage (ELI fallback), not a turn waiting forever;
        // the same signal bounds reading the body (a large consolidated act as PDF).
        signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS),
        headers: {
          Accept:
            "text/html,application/xhtml+xml,application/json,text/plain,application/pdf;q=0.9,*/*;q=0.1"
        }
      });
    } catch (error) {
      // The cause (DNS, refused connection, a redirect, timeout) stays for diagnostics (G17).
      throw new LegalSourceVerificationError(
        "Official legal source could not be fetched without redirects.",
        "SOURCE_FETCH_FAILED",
        { cause: error }
      );
    }

    if (!response.ok) {
      throw new LegalSourceVerificationError(
        "Official legal source returned HTTP " + response.status + ".",
        "SOURCE_FETCH_FAILED"
      );
    }

    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";

    const pdfSource =
      isPdfResponse(url, contentType);

    let body: string;
    let pageTexts: string[] | undefined;
    let footnotes: Record<string, string> = {};
    if (pdfSource && cachedPdf) {
      body = cachedPdf.body;
      pageTexts = cachedPdf.pageTexts;
      footnotes = { ...cachedPdf.footnotes };
    } else if (pdfSource) {
      if (!this.pdfTextExtractor) {
        throw new LegalSourceVerificationError(
          "Official PDF requires a configured local PDF text extractor.",
          "UNSUPPORTED_SOURCE_CONTENT"
        );
      }

      const contentLength = Number(
        response.headers.get("content-length") ?? "0"
      );
      if (
        Number.isFinite(contentLength) &&
        contentLength >
          DEFAULT_PDF_MAX_BYTES
      ) {
        throw new LegalSourceVerificationError(
          "Official PDF exceeds the configured byte limit.",
          "SOURCE_TOO_LARGE"
        );
      }

      const bytes = new Uint8Array(
        await response.arrayBuffer()
      );
      try {
        const extracted =
          await this.pdfTextExtractor.extract(
            bytes
          );
        pageTexts = extracted.pageTexts;
        if (pageTexts?.length) {
          // Footnotes off the page bottoms, kept for the wording choice (not in the provision).
          const split = extractPageFootnotes(pageTexts);
          footnotes = split.footnotes;
          body = split.pages.filter(Boolean).join("\n").slice(0, MAX_SOURCE_CHARS);
        } else {
          body = extracted.text.slice(
            0,
            MAX_SOURCE_CHARS
          );
        }
      } catch (error) {
        if (
          error instanceof
          PdfTextExtractionError &&
          error.code === "PDF_TOO_LARGE"
        ) {
          throw new LegalSourceVerificationError(
            "Official PDF exceeds the configured byte limit.",
            "SOURCE_TOO_LARGE"
          );
        }

        throw new LegalSourceVerificationError(
          "Official PDF could not be converted into verifiable text.",
          "PDF_EXTRACTION_FAILED"
        );
      }
      if (pdfCacheKey) {
        if (this.pdfTextCache.size >= PDF_TEXT_CACHE_MAX) this.pdfTextCache.delete(this.pdfTextCache.keys().next().value!);
        this.pdfTextCache.set(pdfCacheKey, { body, ...(pageTexts ? { pageTexts } : {}), footnotes: { ...footnotes } });
        writePdfTextToDisk(pdfCacheKey, { body, ...(pageTexts ? { pageTexts } : {}), footnotes: { ...footnotes } });
      }
    } else {
      if (
        contentType &&
        !contentType.includes("text/") &&
        !contentType.includes("html") &&
        !contentType.includes("json") &&
        !contentType.includes("xml")
      ) {
        throw new LegalSourceVerificationError(
          "Official source content is not directly verifiable text.",
          "UNSUPPORTED_SOURCE_CONTENT"
        );
      }

      body = (await response.text()).slice(
        0,
        MAX_SOURCE_CHARS
      );
      // ELI answers an act published only as PDF with an empty page (200, 0 bytes): Dz.U. 2026 poz. 1466.
      if (request.kind === "journal" && !body.trim() && host === "api.sejm.gov.pl" && url.pathname.endsWith("/text.html") && this.supportsPdf()) {
        return this.verify({ ...request, url: `${url.origin}${url.pathname.replace(/text\.html$/u, "text.pdf")}` });
      }
      if (request.kind === "statute" && body.includes("gloss-link")) {
        const split = htmlFootnotes(body);
        body = split.html;
        footnotes = split.footnotes;
      }
    }

    const titleMatched = titleMatches(
      request.expectedTitle,
      body,
      request.kind
    );
    // A Dz.U. reference is confirmed by the address of the text read: ELI DU/2023/725 is
    // "Dz.U. 2023 poz. 725" (the HTML of a consolidated text does not print its own position).
    const referenceMatched = matchesClaim(
      request.claim,
      request.kind,
      body
    ) || (request.kind === "journal" && journalAddressMatches(request.claim, url));
    const matched =
      titleMatched &&
      referenceMatched;
    const fetchedAt = this.now();
    const sourceUrl = url.toString();

    const snippet = evidenceSnippet(
      request.claim,
      request.kind,
      body
    );
    const wording =
      request.kind === "statute" && snippet
        ? statuteWording(snippet, footnotes, request.asOf ?? todayWarsaw(Date.parse(fetchedAt) || Date.now()))
        : null;
    const amended = request.articleChanges?.length && wording ? amendedWording(wording.evidence, request.articleChanges, request.claim) : null;
    const evidence = amended?.evidence ?? wording?.evidence ?? snippet;
    // Not verified: two wordings without a readable date, a repealed article, or a change not
    // in force printed in the text that its footnotes do not settle.
    const unit = wording ? claimedUnitState(request.claim, amended?.unitText ?? wording.evidence, wording.pending) : null;
    const wordingProblem = !wording
      ? null
      : amended?.repealedUnit
        ? `Ta jednostka została uchylona nowelą po tekście jednolitym (${amended.repealedUnit}).`
        : unit?.state === "PENDING"
        ? `Ta jednostka jeszcze nie obowiązuje: tekst jednolity drukuje ją z wejściem w życie${unit.from ? ` z dniem ${unit.from}` : " w późniejszym terminie"}.`
        : unit?.state === "REPEALED"
          ? "Ta jednostka jest w aktualnym tekście jednolitym uchylona."
          : unit?.state === "MISSING"
            ? "Artykuł w aktualnym tekście jednolitym nie ma tej jednostki."
            : wording.unresolved
        ? `Tekst jednolity${sourceJournal(sourceUrl)} drukuje kilka brzmień tej jednostki i z odnośników nie da się ustalić, które obowiązuje dziś; jeżeli to nie jest aktualny tekst jednolity aktu, sprawdź brzmienie w aktualnym.`
        : wording.repealed
          ? "Przepis jest w aktualnym tekście jednolitym uchylony."
          : request.requireFootnoteWording && !wording.pending.length
            ? "Tekst jednolity zawiera zmianę tego artykułu, która jeszcze nie obowiązuje, a jego odnośniki nie wskazują brzmienia obowiązującego dziś."
            : null;

    // ELI's HTML replaces some tables, formulas and drawings with a bare "patrz oryginał" link to the
    // PDF (6 of 30 acts of Dz.U. 2024, jamarpl21/prawo-pl-eli api.md): such a unit is not read in full.
    const placeholderProblem =
      request.kind === "statute" && !pdfSource && evidence && /patrz\s+orygina\u0142/iu.test(evidence)
        ? "Tekst HTML w ELI zastępuje część tej jednostki (tabelę, wzór albo rysunek) odsyłaczem „patrz oryginał”: brzmienie sprawdź w PDF aktu."
        : null;
    const problem = wordingProblem ?? placeholderProblem;

    const snapshotOnly =
      NSA_WSA_SNAPSHOT_HOSTS.has(host);
    const sourceAnchorUrl =
      matched && request.kind === "statute"
        ? anchoredUrl(
            sourceUrl,
            pdfSource
              ? pageTexts
                ? pageFragment(pdfArticlePage(pageTexts, request.claim))
                : undefined
              : htmlUnitFragment(body, request.claim)
          )
        : undefined;
    const record: VerificationRecord = matched && !snapshotOnly && !problem
      ? {
          claim: request.claim,
          kind: request.kind,
          status: "VERIFIED",
          sourceUrl,
          ...(sourceAnchorUrl ? { sourceAnchorUrl } : {}),
          sourceTier: sourceTier(host),
          fetchedAt,
          toolCallId: request.toolCallId,
          verificationMethod:
            pdfSource
              ? "web_fetch_pdf"
              : "web_fetch",
          sourceFormat:
            pdfSource ? "PDF" : "TEXT",
          ...(evidence ? { evidence } : {}),
          ...(wording?.pending.length ? { pendingWording: wording.pending } : {})
        }
      : {
          claim: request.claim,
          kind: request.kind,
          status: "UNVERIFIED",
          sourceUrl,
          sourceTier: sourceTier(host),
          fetchedAt,
          toolCallId: request.toolCallId,
          verificationMethod:
            pdfSource
              ? "web_fetch_pdf"
              : "web_fetch",
          sourceFormat:
            pdfSource ? "PDF" : "TEXT",
          ...(snapshotOnly
            ? {
                verificationCeiling:
                  "SNAPSHOT_NO_PROMOTION" as const
              }
            : {}),
          evidence:
            matched && problem && !snapshotOnly
              ? `${problem}${evidence ? `\n${evidence}` : ""}`.slice(0, MAX_EVIDENCE_CHARS)
              : snapshotOnly && matched
              ? `NSA/WSA SNAPSHOT (not promoted to VERIFIED): ${evidence ?? "reference found in the fetched CBOSA text"}`
              : !titleMatched
                ? "Official source was fetched, but the expected act title was not found."
                : "Official source was fetched, but the requested reference was not found in the fetched text."
        };

    return {
      record,
      matched,
      host
    };
  }
}

export function isOfficialLegalSourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      OFFICIAL_SOURCE_HOSTS.has(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}