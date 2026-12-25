import fs from "node:fs";
import path from "node:path";
import { activeJurisdiction, corpusSkillDirectories } from "../jurisdiction.js";
import type { VerificationLedger, VerificationRecord } from "../verification-ledger.js";

/**
 * References to a chosen country's law in an answer: which reading of this turn (read_country_law) an "art. 56 …" or
 * a case number names. Without one the reference stays unverified, as in Polish law.
 */

/** Case numbers of the countries with a database, by their repertory and court code: "RCOMAA 00007/2025/CA" (Rwanda). */
const CASE_NUMBERS = /(?<![\p{L}\d])R[A-Z]{2,9}(?:\s[A-Z]{1,3})?\s?\d{3,6}\/(?:\d{2})?\d{2}\/[A-Z]{2,5}(?![\p{L}\d])/gu;

export function countryCaseNumbers(line: string): string[] {
  return [...line.matchAll(CASE_NUMBERS)].map((match) => match[0]);
}

/** Letters, number and year: leading zeros, a two-digit year and the court code levelled. */
function caseKey(value: string): string {
  const match = /([A-Z][A-Z\s]*?)\s*0*(\d+)\/(?:\d{2})?(\d{2})\b/u.exec(value.toUpperCase());
  return match ? `${match[1]!.replace(/\s/gu, "")}${match[2]}/${match[3]}` : value;
}

const ARTICLE = /^(?:articles?|art\.?)\s*(\d+)\s*(bis|ter|quater)?(?![\p{L}\d])/iu;
/** "66/2018", "027/2023", "44 bis/2011", never the "08/2018" of a date. */
export function actNumbers(text: string): string[] {
  return [...text.matchAll(/(?<![\d/])0*(\d{1,4})\s*(bis|ter|quater)?\s*\/\s*(\d{4})(?!\d)/giu)].map((match) => `${match[1]}${(match[2] ?? "").toLowerCase()}/${match[3]}`);
}

/** "Law No. 66/2018 of 30/08/2018": an act as an answer in English names it. */
const ENGLISH_ACT = /(?<!\p{L})(?:law|order|decree|instructions?|regulations?)(?!\p{L})[^.;\n/]{0,40}?(?:n[°ºo]|no\.?|number)?\s*\.?\s*\d{1,4}\s*(?:bis|ter)?\s*\/\s*\d{4}(?!\d)/iu;
/** Articles in an answer in English ("Article 24"), once it names an act by its number: Polish law is never written so. */
export function englishArticles(text: string): (line: string) => string[] {
  if (!ENGLISH_ACT.test(text)) return () => [];
  return (line) => [...line.matchAll(/(?<!\p{L})articles?\s+\d{1,4}(?:\s*(?:bis|ter|quater))?(?![\p{L}\d])/giu)].map((match) => match[0]);
}

/** The reading a reference names, or undefined (not read, another act, or no telling which act). */
export function nationalRecord(ledger: Pick<VerificationLedger, "all">, reference: { claim: string; kind: string; lineText: string }): VerificationRecord | undefined {
  const records = ledger.all().filter((record) => record.nationalActs && record.kind === reference.kind && record.status === "VERIFIED");
  if (!records.length) return undefined;
  if (reference.kind === "case") {
    const key = caseKey(reference.claim);
    return records.filter((record) => caseKey(record.caseSignature ?? "") === key).at(-1);
  }
  const at = reference.lineText.indexOf(reference.claim);
  // "art. 132 bis": the claim's pattern stops at the number.
  const article = ARTICLE.exec(at >= 0 ? reference.lineText.slice(at) : reference.claim);
  if (!article) return undefined;
  const unit = `art. ${article[1]}${article[2] ? ` ${article[2].toLowerCase()}` : ""} `;
  const read = records.filter((record) => record.claim.startsWith(unit));
  if (!read.length) return undefined;
  // The act named after the article, up to the next one; else the only act the line names.
  const rest = (at >= 0 ? reference.lineText.slice(at + article[0].length) : "").split(/\bart(?:\.|ykuł|icle)/iu)[0]!.replace(/✅\s*\[VER:[^\]]*\]/gu, "");
  const line = reference.lineText.replace(/✅\s*\[VER:[^\]]*\]/gu, "");
  const known = new Set(ledger.all().flatMap((record) => record.nationalActs ?? []));
  const abbreviation = /^(?:\s*(?:ust\.?|§|pkt|lit\.?|\([^)]*\))\s*(?:[\da-z°]+(?![\da-z°]))?(?=[\s(§]))*\s+(\p{Lu}[\p{L}\d]*(?:-[\p{L}\d]+)?)(?![\p{L}])/u.exec(rest)?.[1];
  const short = abbreviation && (known.has(abbreviation) || /^\p{Lu}{2,}/u.test(abbreviation)) ? abbreviation : undefined;
  // "Law No. 66/2018, Article 24; Law No. 68/2018, Article 166": in English the act stands after only with "of".
  const before = /^article/iu.test(article[0]) && !/^[^.;]{0,60}?(?<!\p{L})(?:of|in|under)\s+(?:the\s+)?(?:\p{L}+\s+){0,4}?(?:law|order|decree|instructions?|regulations?)(?!\p{L})/iu.test(rest)
    ? actNumbers(reference.lineText.slice(0, Math.max(0, at))).at(-1) : undefined;
  const named = before ?? actNumbers(rest)[0] ?? short ?? (new Set(actNumbers(line)).size === 1 ? actNumbers(line)[0] : undefined);
  if (!named && actNumbers(line).length) return undefined;
  const fitting = named ? read.filter((record) => record.nationalActs!.includes(named)) : read;
  return new Set(fitting.map((record) => record.sourceUrl)).size === 1 ? fitting.at(-1) : undefined;
}

/** Act numbers an answer names as acts ("Law n° 007/2021", "Ustawa nr 56/2020"), not a case number or a date. */
export function namedActs(answer: string): string[] {
  const named = [...answer.matchAll(/(?<!\p{L})(?:law|order|decree|instructions?|regulations?|ustaw\p{L}*|dekret\p{L}*|rozporządzeni\p{L}*|zarządzeni\p{L}*|itegeko|loi)[^.;\n/]{0,40}?(?:n[°ºo]|nr|no\.?|number)\s*\.?\s*0*(\d{1,4}\s*(?:bis|ter)?\s*\/\s*\d{4})(?!\d)/giu)];
  return [...new Set(named.flatMap((match) => actNumbers(match[1]!)))];
}

const abbreviationCache = new Map<string, Map<string, string[]>>();
/** The abbreviations of the active jurisdiction's package and its domain skills. */
export function countryAbbreviations(root: string): Map<string, string[]> {
  const provider = activeJurisdiction(root);
  if (!provider) return new Map();
  return packAbbreviations(corpusSkillDirectories(root).filter((directory) => path.basename(directory) === provider.pack || path.basename(directory).startsWith(`${provider.domainPrefix}-`)));
}

/** Abbreviations of the acts in the country's modules ("| PK | Law n° 68/2018 … | …/view/doc/3949/4119 |"), by document. */
export function packAbbreviations(directories: string[]): Map<string, string[]> {
  const id = directories.join("|");
  const cached = abbreviationCache.get(id);
  if (cached) return cached;
  const acts = new Map<string, Set<string>>();
  for (const directory of directories) {
    let files: string[] = [];
    try {
      files = (fs.readdirSync(directory, { recursive: true }) as string[]).filter((file) => file.endsWith(".md"));
    } catch { /* no such package */ }
    for (const file of files) {
      for (const [, abbreviation, ref] of fs.readFileSync(path.join(directory, file), "utf8").matchAll(/^\| (\p{Lu}[\p{L}\d-]{1,15}) \|.*\/view\/doc\/(\d+)\//gmu)) {
        acts.set(abbreviation!, (acts.get(abbreviation!) ?? new Set()).add(ref!));
      }
    }
  }
  const byDocument = new Map<string, string[]>();
  // Two modules may use one abbreviation for different acts: nationalRecord then needs a single reading that fits.
  for (const [abbreviation, refs] of acts) for (const ref of refs) byDocument.set(ref, [...(byDocument.get(ref) ?? []), abbreviation]);
  abbreviationCache.set(id, byDocument);
  return byDocument;
}
