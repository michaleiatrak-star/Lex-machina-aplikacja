import { ABBREVIATION_FIRST, definedTreatyAbbreviations, treatyAfter, treatyAt, type TreatyName } from "./treaty-names.js";
import { citedSuperscripts } from "./superscripts.js";
import { draftedLines } from "./drafted-agreement.js";
import { signatureKey } from "./signature-key.js";
import { actWrittenAfter } from "./gate-i-auto-verification.js";
import { euAct, euActAfter, euActCited, euActKey } from "./eu-law-verifier.js";
import { ARTICLE_LEAD, DOTTED_ACT_ALTERNATIVES, DOTTED_STATUTE, SPELLED_ACT_ALTERNATIVES, canonicalArticleLead, compactActAbbreviations, withStatuteTitles } from "./legal-act-abbreviations.js";
import { differenceNamed, shownTotalKeys, digitsForWords, daysProductKeys, elapsedMonths, monthsProductKeys, writtenProductKeys, roundedUp, totalsWithKeys, amountMarkerSpans, amountMatches, statedAmounts, daysBetweenDates, daysBetweenOnLine, interestKeysOnLine, quarterFeeKeysOnLine, ratioKeysOnLine, evidenceHasAmount, factProductKeys, factSumKeys, markerSpansAfter } from "./amount-references.js";
import { interpretationSignaturesInLine } from "./interpretation-verifier.js";
import { scanAnchorMarker, verificationMarker } from "./source-anchor.js";
import { statuteClaimsInLine } from "./status-consistency-gate.js";
import { caseFileKey } from "./verification-ledger.js";
import { signaturesIn } from "./court-of-signature.js";
import { countryCaseNumbers, nationalRecord, englishArticles } from "./national-rag/references.js";
import { caseDateFindings, caseDateMarker, markWrongCaseDates, type CaseDateFinding } from "./citation-identity.js";
import {
  VerificationLedger,
  type VerificationRecord
} from "./verification-ledger.js";

// "amount": stawka, termin, kara albo sankcja liczbowo (PRAWO-HARDGATE, ZASADA ABSOLUTNA);
// tylko w findings bramki, nie w references (to nie jest osobne powołanie źródła).
export type LegalReferenceKind = "statute" | "journal" | "case" | "interpretation" | "amount";

// "zgodnie z art. 6 ustawy termin wynosi 30 dni", "ustawowy termin 30 dni": the contract says what the law sets.
const STATED_BY_LAW = /(?:ustawow\p{L}*|(?:zgodnie\s+z|określon\p{L}*\s+w|wynikając\p{L}*\s+z)\s+(?:art|§)[^;:]{0,120})$|ustawow\p{L}*\s+(?:termin|stawk|kwot|okres|limit)[^;:.]{0,60}$/iu;

export type DetectedLegalReference = {
  // A statute cited without its act ("Art. 233" under a heading about the
  // Criminal Code) carries the act resolved from the line or the answer.
  claim: string;
  kind: LegalReferenceKind;
  line: number;
  lineText: string;
  // The text as written, when it differs from the claim.
  span?: string;
  // Where it stands, when the same words stand earlier on the line too ("art. 5 KC … art. 5 RODO").
  at?: number;
};

export type FinalizationFinding = {
  reference: DetectedLegalReference;
  status:
    | "VERIFIED"
    | "UNVERIFIED_MARKED"
    | "MISSING_LEDGER_RECORD"
    | "MISSING_VERIFICATION_MARKER"
    | "VERIFICATION_MARKER_MISMATCH"
    | "UNVERIFIED_NOT_MARKED";
  record?: VerificationRecord;
  /** The date written with this signature is not the ruling's (citation-identity.ts). */
  wrongDate?: CaseDateFinding;
  /** A marked proceeding of the case's own materials (see isCaseMaterialFinding). */
  caseMaterial?: boolean;
};

export type CaseQuoteFinding = {
  evidenceHash: string;
  line: number;
  lineText: string;
  status:
    | "VERIFIED"
    | "MISSING_CASE_QUOTE_LEDGER"
    | "QUOTE_TEXT_MISMATCH"
    | "CASE_SIGNATURE_MISSING";
  record?: VerificationRecord;
};

export type CaseSupportFinding = {
  evidenceHash: string;
  line: number;
  lineText: string;
  status:
    | "SUPPORTED"
    | "MISSING_CASE_SUPPORT_LEDGER"
    | "PROPOSITION_TEXT_MISMATCH"
    | "SUPPORT_QUOTE_MISSING"
    | "CASE_SIGNATURE_MISSING";
  record?: VerificationRecord;
};

export type FinalizationReport = {
  gate: "G8_HARD_GATE_FINALIZATION";
  result: "PASS" | "DEGRADED" | "BLOCKED";
  references: DetectedLegalReference[];
  findings: FinalizationFinding[];
  caseQuoteFindings: CaseQuoteFinding[];
  caseSupportFindings: CaseSupportFinding[];
};

const VERIFIED_MARKER = /✅\s*\[VER:/iu;
const VERIFIED_MARKER_TOKEN =
  /✅\s*\[VER:[^\]\r\n]+\]/giu;
// 🟨 KOTWICA URZĘDOWA (kanon PRAWO-HARDGATE-BLOKADA) nie jest ✅: liczy się jak oznaczony ⚠️.
const UNVERIFIED_MARKER = /⚠️?\s*\[NIEWERYFIKOWANE(?::[^\]\r\n]*)?\]|🟨\s*\[KOTWICA-URZĘDOWA[:\]]/iu;
const CASE_QUOTE_MARKER =
  /✅\s*\[CASE-QUOTE:([a-f0-9]{20})\]/giu;
const CASE_SUPPORT_MARKER =
  /🔗\s*\[CASE-SUPPORT:([a-f0-9]{20})\]/giu;

export function expectedVerificationMarker(
  record: VerificationRecord
): string | null {
  return verificationMarker(record);
}

// "art. 101² § 1 Kodeksu pracy" is one provision (KP), as "art. 101^2 § 1 KP".
// "art. 187 § 1 pkt 3 KPC": the point belongs to the provision, so a marker never splits it.
// "§ 2¹" is its own paragraph (art. 30 § 2¹ KP), not § 2 with a stray digit after the marker;
// "§ 2–3" is one reference with its act, the marker after the range (C12-007: "§ 2 ⚠️–3").
const INDEX = "(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\\^\\d+|\\[\\d{1,3}[a-z]{0,2}\\]|\\^\\{\\d{1,3}[a-z]{0,2}\\}|<sup>\\d{1,3}[a-z]{0,2}</sup>)";
const SUPERSCRIPT = `${INDEX}?`;
const UNIT_RANGE = `(?:[–—-]\\d+${SUPERSCRIPT}[a-z]?(?![\\d\\p{L}]))?`;
const ARTICLE_PATTERN = new RegExp(
  `${ARTICLE_LEAD}\\d+(?:[a-z]{1,4}(?=${INDEX}))?${SUPERSCRIPT}[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]*(?:\\s*§\\s*\\d+${SUPERSCRIPT}[a-zA-Z]*${UNIT_RANGE})?(?:\\s+ust\\.?\\s*\\d+${SUPERSCRIPT}[a-z]*${UNIT_RANGE})?(?:\\s+pkt\\s*\\d+${SUPERSCRIPT}[a-z]*${UNIT_RANGE})?(?:\\s+(?:${SPELLED_ACT_ALTERNATIVES}|${DOTTED_ACT_ALTERNATIVES}|KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP)(?![\\p{L}]))?`,
  "giu"
);

const DZU_PATTERN =
  /\bDz\.?\s*U\.?\s*(?:(?:z\s+)?\d{4}\s*r?\.?\s*)?poz\.?\s*\d+/giu;

const CASE_PATTERN =
  /\bsygn\.?\s*(?:akt\s*)?[A-ZĄĆĘŁŃÓŚŹŻ0-9]{1,8}(?:\s+[A-ZĄĆĘŁŃÓŚŹŻ0-9]{1,12}){0,3}\s+\d+\/\d{2,4}\b(?!\/\d)/gu;

function normalizeEvidenceText(
  value: string
): string {
  return value
    .normalize("NFKC")
    .toLocaleUpperCase("pl")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function collectMatches(
  lineText: string,
  line: number,
  kind: DetectedLegalReference["kind"],
  pattern: RegExp
): DetectedLegalReference[] {
  const references: DetectedLegalReference[] = [];
  pattern.lastIndex = 0;
  for (const match of lineText.matchAll(pattern)) {
    // The application's own note quotes the provision ("Brzmienie: „Art. 30. § 1. …”"): its heading
    // is no citation (live 2026-12-19: marked ⚠️ inside the quote, then CONFLICTING_STATUS).
    if (insideApplicationNote(lineText, match.index ?? 0)) continue;
    // "art. 233 k.k." and "art. 233 KK" are one provision.
    const written = match[0]?.trim() ?? "";
    // "art.415 KC" i "artykułem 415 KC" to ten sam przepis co "art. 415 KC".
    const claim = kind === "statute" ? canonicalArticleLead(compactActAbbreviations(written)) : written;
    if (!claim) continue;
    const at = (match.index ?? 0) + (match[0]!.length - match[0]!.trimStart().length);
    references.push({ claim, kind, line, lineText, ...(claim !== written ? { span: written } : {}), ...(kind === "statute" && lineText.indexOf(written) < at ? { at } : {}) });
  }
  return references;
}

const ACT_SUFFIX = /\s(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP)$/iu;
const ACT_IN_TEXT = /(?<![\p{L}])(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP)(?![\p{L}])/gu;
// Another act named in words: an act-less article on such a line is not resolved.
const OTHER_ACT = /(?<![\p{L}])(?:ustaw\p{L}*|konstytucj\p{L}*|ordynacj\p{L}*|praw[aoe]?\s+(?:budowlan|bankow|upadłościow|restrukturyzacyjn|energetyczn|autorsk|wodn|geologiczn|lotnicz|pocztow|telekomunikacyjn|przedsiębiorc|o\s+notariacie|o\s+adwokaturze|ochrony\s+środowiska|zamówień|prywatn|spółdzielcz|łowieck|atomow|farmaceutyczn|oświatow|restrukturyz)\p{L}*|pr\.?\s?(?:up|bud|bank|rest|energ|aut|ochr\.?\s?śr|zam\.?\s?publ)\.?|rozporządzeni\p{L}*(?=\s+(?:\(\s*(?:UE|WE|EWG)|Rady|Ministr|Prezesa|Parlamentu|Komisji|wykonawcz|delegowan|nr\b|w\s+sprawie))|dyrektyw\p{L}*|kodeks\p{L}*|p\.?\s?p\.?\s?s\.?\s?a\.?|Dz\.?\s?U\.?|traktat\p{L}*|konwencj\p{L}*|regulamin\p{L}*|statut\p{L}*|umow\p{L}*|TFUE|TUE|RODO|EKPC)(?![\p{L}])/iu;

// A line naming another act: in words, or as a dotted statute abbreviation ("u.k.k.").
const namesOtherAct = (lineText: string): boolean =>
  OTHER_ACT.test(compactActAbbreviations(withStatuteTitles(lineText))) || DOTTED_STATUTE.test(lineText) || MAP_CODE_AFTER_ARTICLE.test(lineText);

// An act map's abbreviation after an article ("art. 8a ust. 1 OchrLok"): another act than the codes
// (live contract test 2026-12-04: the tenants' act written "OchrLok" was read as KC).
const MAP_CODE_AFTER_ARTICLE = /(?<![\p{L}])art\.\s*\d+[\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰]*(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\d\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰–-]+)*\s*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]\s*)?(?:[–-]\s*\d+\s*)?(?=[\p{L}]*[a-ząćęłńóśźż])[A-ZŁŚŻŹĆ][a-ząćęłńóśźż]{0,6}[A-ZŁŚŻŹĆ][\p{L}]{0,10}(?![\p{L}\d])/u;

const actsIn = (value: string): Set<string> =>
  new Set([...compactActAbbreviations(value).matchAll(ACT_IN_TEXT)].map((match) => match[1]!));

/**
 * The article's act checked in the local copy of the acts (set when the server loads its copy):
 * an act borrowed from the line or the answer that has no such article is not the act.
 */
type ArticleOracle = (act: string, claim: string) => { eli: string; has: boolean } | null;
let articleOracle: ArticleOracle | null = null;
export function setArticleOracle(oracle: ArticleOracle | null): void {
  articleOracle = oracle;
}

// Acts named anywhere in the answer: code abbreviations, act map abbreviations, titles in words.
const NAMED_ACT_TITLES = /(?<![\p{L}])((?:ustaw\p{L}*|kodeks\p{L}*|praw[aoe]?)\s+(?:z\s+dnia\s+[^,;()]{5,30}?\s+)?(?:[–-]\s*)?(?:o\s+)?\p{L}[\p{L} ]{4,80}(?<=\p{L}))(?=[\s,.;:)\]|]|$)/giu;
const NAMED_ACT_CODES = /(?<![\p{L}])((?=[\p{L}]*[a-ząćęłńóśźż])[A-ZŁŚŻŹĆ][a-ząćęłńóśźż]{0,6}[A-ZŁŚŻŹĆ][\p{L}]{0,10})(?=[\s,.;:)\]|]|$)/gu;

/**
 * The borrowed act lacks the article ("art. 6a" given KC from the line, live contract tests
 * 2026-12-03/04; "art. 95n" given KPK in a disciplinary case): the one act named in the answer
 * that holds it. Several or none: the borrowed act stays (and the reference stays unverified).
 * Never used when the borrowed act holds the article, so a right act is never replaced.
 */
function actHoldingArticle(claim: string, borrowed: string, text: string, cache: Map<string, ReturnType<ArticleOracle>>): string | null {
  if (!articleOracle) return null;
  const check = (act: string) => {
    const key = `${act}\u0000${claim}`;
    if (!cache.has(key)) cache.set(key, articleOracle!(act, claim));
    return cache.get(key) ?? null;
  };
  if (check(borrowed)?.has !== false) return null;
  const named = new Set<string>([...actsIn(text)]);
  const written = compactActAbbreviations(withStatuteTitles(text));
  for (const match of written.matchAll(NAMED_ACT_TITLES)) named.add(match[1]!.trim());
  for (const match of written.matchAll(NAMED_ACT_CODES)) named.add(match[1]!.trim());
  const holders = new Set<string>();
  for (const act of named) {
    const found = check(act);
    if (found?.has) holders.add(found.eli);
  }
  return holders.size === 1 ? [...holders][0]! : null;
}

/**
 * The first citation of every pleading: "art. 23 ustawy – Kodeks cywilny, Dz. U. … (dalej: KC)", also with
 * a date, a status mark or an enumeration ("art. 23 i art. 24 § 1 ustawy z dnia … – Kodeks cywilny"). The
 * article is that code's (live replica 2026-12-22: read as act-less, it was marked ⚠️ and blocked the file).
 */
const LIST_ITEM =
  /\s*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]|§|ust\.|pkt|lit\.|zd\.|art\.|,|oraz|lub|albo|w\s+zw\.\s+z|w\s+związku\s+z|\d+[a-z]*(?:\^\d+)?|i|[a-z]\)?(?=[\s,]))/uy;
const CODE_TITLE =
  /\s*ustawy\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*(?:r\.|roku)?\s*)?[–—-]?\s*(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW)(?![\p{L}])/uy;

/**
 * The code's title right after an enumeration of units. The list is read item by item, never again: as one
 * pattern ("(item)*title") a line of 15 articles without a title took hours and froze the application
 * (live pleading 2026-12-25: "Lista do weryfikacji: KC: art. 58 § 1, art. 65 § 2, art. 115, …").
 */
function codeTitleIn(rest: string): string | null {
  let at = 0;
  for (;;) {
    LIST_ITEM.lastIndex = at;
    if (!LIST_ITEM.test(rest)) break;
    at = LIST_ITEM.lastIndex;
  }
  CODE_TITLE.lastIndex = at;
  return CODE_TITLE.exec(rest)?.[1] ?? null;
}

/**
 * "art. 436 § 1 w zw. z art. 435 § 1 k.c.": the provisions one reads together are of the code that closes the chain.
 * The automatic check read it so and verified art. 436 KC; the final gate saw a bare article and put "NIE SKŁADAĆ" at
 * the head of a correct claim (live 2027-01-01).
 */
const READ_TOGETHER = /^(?:\s*(?:§|ust\.|pkt|lit\.|zd\.|i|,|oraz|\d+[a-z]?(?:\^\d+[a-z]?)?(?!\d)|[a-z]\)?(?=[\s,])))*\s+w\s+(?:zw\.|związku)\s+z\s+art\./u;
const CODE_CLOSING = /\s+(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP|KKS|KKW|PPSA)(?![\p{L}\d])/uy;
function codeReadTogether(after: string): string | null {
  const rest = compactActAbbreviations(after.slice(0, 400).replace(STATUS_MARKERS, "")).slice(0, 300);
  if (!READ_TOGETHER.test(rest.slice(0, 80))) return null;
  let at = 0;
  for (;;) {
    CODE_CLOSING.lastIndex = at;
    const code = CODE_CLOSING.exec(rest)?.[1];
    if (code) return code;
    LIST_ITEM.lastIndex = at;
    if (!LIST_ITEM.test(rest)) return null;
    at = LIST_ITEM.lastIndex;
  }
}

function codeTitleAfter(reference: DetectedLegalReference): string | null {
  const written = reference.span ?? reference.claim;
  const found = new RegExp(`${written.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&")}(?![\\d\\p{L}^])`, "u").exec(reference.lineText);
  if (!found) return null;
  return codeTitleIn(compactActAbbreviations(reference.lineText.slice(found.index + found[0].length, found.index + found[0].length + 400)));
}

/**
 * The act of an act-less statute: the only act on its line, else the act this
 * article carries elsewhere in the answer, else the only act of the answer.
 * Never across another act named in words ("art. 4 ustawy o …").
 */
// "art. 4 ust. 1 ustawy z dnia 26 maja 1982 r." at the end of a line, "– Prawo o adwokaturze" on the next: the act's
// name is broken by the line, as in the closing note of every analysis (kazusy 2026-12-31).
const DATE_ENDS_LINE = /^(?:\s*(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*[\da-z]+(?![\p{L}]))*\s*ustawy\s+z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s*$/u;
const NAME_BEGINS_LINE = /^\s*(?:[–—-]\s*((?:Prawo|Kodeks|Ordynacja)\s[^().,;:|\n]{3,80}?)|(o\s+[^().,;:|\n]{6,200}?))(?=\s*(?:[().,;:|]|$|\s(?:ani|i|oraz|lub)\s+(?:art|§)))/u;
function nameOnNextLine(reference: DetectedLegalReference, lines: readonly string[]): string | null {
  const written = reference.span ?? reference.claim;
  const at = reference.lineText.lastIndexOf(written);
  if (at < 0 || !DATE_ENDS_LINE.test(reference.lineText.slice(at + written.length).replace(STATUS_MARKERS, ""))) return null;
  const name = NAME_BEGINS_LINE.exec(lines[reference.line] ?? "");
  return name ? name[1] ?? `ustawy ${name[2]}` : null;
}

function resolveActs(references: DetectedLegalReference[], text: string): DetectedLegalReference[] {
  const lines = text.split(/\r?\n/u);
  const actsByUnit = new Map<string, Set<string>>();
  for (const reference of references) {
    const act = reference.kind === "statute" ? ACT_SUFFIX.exec(reference.claim)?.[1]?.toUpperCase() : undefined;
    if (!act) continue;
    const unit = reference.claim.replace(ACT_SUFFIX, "").replace(/\s+/g, " ").toLocaleLowerCase("pl");
    actsByUnit.set(unit, (actsByUnit.get(unit) ?? new Set()).add(act));
  }
  const answerActs = actsIn(text);
  const oracleCache = new Map<string, ReturnType<ArticleOracle>>();
  const abbreviations = definedAbbreviations(text);
  const shortTitles = definedShortTitles(text);
  const referredTo = referredAct(text);
  const agreements = definedTreatyAbbreviations(text);
  const fundamentalRights = /(?<![\p{L}])(?:kart\p{L}*\s+praw\s+podstawowych|KPP)(?![\p{L}])/iu.test(text);
  return withActNamedElsewhere(references.map((reference) => {
    if (reference.kind !== "statute" || ACT_SUFFIX.test(reference.claim)) return reference;
    // "art. 31 ust. 3 lit. c KWPT", "art. 33 Statutu Rzymskiego": the agreement is a part of the claim, so article 31 of
    // another act read in the same answer never stands for it.
    const continued = nameOnNextLine(reference, lines);
    if (continued) return { ...reference, claim: `${reference.claim} ${continued.trim()}`, span: reference.span ?? reference.claim };
    const agreement = agreementCited(reference, agreements);
    if (agreement) return { ...reference, claim: `${reference.claim} ${agreement}`, span: reference.span ?? reference.claim };
    // "art. 41¹ Kodeksu pracy" on the line is KP, not another act (live C13-019: art. 177 of the same
    // answer stayed act-less and ⚠️ next to a verified art. 177 KP).
    const titled = codeTitleAfter(reference);
    if (titled) return { ...reference, claim: `${reference.claim} ${titled}`, span: reference.span ?? reference.claim };
    const written = reference.span ?? reference.claim;
    const found = new RegExp(`${written.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&")}(?![\\d\\p{L}^])`, "u").exec(reference.lineText);
    // "PPSA art. 52 § 3 i art. 16 KPA": the act set before the article is its own; the code after the list is art. 16's.
    const closing = found && !ACT_JUST_BEFORE.test(reference.lineText.slice(0, found.index)) ? codeClosingList(reference.lineText.slice(found.index + found[0].length)) : null;
    const underParagraphs = (code: string) => CODE_ACT.test(code) && /^art\.?\s*\S+\s+ust(?:\.|\s)/iu.test(written);
    if (closing && !underParagraphs(closing)) return { ...reference, claim: `${reference.claim} ${closing}`, span: written };
    const together = found && !ACT_JUST_BEFORE.test(reference.lineText.slice(0, found.index)) ? codeReadTogether(reference.lineText.slice(found.index + found[0].length)) : null;
    if (together && !underParagraphs(together)) return { ...reference, claim: `${reference.claim} ${together}`, span: written };
    if (found && fundamentalRights && CHARTER_ALONE.test(reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, ""))) {
      return { ...reference, claim: `${reference.claim} KPP`, span: written };
    }
    // The abbreviation the text itself defines says which act it is, a dotted one ("art. 10 u.p.n.o.") as well.
    // … also one that closes a list ("art. 8 i 9 UFR").
    const following = found ? reference.lineText.slice(found.index + found[0].length) : "";
    const abbreviation = found ? citedAbbreviation(following) ?? citedAbbreviation(following.replace(LISTED_ARTICLES, "")) : null;
    const defined = abbreviation
      ? abbreviations.get(abbreviation)
      : found && ACT_NAMED_STATUTE.test(reference.lineText.slice(found.index + found[0].length)) ? abbreviations.get("ustawa") : undefined;
    if (defined) return { ...reference, claim: `${reference.claim} ${defined}`, span: reference.span ?? reference.claim };
    const shortened = found ? shortTitles.find(({ short }) => short.test(reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, ""))) : undefined;
    if (shortened) return { ...reference, claim: `${reference.claim} ${shortened.act}`, span: reference.span ?? reference.claim };
    // "art. 7 ust. 1 ustawy z dnia 8 marca 2013 r. o przeciwdziałaniu … (Dz. U. …)": the act's full name, verified under the
    // one without the date; a correct demand carried "NIE SKŁADAĆ … art. 7 ust. 1" for it (live letter 2026-12-27).
    const dated = found ? DATED_TITLE.exec(reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, ""))?.[1] : undefined;
    if (dated) return { ...reference, claim: `${reference.claim} ustawy ${dated.replace(/[*_]/gu, "").trim()}`, span: reference.span ?? reference.claim };
    const referred = found ? referredTo(reference.line, found.index, reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, "")) : null;
    if (referred) return { ...reference, claim: `${reference.claim} ${referred}`, span: reference.span ?? reference.claim };
    if (namesOtherAct(reference.lineText)) return reference;
    // An EU act named after the article ("art. 5 AI Act", "art. 6 GDPR"): never a Polish act
    // borrowed from elsewhere in the answer (before, "art. 5 AI Act" became "art. 5 KC").
    const own = found ? reference.lineText.slice(found.index + found[0].length).split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!.slice(0, 160) : "";
    if (euAct(own)) return reference;
    // "ustawy o przeciwdziałaniu … handlowych (dalej: UTH)", then "art. 7 UTH": that statute, and an
    // abbreviation the text does not explain is no other act's article either (live test 2026-12-22:
    // art. 7 KC's wording stood at "art. 7 UTH").
    // Its name stays with the article, so the same number of another act is another provision.
    if (abbreviation) return actMapAbbreviation(abbreviation, reference, found!) ?? reference;
    const unit = reference.claim.replace(/\s+/g, " ").toLocaleLowerCase("pl");
    // "sprzeczne z art. 6 ust. 4 i nie wiąże (art. 58 § 1 i § 3 k.c.)": the k.c. is art. 58's own
    // (C12-018 verified art. 6 ust. 4 of the tenants' act as art. 6 KC). The line's act counts when
    // it follows this article ("art. 23 i 24 KC"), in a bare enumeration, or stands before it.
    const before = found ? reference.lineText.slice(0, found.index) : "";
    // „Art. 300. W sprawach … stosuje się … przepisy Kodeksu cywilnego …”: the heading of a quoted
    // provision; the act its content names is not its own (live C07-010 marked a KP quote as KC).
    const quotedHeading = found !== null && /[„"“»]\s*$/u.test(before) && /^\.\s/u.test(reference.lineText.slice(found.index + found[0].length));
    const lineActOwned =
      !quotedHeading && (actsIn(own).size > 0 || /^\s*(?:,|i|oraz|lub|albo|a także|[–-])?\s*$/u.test(own) || actsIn(before).size > 0);
    const lineActs = lineActOwned ? actsIn(reference.lineText) : new Set<string>();
    const borrowedOnly = !quotedHeading && !lineActOwned && actsIn(reference.lineText).size > 0;
    const unitActs = actsByUnit.get(unit);
    const act =
      lineActs.size === 1
        ? [...lineActs][0]
        : lineActs.size === 0 && unitActs?.size === 1
          ? [...unitActs][0]
          : !borrowedOnly && lineActs.size === 0 && answerActs.size === 1
            ? [...answerActs][0]
            : undefined;
    if (!act) return reference;
    // The codes are divided into paragraphs: "art. 18 ust. 1" is no article of KC (live notice 2026-12-31, where the
    // tenants' provision carried "art. 18 ust. 1 KC" in its mark).
    const holder = actHoldingArticle(reference.claim, act, text, oracleCache);
    if (!holder && underParagraphs(act)) return reference;
    return { ...reference, claim: `${reference.claim} ${holder ?? act}`, span: reference.span ?? reference.claim };
  }));
}

/** An act's abbreviation right before the article, with nothing between ("PPSA art. 52"). */
export const ACT_JUST_BEFORE = /(?<!(?<![\p{L}])art\.\s*\d+[a-z]*(?:\^\d+[a-z]*)?(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+)*\s)(?<![\p{L}])(\p{Lu}{2,8}|(?:\p{Ll}{1,3}\.\s?){2,8})\s+$/u;

/** The code closing a list of numbers that starts with this article: "art. 114, 119 i 122 KP" is KP for each of them. */
export function codeClosingList(after: string): string | null {
  const code = LIST_CLOSED_BY.exec(compactActAbbreviations(after.replace(STATUS_MARKERS, "")))?.[1];
  return code ? code.toUpperCase() : null;
}
const LIST_CLOSED_BY = /^(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d]))*(?:\s*(?:,|i|oraz|lub|albo|ani|[–-])\s*(?:art\.\s*|§\s*|ust\.\s*|pkt\s*)?\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d]))*)+\s+(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP|KKS|KKW|PPSA)(?![\p{L}\d])/u;
// "Art. 47 Karty" in a text that speaks of the Charter of Fundamental Rights; the Teacher's Charter and the UN's are others.
const CHARTER_ALONE = /^(?:\s*(?:ust\.|zd\.)\s*\d+)*\s*Karty(?!\s+(?:Nauczyciela|Narodów|NZ|ONZ|Praw|Polaka|Dużej|Europejskiej|Samorządu|\p{Lu}))(?![\p{L}])/u;

/**
 * "art. 12 ust. 3" alone, where the text cites the same unit elsewhere with its act: that act, when it is the only one.
 * The automatic check already read it as such, and the finished answer still showed it unverified.
 */
function withActNamedElsewhere(references: DetectedLegalReference[]): DetectedLegalReference[] {
  const unit = (reference: DetectedLegalReference) => (reference.span ?? reference.claim).replace(/\s+/gu, " ").toLocaleLowerCase("pl");
  const acts = new Map<string, Set<string>>();
  for (const reference of references) {
    if (reference.kind !== "statute") continue;
    const act = reference.span ? reference.claim.slice(reference.span.length).trim() : ACT_SUFFIX.exec(reference.claim)?.[1] ?? actWrittenAfter(reference);
    if (!act) continue;
    const key = reference.span ? unit(reference) : unit(reference).replace(new RegExp(`\\s+${escapeRegExp(act.toLocaleLowerCase("pl"))}$`, "u"), "");
    acts.set(key, (acts.get(key) ?? new Set()).add(act));
  }
  return references.map((reference) => {
    if (reference.kind !== "statute" || reference.span || ACT_SUFFIX.test(reference.claim) || !/\s(?:ust|§|pkt|lit)/iu.test(reference.claim)) return reference;
    // Only a citation that names no act of its own, in any form.
    const at = reference.lineText.indexOf(reference.claim);
    const own = at < 0 ? "x" : reference.lineText.slice(at + reference.claim.length).replace(STATUS_MARKERS, "").replace(/\[[^\]\n]*\]/gu, "");
    if (!/^\s*(?:$|[).;:,]|[–—-]\s)/u.test(own) || /^\s*,?\s*\d/u.test(own)) return reference;
    const found = [...(acts.get(unit(reference)) ?? [])].sort((a, b) => a.length - b.length);
    if (!found[0] || !found.every((act) => act.startsWith(found[0]!))) return reference;
    return { ...reference, claim: `${reference.claim} ${found[0]}`, span: reference.claim };
  });
}

/** "art. 82 UFR" with the abbreviation in the claim, when the article stands right before it in capitals. */
function actMapAbbreviation(key: string, reference: DetectedLegalReference, found: RegExpExecArray): DetectedLegalReference | null {
  const written = ABBREVIATION_AFTER.exec(reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, ""))?.[1];
  if (!written || !/^\p{Lu}+$/u.test(written) || abbreviationKey(written) !== key) return null;
  return { ...reference, claim: `${reference.claim} ${written}`, span: reference.span ?? reference.claim };
}

function agreementCited(reference: DetectedLegalReference, defined: Map<string, TreatyName>): string | null {
  const written = reference.span ?? reference.claim;
  const found = new RegExp(`${escapeRegExp(written)}(?![\\d\\p{L}^])`, "u").exec(reference.lineText);
  if (!found) return null;
  const after = reference.lineText.slice(found.index + found[0].length);
  const named = treatyAfter(after);
  if (named) return named.name;
  const short = defined.size ? /^(?:\s*(?:,|i|oraz|lub|albo|[–-])?\s*(?:(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?![\p{L}\d])|\d+[a-z]?(?![\p{L}\d.])|art\.\s*\d+[a-z]?))*\s*(\p{Lu}{2,8})(?![\p{L}\d])/u.exec(after.replace(STATUS_MARKERS, ""))?.[1] : undefined;
  return short ? defined.get(short)?.name ?? null : null;
}

// "ustawy (z dnia …) o … (Dz.U. …) (dalej: UTH)" or "(UTH)": the statute's abbreviation in this text.
// Also in the bracket of the journal: "(Dz. U. z 2023 r. poz. 1790; dalej: u.p.n.o.)" (demand of 2026-12-26: art. 10
// of the act, read and verified, stood marked ⚠️ and blocked the file).
const ABBREVIATION_DEFINED =
  /(?<![\p{L}])ustaw(?:a|y|ie|ą|ę)\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s+)?(o\s+[^().;:\n]{6,200}?)\s*(?:\([^()\n]{0,80}Dz\.\s?U[^()\n]{0,80}\)\s*)?\((?:[^()\n]{0,80}Dz\.\s?U[^()\n]{0,80}[;,]\s*(?=dalej|zwan))?(?:(?:dalej|zwan\p{L}*\s+dalej)(?:\s+(?:jako|też))?\s*[:\-–]?\s*)?[„"“]?(?:ustawa\s+(?=\p{Lu}{2}))?([^()„”"“\s]{2,12})[”"“]?\)/giu;
// The same without a bracket: "(art. 82 ustawy o fundacji rodzinnej, dalej: UFR)" (own case set 2026-12-31: every later
// "art. 8 UFR" stood as unverified).
const ABBREVIATION_DEFINED_INLINE =
  /(?<![\p{L}])ustaw(?:a|y|ie|ą|ę)\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s+)?(o\s+[^(),.;:\n]{6,200}?)\s*(?:\([^()\n]{0,80}Dz\.\s?U[^()\n]{0,80}\)\s*)?,?\s*(?:[–—-]\s*)?dalej(?:\s+(?:jako|też|zwan\p{L}*))?\s*[:\-–]?\s*[„"“]?(\p{Lu}{2,8}|(?:\p{L}{1,3}\.\s?){2,8})(?![\p{L}])/giu;
// A list of abbreviations: "Skróty: UFR – ustawa o fundacji rodzinnej (Dz.U. …), PrUp – …".
const ABBREVIATION_LISTED =
  /(?<![\p{L}\d.])(\p{Lu}[\p{L}]{1,7}|(?:\p{L}{1,3}\.\s?){2,8})\s*(?:[–—-]|=)\s*ustaw(?:a|y|ę)\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s+)?(o\s+[^().,;:\n]{6,200}?)\s*(?=[().,;:\n]|$)/gmu;
// The abbreviation right after an article: "art. 7 UTH", "art. 7 u.t.h."; a heading in capitals is none.
// "art. 54 ustawy AML" as well: the word before it adds nothing.
const ABBREVIATION_AFTER = /^(?:\s*(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*[\da-z]+(?![\p{L}]))*\s*(?:ustawy\s+(?=\p{Lu}{2}))?(\p{Lu}{2,8}|(?:\p{Ll}{1,3}\.\s?){2,8})(?![\p{L}])(?!\s+\p{Lu}{2})/u;
// "art. 10 ust. 1 pkt 2 ustawy" and no name after it.
const ACT_NAMED_STATUTE = /^(?:\s*(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*[\da-z]+(?![\p{L}]))*\s*ustawy(?!\p{L})(?!\s*(?:\(|[–—-]|(?:z|o|Prawo|Kodeks|Ordynacja)(?![\p{L}])))/u;
const NOT_ACT_ABBREVIATION = /^(?:uste?|pkt|lit|tj|mint?|itd|itp|np|zezm|ww|tzn|mn|cyt|dz|dzu|ver|eli|isap|sn|nsa|wsa|tsue|tk|etpc|saos|sa|so|sr|ue|we|rp)$/u;
const abbreviationKey = (value: string): string => value.replace(/[.\s]/gu, "").toLocaleLowerCase("pl");

// "ustawy z dnia 8 marca 2013 r. o przeciwdziałaniu …": the act's full name, up to the bracket or the end of the phrase.
const ACT_IN_FULL = /(?<![\p{L}])[Uu]staw(?:a|y|ie|ą|ę)\s+(?:z\s+(?:dnia\s+)?(\d{1,2}\s+\p{L}+\s+\d{4})\s*r?\.?\s+)?(o\s+[^().,;:|\n]{6,200}?)\s*(?=[().,;:|\n]|$|\s(?:i|oraz|lub|a\s+także|w\s+z\p{L}+)\s+(?:art|§|ustaw|Kodeks))/gu;
// After an article (and its units): "tej ustawy", "tejże ustawy", or the act by its date alone.
const ACT_REFERRED = /^(?:\s*(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*[\da-z]+(?![\p{L}])|\s*(?:,|i|oraz|lub)\s*\d+[a-z]?(?![\p{L}\d]))*\s*(?:(?:(?:tej(?:że)?|powołanej|wskazanej)\s+ustawy(?!\s+(?:z\s|o\s))|(?:wyżej\s+|ww\.\s*)(?:powołanej|wskazanej|wymienionej|przywołanej|cytowanej)\s+ustawy|ustawy\s+(?:powołanej|wskazanej|wymienionej|przywołanej|cytowanej)\s+(?:(na\s+(?:wstępie|początku))|wyżej|powyżej))|ustawy\s+z\s+(?:dnia\s+)?(\d{1,2}\s+\p{L}+\s+\d{4})(?!\s*(?:r\b\.?\s*)?(?:o|Prawo|Kodeks|Ordynacja|[–—-])(?![\p{L}])))/u;

/**
 * The act a letter names once in full and then "tej ustawy" or by its date: the one named last above, or the only one
 * of that date (demand of 2026-12-26: "art. 10 ust. 1 pkt 2 tej ustawy", read and verified, stood marked ⚠️, with it
 * every other mention of art. 10, and the finished letter went back to the model for its file).
 */
function referredAct(text: string): (line: number, at: number, own: string) => string | null {
  const starts = [0];
  for (const match of text.matchAll(/\r?\n/gu)) starts.push(match.index + match[0].length);
  // A mark ends the name ("… niedotyczących pracowników ✅ [VER" was taken for the act's title); the same length keeps the positions.
  const plain = text.replace(STATUS_MARKERS, (mark) => "|".padEnd(mark.length));
  const named = [...plain.matchAll(ACT_IN_FULL)].map((match) => ({ at: match.index, date: match[1]?.replace(/\s+/gu, " ") ?? null, title: match[2]!.replace(/[*_]/gu, "").replace(/\s+/gu, " ").trim() }));
  // Any act named between ("Kodeks cywilny", "KPC") makes "tej ustawy" point elsewhere.
  return (line, at, own) => {
    const found = ACT_REFERRED.exec(own);
    if (!found) return null;
    const position = (starts[line - 1] ?? 0) + at;
    // "ustawy powołanej na wstępie": the act the letter names first (notice of termination, live 2026-12-31).
    if (found[1]) return named[0] && named[0].at < position ? `ustawy ${named[0].title}` : null;
    if (found[2]) {
      const titles = new Set(named.filter((item) => item.date === found[2]!.replace(/\s+/gu, " ")).map((item) => item.title));
      // "… handlowych" and "… handlowych przysługuje": one act, its name with the words that follow it in a sentence.
      const [shortest] = [...titles].sort((a, b) => a.length - b.length);
      return shortest && [...titles].every((title) => title.startsWith(shortest)) ? `ustawy ${shortest}` : null;
    }
    const last = named.filter((item) => item.at < position).at(-1);
    if (!last) return null;
    const between = text.slice(last.at, position).replace(STATUS_MARKERS, "");
    return actsIn(between).size > 0 || /(?<![\p{L}])(?:kodeks|konstytucj|rozporządzeni|ordynacj|dyrektyw)\p{L}*|(?<![\p{L}])praw[ao]\s+\p{Ll}+(?:ego|e)(?![\p{L}])/iu.test(between) ? null : `ustawy ${last.title}`;
  };
}

// The full name of a statute right after the article, up to the bracket with its journal address or short title.
const DATED_TITLE = /^\s*ustawy\s+z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*(?:r\.?|roku)?\s+(o\s+[^().;:\n]{6,200}?)\s*\(\s*(?:tekst\s+jedn|t\.\s?j|Dz\.\s?U|dalej|zwan)/iu;

// "(Dz. U. …; dalej: ustawa o opóźnieniach)": the act's own title cut short in the letter.
const SHORT_TITLE_DEFINED =
  /(?<![\p{L}])ustaw(?:a|y|ie|ą|ę)\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s+)?(o\s+[^().;:\n]{6,200}?)\s*\((?:[^()\n]{0,160}[;,]\s*)?(?:dalej|zwan\p{L}*\s+dalej)(?:\s+(?:jako|też))?\s*[:\-–]?\s*[„"“]?ustaw[aąyę]\s+(o\s+[^()„”"“\n]{3,80}?)[”"“]?\s*\)/giu;

/**
 * The short titles a letter gives its statutes, each with the words that cite it right after an article ("art. 5 ustawy o
 * opóźnieniach"): read and verified, the article stood without its act beside art. 5 KC, and the finished file carried
 * „NIE SKŁADAĆ … art. 5” (live pleading 2026-12-27). One short title given to two acts names neither.
 */
function definedShortTitles(text: string): Array<{ short: RegExp; act: string }> {
  const plain = (value: string) => value.replace(/[*_]/gu, "").replace(/\s+/gu, " ").trim();
  const acts = new Map<string, Set<string>>();
  for (const [, title, short] of text.matchAll(SHORT_TITLE_DEFINED)) {
    const key = plain(short!).toLocaleLowerCase("pl");
    acts.set(key, (acts.get(key) ?? new Set()).add(`ustawy ${plain(title!)}`));
  }
  return [...acts]
    .filter(([, named]) => named.size === 1)
    // The longer first: "o opóźnieniach w transporcie" is not "o opóźnieniach".
    .sort(([a], [b]) => b.length - a.length)
    .map(([key, named]) => ({
      short: new RegExp(`^(?:\\s*(?:§|ust\\.?|pkt|lit\\.?|zd\\.?)\\s*[\\da-z]+(?![\\p{L}]))*\\s*ustawy\\s+${escapeRegExp(key).replace(/ /gu, "\\s+")}(?![\\p{L}])`, "iu"),
      act: [...named][0]!
    }));
}

function definedAbbreviations(text: string): Map<string, string> {
  const defined = new Map<string, string>();
  for (const [, title, short] of [...text.matchAll(ABBREVIATION_DEFINED), ...text.matchAll(ABBREVIATION_DEFINED_INLINE)]) {
    // "(…; dalej: ustawa)", then "art. 10 ust. 1 pkt 2 ustawy": read and verified, it stood marked ⚠️ and the
    // demand's file carried the warning (2026-12-27). Defined for two acts it names neither.
    if (/^ustaw[aąyę]$/iu.test(short!)) {
      const act = `ustawy ${title!.replace(/\s+/gu, " ").replace(/[*_]/gu, "").trim()}`;
      defined.set("ustawa", defined.has("ustawa") && defined.get("ustawa") !== act ? "" : act);
      continue;
    }
    if (/\p{Lu}{2}|\p{L}\.\s?\p{L}/u.test(short!)) defined.set(abbreviationKey(short!), `ustawy ${title!.replace(/\s+/gu, " ").replace(/[*_]/gu, "").trim()}`);
  }
  for (const [, short, title] of text.matchAll(ABBREVIATION_LISTED)) {
    const key = abbreviationKey(short!);
    if (/\p{Lu}{2}|\p{L}\.\s?\p{L}/u.test(short!) && !defined.has(key)) defined.set(key, `ustawy ${title!.replace(/\s+/gu, " ").replace(/[*_]/gu, "").trim()}`);
  }
  // The abbreviation first, whatever stands between: "„UFR” oznacza ustawę o fundacji rodzinnej", "| UFR | ustawa o … |".
  for (const found of text.matchAll(ABBREVIATION_FIRST)) {
    const key = abbreviationKey(found[1]!);
    if (defined.has(key) || actsIn(found[1]!).size > 0) continue;
    const meant = text.slice(found.index + found[0].length, found.index + found[0].length + 300);
    const title = STATUTE_MEANT.exec(meant)?.[1];
    // "PB – Prawo budowlane; PW – Prawo wodne": codes and laws named without the word "ustawa".
    const law = title ? null : LAW_MEANT.exec(meant)?.[1];
    if (law) {
      defined.set(key, law.replace(/[*_]/gu, "").replace(/\s+/gu, " ").trim());
      continue;
    }
    const eu = title ? null : euActAfter(meant);
    if (title) defined.set(key, `ustawy ${title.replace(/[*_]/gu, "").replace(/\s+/gu, " ").trim()}`);
    else if (eu && !euAct(found[1]!)) defined.set(key, euActCited(eu));
  }
  // An EU act shortened by the answer: "rozporządzenie (UE) 2015/1589 (dalej: RP)".
  for (const [, act, short] of text.matchAll(EU_ABBREVIATION_DEFINED)) {
    const eu = euActAfter(act!);
    if (eu && !defined.has(abbreviationKey(short!)) && !euAct(short!)) defined.set(abbreviationKey(short!), euActCited(eu));
  }
  return defined;
}

const LAW_MEANT = /^(?:ustaw\p{L}*\s*[–—-]\s*)?((?:Praw(?:o|a|em)|Kodeks\p{L}{0,3}|Ordynacj\p{L}{1,2})\s+[^().,;:|\t\n]{4,80}?)\s*(?=[().,;:|\t\n]|$)/u;
const STATUTE_MEANT = /^ustaw(?:a|y|ę)\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*r?\.?\s+)?(o\s+[^().,;:|\t\n]{6,200}?)\s*(?=[().,;:|\t\n]|$)/u;
const EU_ABBREVIATION_DEFINED = /(?<![\p{L}])((?:rozporządzeni|dyrektyw|decyzj)\p{L}*[^().;:|\n]{0,40}?(?:\([^()\n]{2,8}\)\s*)?(?:nr\s*)?\d{2,4}\/\d{1,4}(?:\/\p{Lu}{2,3})?)[^().;:|\n]{0,160}?(?:\(|,\s*)(?:dalej\s*(?:jako|zwan\p{L}*)?\s*[:–-]?\s*)[„"“]?(\p{Lu}[\p{L}]{0,6}\p{Lu})(?![\p{L}\d])/gu;

/** The abbreviation written right after an article, unless a known code's or an ordinary one ("m.in."). */
// The term a demand sets its addressee is its sender's choice: "wezwanie do zapłaty z terminem 7 dni" got ⚠️
// [NIEWERYFIKOWANE] in a plan of action (live report 2026-12-29).
const SET_BY_SENDER = /(?<![\p{L}])(?:wezwani(?:e|em|a|u)(?![\p{L}])[^.;|]{0,60}(?<![\p{L}])(?:z|w|wyznacz\p{L}*)\s+(?:\p{L}+\s+){0,2}termin\p{L}*,?\s+(?:np\.\s+|na\s+przykład\s+)?(?:\p{L}+\s+){0,2}|termin\p{L}*\s+(?:z|w)\s+wezwani\p{L}+[*_:\s–-]*(?:to\s+)?)$/iu;
// An act map's label ("art. 6f OchrLok", "art. 48 PrBud"): written after it, the act's name came out twice, "art. 6f
// ustawy o ochronie praw lokatorów OchrLok" (live report 2026-12-29).
const MAP_LABEL_AFTER = /^\s*(?=[\p{L}]*[a-ząćęłńóśźż])[A-ZŁŚŻŹĆ][a-ząćęłńóśźż]{0,6}[A-ZŁŚŻŹĆ][\p{L}]{0,10}(?![\p{L}\d])/u;
/** "lit. a", "zd. 2" written after a claim: they belong to it, the act's name comes after them. */
const SUBUNITS_AFTER = /^(?:\s*(?:lit\.|zd\.|zdanie)\s*[\da-z]+(?![\p{L}\d]))+/u;
function ownAbbreviation(own: string): string | null {
  const found = ABBREVIATION_AFTER.exec(own.replace(STATUS_MARKERS, ""))?.[1];
  if (!found || actsIn(found).size > 0) return null;
  const key = abbreviationKey(found);
  return NOT_ACT_ABBREVIATION.test(key) ? null : key;
}

/**
 * The abbreviation of the act these words after an article cite, also one closing the enumeration ("art. 19 ust. 2
 * pkt 1 i art. 21 UKSC"): the articles of the court-costs act were verified as KPC, named earlier on the line, and
 * art. 20 KPC judged on their wording (live claim 2026-12-25).
 */
export function citedAbbreviation(after: string): string | null {
  for (const segment of after.split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d+[\p{L}]?(?:[\^⁰¹²³⁴⁵⁶⁷⁸⁹]+\d*)?(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\d\p{L}]+[⁰¹²³⁴⁵⁶⁷⁸⁹]*)*/iu)) {
    if (/^\s*(?:,|i|oraz|lub|albo|a także|[–-])?\s*$/u.test(segment)) continue;
    return ownAbbreviation(segment.slice(0, 160));
  }
  return null;
}

const TERM_CHANGED_TO = /(?<!\p{L})(?:wydłuż|przedłuż|skróc|podwyższ|podnies|obniż|zmien)\p{L}*\s+(?:\p{L}+\s+){0,2}(?:do|na)\s+\**$/iu;
const TERM_FITS = /^\**\s+(?:mieści|mieszczą)\s+się\s+w\s/iu;

const APP_CONTROL_NOTE = /^\s*(?:⚠️?\uFE0F?\s*Kontrola aplikacji:|\[NAZWA AKTU DO SPRAWDZENIA:)/u;

// Units after the article number in a ledger claim ("art. 35 ust. 3 Prawa budowlanego" -> the act
// "Prawa budowlanego").
const CLAIM_UNITS = /^art\.\s*\d+[a-z]*(?:\^\d+)?(?:\s*(?:,|i|oraz)?\s+(?:§|ust\.?|pkt|lit\.?|zd\.?)\s*[\da-z]+(?:\^\d+)?)*\s*/iu;
// Codes are divided into paragraphs: "ust." never is a code's unit.
const CODE_ACT = /^(?:KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|KKS|KKW)$/u;
const ARTICLE_NUMBER = /^art\.\s*(\d+[a-z]*(?:\^\d+)?)/iu;
// Status markers after an article are no act ("✅ [VER: …/eli/acts/DU/…]").
const STATUS_MARKERS = /✅\s*\[VER:[^\]\r\n]*\]|⚠️?\s*\[NIEWERYFIKOWANE\]|🟨\s*\[KOTWICA-URZĘDOWA[^\]\r\n]*\]/gu;
const escapeRegExp = (value: string): string => value.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&");

export type CompletedArticleAct = { line: number; claim: string; act: string };

const PARAGRAPH_CODE = /^(?:KC|KPC|KK|KPK|KKW|KP|KPA|KRO|KSH|KW|KPW|KKS|PPSA)$/iu;

/** Bare articles left after completion whose number this turn verified in several acts. */
export type AmbiguousBareArticle = { line: number; claim: string; acts: string[] };

export function ambiguousBareArticles(text: string, ledger: VerificationLedger): AmbiguousBareArticle[] {
  const actsByNumber = verifiedActsByNumber(ledger);
  // The two acts of the closing disclaimer (shared/DISCLAIMER.md), read only for it: "art. 6 KC" is not in doubt
  // because art. 6 of the act on radcowie prawni was read too (CLI test 2026-12-22).
  for (const acts of actsByNumber.values()) for (const act of acts) if (/radcach\s+prawnych|o\s+adwokaturze/iu.test(act) && !/radc\p{L}+\s+prawn|adwokatur/iu.test(text)) acts.delete(act);
  const result: AmbiguousBareArticle[] = [];
  for (const reference of detectLegalReferences(text)) {
    if (reference.kind !== "statute") continue;
    const guessed = Boolean(reference.span) && ACT_SUFFIX.test(reference.claim);
    if (ACT_SUFFIX.test(reference.claim) && !guessed) continue;
    const number = ARTICLE_NUMBER.exec(reference.claim)?.[1]?.toLocaleLowerCase("pl");
    const written = reference.span ?? reference.claim;
    // The codes are divided into paragraphs: "art. 6 ust. 4" is no article of KC, and the reader was asked to choose
    // between KC and the act on tenants (live guide 2026-12-29).
    const found = number ? actsByNumber.get(number) : undefined;
    const acts = found && /^art\.?\s*\S+\s+ust(?:\.|\s)/iu.test(written) ? new Set([...found].filter((act) => !PARAGRAPH_CODE.test(act))) : found;
    if (!acts || acts.size < 2) continue;
    // The act written in the citation itself ("art. 17 § 1 pkt 2 k.p.k.") names it (live case: read as
    // bare because the claim's suffix was normalized and art. 17 RODO was verified in the same turn).
    if (actsIn(written).size > 0 || namesOtherAct(written) || euAct(written)) continue;
    const at = reference.lineText.indexOf(written);
    const own = at < 0 ? "" : reference.lineText.slice(at + written.length).replace(STATUS_MARKERS, "").split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!.slice(0, 120);
    if (actsIn(own).size > 0 || namesOtherAct(own) || euAct(own) || ownAbbreviation(own) || MAP_LABEL_AFTER.test(own)) continue;
    result.push({ line: reference.line, claim: reference.span ?? reference.claim, acts: [...acts].map(actLabel) });
  }
  return result;
}

function verifiedActsByNumber(ledger: VerificationLedger): Map<string, Set<string>> {
  const actsByNumber = new Map<string, Set<string>>();
  for (const record of ledger.all()) {
    if (record.status !== "VERIFIED" || record.kind !== "statute") continue;
    const claim = canonicalArticleLead(compactActAbbreviations(record.claim));
    const number = ARTICLE_NUMBER.exec(claim)?.[1]?.toLocaleLowerCase("pl");
    const act = claim.replace(CLAIM_UNITS, "").trim();
    if (!number || !act) continue;
    actsByNumber.set(number, (actsByNumber.get(number) ?? new Set()).add(act));
  }
  return actsByNumber;
}

const DOTTED_CODE: Record<string, string> = { KC: "k.c.", KPC: "k.p.c.", KK: "k.k.", KPK: "k.p.k.", KPA: "k.p.a.", KP: "k.p.", KRO: "k.r.o.", KSH: "k.s.h.", KW: "k.w.", KPW: "k.p.w." };

// The rest of a title the claim gives short ("ustawy o prawie autorskim" + "i prawach pokrewnych").
const TITLE_REST = /^ (?:i prawach pokrewnych|i usług(?![\p{L}])|w sprawach cywilnych|i hipotece|i Rejestrze Zastawów|konkurencji i konsumentów)/iu;
// Another "i …" in lower case may still be the title; an article, an act or a verb form is not looked for.
const TITLE_MAY_GO_ON = /^ (?:i|oraz) (?!(?:art|§|ust|pkt|ustaw|rozporządz|kodeks|przepis)[\p{L}.]*(?![\p{L}]))\p{Ll}/iu;

/**
 * The Dz.U. address of the text each provision was read from in ELI, written once per act at
 * its first citation ("art. 415 KC (Dz.U. 2026 poz. 795)"), when the answer gives that act no
 * Dz.U. address of its own. From the ledger, never from the model's memory: of the Dz.U.
 * addresses models wrote in test 500 only 48% were the text actually read.
 */
export function addVerifiedJournalAddresses(text: string, ledger: VerificationLedger): { text: string; added: string[] } {
  const journalByAct = new Map<string, string>();
  for (const record of ledger.all()) {
    if (record.status !== "VERIFIED" || record.kind !== "statute") continue;
    const eli = record.currentEli ?? /\/eli\/acts\/(DU\/\d{4}\/\d+)\//u.exec(record.sourceUrl ?? "")?.[1];
    const match = eli ? /^DU\/(\d{4})\/(\d+)$/u.exec(eli) : null;
    const act = canonicalArticleLead(compactActAbbreviations(record.claim)).replace(CLAIM_UNITS, "").trim();
    if (!match || !act || journalByAct.has(act)) continue;
    journalByAct.set(act, `Dz.U. ${match[1]} poz. ${match[2]}`);
  }
  if (journalByAct.size === 0) return { text, added: [] };
  const lines = text.split("\n");
  // The wording a correction replaces is a quote of the stored letter: an address added to it, and the letter no
  // longer has such a sentence (live pleading 2026-12-25: the correction of the value in dispute was not applied).
  const quoted = new Set<number>();
  let inQuote = false;
  lines.forEach((line, index) => {
    if (/^\s*BYŁO:/u.test(line)) inQuote = true;
    else if (/^\s*(?:MA BYĆ:|=== )/u.test(line)) inQuote = false;
    if (inQuote) quoted.add(index + 1);
  });
  const added: string[] = [];
  const done = new Set<string>();
  for (const reference of detectLegalReferences(text)) {
    if (reference.kind !== "statute" || reference.span || quoted.has(reference.line)) continue;
    const code = ACT_SUFFIX.exec(reference.claim)?.[1]?.toUpperCase();
    const lineText = lines[reference.line - 1] ?? "";
    let act: string | undefined;
    let end = -1;
    if (code) {
      act = code;
      const written = new RegExp(`${escapeRegExp(reference.claim.replace(ACT_SUFFIX, ""))}\\s+(?:${escapeRegExp(code)}|${escapeRegExp(DOTTED_CODE[code] ?? code)})(?![\\p{L}])`, "iu").exec(lineText);
      if (written) end = written.index + written[0].length;
    } else {
      const at = lineText.indexOf(reference.claim);
      const after = at < 0 ? "" : lineText.slice(at + reference.claim.length);
      act = [...journalByAct.keys()].find((name) => !ACT_SUFFIX.test(` ${name}`) && after.toLocaleLowerCase("pl").startsWith(` ${actLabel(name).toLocaleLowerCase("pl")}`));
      if (act) {
        end = at + reference.claim.length + 1 + actLabel(act).length;
        // Nor inside a word: the claim checked was "Prawa budowlane", the answer has "Prawa budowlanego" (contract 2026-12-31).
        end += /^\p{L}*/u.exec(lineText.slice(end))![0].length;
        // Never inside a title: "ustawy o prawie autorskim (Dz.U. 2025 poz. 24) i prawach pokrewnych" (contracts 2026-12-27).
        const rest = lineText.slice(end);
        const title = TITLE_REST.exec(rest);
        if (title) end += title[0].length;
        else if (TITLE_MAY_GO_ON.test(rest)) continue;
      }
    }
    if (!act || end < 0 || done.has(act)) continue;
    const journal = journalByAct.get(act);
    if (!journal) continue;
    // Words in quotation marks are their source's: a judgment of 2011 "quoted" a Dz.U. of 2026 (live 2026-12-29).
    const upTo = lineText.slice(0, end);
    if (upTo.lastIndexOf("„") > Math.max(upTo.lastIndexOf("”"), upTo.lastIndexOf('"'))) continue;
    done.add(act);
    // The act already has an address in the answer: the model's own stays (G8 checks it), also in the long form of a
    // letter ("Dz. U. z 2026 r. poz. 468 z późn. zm.; dalej: k.p.c."), where a second one was added (objection 2026-12-26).
    const [, year, position] = /(\d{4}) poz\. (\d+)/u.exec(journal)!;
    if (/Dz\.\s?U\./u.test(lineText.slice(end, end + 80)) || new RegExp(`Dz\\.\\s?U\\.\\s*(?:z\\s*)?${year}(?:\\s*r\\.)?,?\\s*(?:nr\\s*\\d+,?\\s*)?poz\\.\\s*${position}(?!\\d)`, "iu").test(text)) continue;
    lines[reference.line - 1] = `${lineText.slice(0, end)} (${journal})${lineText.slice(end)}`;
    added.push(`${act}: ${journal}`);
  }
  // An address of another act verified in this turn written after a code ("art. 119 § 1 KW
  // (Dz.U. 2026 poz. 1342)", 1342 being the KK t.j.; user report 2026-11-11): the model mixed
  // the two acts up, so the address is replaced with the one the provision was read from.
  // An address of no verified act stays as written (G8 checks it).
  const actByJournal = new Map([...journalByAct].map(([name, journal]) => [journal, name]));
  for (let index = 0; index < lines.length; index += 1) {
    lines[index] = lines[index]!.replace(
      /(?<![\p{L}])(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|k\.c\.|k\.p\.c\.|k\.k\.|k\.p\.k\.|k\.p\.a\.|k\.p\.|k\.r\.o\.|k\.s\.h\.|k\.w\.|k\.p\.w\.)((?:\]\([^)\s]{1,400}\))?(?:\s*(?:✅|⚠️)\s*\[[^\]\n]{0,300}\])?\s*\((?:t\.\s?j\.\s*)?)Dz\.\s?U\.\s*(?:z\s*)?(\d{4})(?:\s*r\.)?,?\s*poz\.\s*(\d+)/gu,
      (whole, written: string, between: string, year: string, position: string) => {
        const code = Object.entries(DOTTED_CODE).find(([, dotted]) => dotted === written)?.[0] ?? written;
        const own = journalByAct.get(code);
        const cited = `Dz.U. ${year} poz. ${Number(position)}`;
        const other = actByJournal.get(cited);
        if (!own || own === cited || !other || other === code) return whole;
        added.push(`${code}: ${cited} -> ${own}`);
        return `${written}${between}${own}`;
      }
    );
  }
  return added.length ? { text: lines.join("\n"), added } : { text, added };
}

/** The units of the reference ("art. 35 ust. 3") exist in a VERIFIED record of the act. */
function unitInVerifiedAct(ledger: VerificationLedger, claim: string, act: string): boolean {
  const canonical = canonicalArticleLead(compactActAbbreviations(claim));
  const units = canonical.replace(ARTICLE_NUMBER, "").trim();
  if (!units) return true;
  if (CODE_ACT.test(act) && /(?<![\p{L}])ust\./iu.test(units)) return false;
  const wanted = comparableClaim(`${canonical} ${act}`);
  const article = ARTICLE_NUMBER.exec(canonical)?.[0] ?? "";
  return ledger.all().some((record) => {
    if (record.status !== "VERIFIED" || record.kind !== "statute") return false;
    const recordClaim = comparableClaim(canonicalArticleLead(compactActAbbreviations(record.claim)));
    if (recordClaim === wanted || recordClaim.startsWith(wanted.replace(comparableClaim(act), "").trim() + " ") && recordClaim.endsWith(comparableClaim(act))) return true;
    // The whole article read: its text has the unit ("§ 3", "3." for ust. 3, "3)" for pkt 3).
    if (recordClaim !== comparableClaim(`${article} ${act}`) || !record.evidence) return false;
    return [...units.matchAll(/(§|ust\.?|pkt|lit\.?)\s*(\d+[a-z]*|[a-z])\b/giu)].every(([, kind, value]) => {
      const unit = escapeRegExp(value!);
      const pattern = kind === "§" ? `§\\s*${unit}(?![\\d\\p{L}])` : kind!.startsWith("ust") ? `(?<!§\\s*)(?:^|\\s)${unit}\\.\\s` : `(?:^|\\s)${unit}\\)`;
      return new RegExp(pattern, "iu").test(record.evidence!);
    });
  });
}

/** "o Policji" read off a claim is "ustawy o Policji" in the text. */
const actLabel = (act: string): string => {
  // An act fixed by its ELI (actHoldingArticle): the journal address a reader knows.
  const eli = /^(DU|MP)\/(\d{4})\/(\d+)$/u.exec(act);
  if (eli) return `(${eli[1] === "DU" ? "Dz.U." : "M.P."} ${eli[2]} poz. ${eli[3]})`;
  return /^(?:o|z\s+dnia)\s/iu.test(act) ? `ustawy ${act}` : act;
};

/** A statute's own title right after the article ("art. 40 ust. 1 Prawa o ruchu drogowym"): named already, never written twice (live claim 2027-01-01). */
const ACT_TITLE_AFTER = /^\s*(?:Praw(?:o|a|u|em|ie)|Kodeks\p{L}*|Ordynacj\p{L}*|Konstytucj\p{L}*|[Uu]staw\p{L}*)(?!\p{L})/u;

/** An instrument named in words after an article: "art. 3 lit. g Protokołu kartageńskiego", "art. 16 Regulaminu …". */
const INSTRUMENT_AFTER = /^\s*(?:Konwencj|Protokoł|Protokół|Statu[ct]|Traktat|Pakt|Kart|Układ|Porozumieni|Regulamin|Regulacj|Umow|[Dd]yrektyw|[Dd]ecyzj|[Rr]ozporządze)\p{L}*/u;
/** An EU act or an agreement named before it: "decyzją 2005/370/WE, art. 1", "AI Act … Obowiązki z art. 26". */
const INSTRUMENT_BEFORE =
  /(?<![\p{L}\d])(?:(?:AI|Data|Digital\s+\p{Lu}\p{L}+)\s+Act|DSA|DMA|RODO|GDPR|eIDAS|NIS\s?2|(?:dyrektyw|decyzj|rozporządze)\p{L}*\s+(?:\([\p{L}, ]+\)\s*)?(?:nr\s*)?\d+\/\d+|Konwencj\p{L}*|(?:Protoko|Traktat|Pakt)\p{L}*\s+\p{L}+)(?![\p{L}])/giu;

/**
 * The line (or its heading) speaks of an EU act or an agreement after the last mention of this act: a bare article
 * there is that instrument's, not the article of the same number read elsewhere in the turn. Three answers of the
 * 2026-12-31 run got a wrong act this way ("decyzją 2005/370/WE, art. 1 rozporządzenia (UE) 2015/1589").
 */
function underAnotherInstrument(before: string, act: string): boolean {
  const last = [...before.matchAll(INSTRUMENT_BEFORE)].at(-1);
  if (!last) return false;
  const own = Math.max(before.toLocaleLowerCase("pl").lastIndexOf(act.toLocaleLowerCase("pl")), before.lastIndexOf(DOTTED_CODE[act] ?? act));
  return own < last.index;
}

/**
 * The act of an article the answer cites bare ("art. 36a"), written into the text when the turn
 * verified that article number in exactly one act ("art. 36a u.k.s.c." read from ELI): the
 * reader sees which act is meant and every gate reads the same provision. No model call.
 * Test 500 dumps: 43% of answers cite articles bare; 61% of those have one verified act.
 * An article verified in several acts, or in none, is left as written (G8 marks or asks).
 */
export function completeBareArticleActs(
  text: string,
  ledger: VerificationLedger
): { text: string; completed: CompletedArticleAct[] } {
  const actsByNumber = new Map<string, Set<string>>();
  for (const record of ledger.all()) {
    if (record.status !== "VERIFIED" || record.kind !== "statute") continue;
    const claim = canonicalArticleLead(compactActAbbreviations(record.claim));
    const number = ARTICLE_NUMBER.exec(claim)?.[1]?.toLocaleLowerCase("pl");
    const act = claim.replace(CLAIM_UNITS, "").trim();
    if (!number || !act) continue;
    actsByNumber.set(number, (actsByNumber.get(number) ?? new Set()).add(act));
  }
  if (actsByNumber.size === 0) return { text, completed: [] };
  const references = detectLegalReferences(text);
  // The same number written with another act elsewhere in the answer: not completed (ambiguous).
  const writtenActs = new Map<string, Set<string>>();
  const ownText = (reference: DetectedLegalReference): string => {
    const found = new RegExp(`${escapeRegExp(reference.span ?? reference.claim)}(?![\\d\\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰])`, "u").exec(reference.lineText);
    return found ? reference.lineText.slice(found.index + found[0].length).replace(STATUS_MARKERS, "").split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!.slice(0, 120) : "";
  };
  for (const reference of references) {
    if (reference.kind !== "statute") continue;
    const number = ARTICLE_NUMBER.exec(reference.claim)?.[1]?.toLocaleLowerCase("pl");
    if (!number) continue;
    // Written with a code ("art. 35 KPA") or with an act named in words after it ("art. 35 ust. 3
    // Prawa budowlanego"): the act this number has in the answer's own words.
    const act = !reference.span ? ACT_SUFFIX.exec(reference.claim)?.[1]?.toUpperCase() : undefined;
    // Named in words as the very act this number was verified in ("art. 6 ust. 1, 3 i 4 ustawy o
    // ochronie praw lokatorów", live C12-018): that act, not another one.
    const own = ownText(reference).replace(/^[\s,;:)(*_]+/u, "").toLocaleLowerCase("pl");
    // The ledger keeps "o ochronie praw lokatorów" (no "ustawy", no date): its name right after the number.
    const sameAct = [...(actsByNumber.get(number) ?? [])].find((verified) => verified.length > 8 && own.slice(0, 160).includes(verified.toLocaleLowerCase("pl")));
    const named = !act && !sameAct && namesOtherAct(ownText(reference)) ? "\u0000named" : undefined;
    if (sameAct) {
      writtenActs.set(number, (writtenActs.get(number) ?? new Set()).add(sameAct));
      continue;
    }
    if (act || named) writtenActs.set(number, (writtenActs.get(number) ?? new Set()).add((act ?? named)!));
  }
  const lines = text.split("\n");
  const completed: CompletedArticleAct[] = [];
  const cursor = new Map<number, number>();
  for (const reference of references) {
    if (reference.kind !== "statute") continue;
    // An act the gate borrowed from the line or the answer ("art. 7 KPA …, art. 49g" read as
    // art. 49g KPA) is a guess: written as bare, unless that act has the article verified.
    const guessed = Boolean(reference.span) && ACT_SUFFIX.exec(reference.claim)?.[1]?.toUpperCase();
    if (ACT_SUFFIX.test(reference.claim) && !guessed) continue;
    const number = ARTICLE_NUMBER.exec(reference.claim)?.[1]?.toLocaleLowerCase("pl");
    const acts = number ? actsByNumber.get(number) : undefined;
    if (!number || !acts || acts.size !== 1) continue;
    const act = [...acts][0]!;
    if (guessed && act === guessed) continue;
    const written = writtenActs.get(number);
    if (written && [...written].some((other) => other !== act)) continue;
    // "art. 35 ust. 3" with only art. 35 KPA verified: KPA has paragraphs, no ust. 3 — the
    // article is Prawo budowlane's. The unit written has to be in the verified act.
    if (!unitInVerifiedAct(ledger, guessed ? reference.span! : reference.claim, act)) continue;
    const lineText = lines[reference.line - 1] ?? "";
    const from = cursor.get(reference.line) ?? 0;
    const found = new RegExp(`${escapeRegExp(reference.span ?? reference.claim)}(?![\\d\\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰])`, "u").exec(lineText.slice(from));
    if (!found) continue;
    // "art. 6b ust. 2 pkt 9 lit. a OchrLok": the act stands after the letter ("pkt 9 OchrLok lit. a OchrLok", live 2026-12-30).
    const claimEnd = from + found.index + found[0].length;
    const end = claimEnd + (SUBUNITS_AFTER.exec(lineText.slice(claimEnd))?.[0].length ?? 0);
    // Words in quotation marks are their source's: the statute's "dłużnika, o których mowa w art. 833 § 6" got "KPC"
    // written into it (live letter 2026-12-27).
    const before = lineText.slice(0, end);
    if (before.lastIndexOf("„") > Math.max(before.lastIndexOf("”"), before.lastIndexOf('"'))) {
      cursor.set(reference.line, end);
      continue;
    }
    // "art. 168 § 1 i art. 169 ustawy z dnia 17 listopada 1964 r. – Kodeks …": the act named after the last article of
    // the enumeration is the act of each of them.
    const listed = lineText.slice(end).replace(STATUS_MARKERS, "").split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d+\p{L}?[¹²³⁴⁵⁶⁷⁸⁹⁰]*(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\d\p{L}]+)*/iu);
    const last = listed.findIndex((part) => !/^\s*(?:,|;|i|oraz|lub|albo|a\s+także|w\s+zw(?:iązku|\.)\s+z(?:e)?|[–-])\s*$/u.test(part));
    if (last > 0 && (actsIn(listed[last]!.slice(0, 120)).size > 0 || namesOtherAct(listed[last]!.slice(0, 120)))) {
      cursor.set(reference.line, end);
      continue;
    }
    // An act already written after the article ("art. 36a ustawy o …", "art. 5 AI Act", "art. 23 i 24 KC").
    const own = lineText.slice(end).replace(STATUS_MARKERS, "").split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!.slice(0, 120);
    if (actsIn(own).size > 0 || namesOtherAct(own) || euAct(own) || ownAbbreviation(own) || MAP_LABEL_AFTER.test(own) || ACT_TITLE_AFTER.test(own) || /^\s*(?:,|i|oraz|lub|albo|a także|[–-])\s*\d/u.test(own)) {
      cursor.set(reference.line, end);
      continue;
    }
    const heading = lines.slice(0, reference.line - 1).reverse().find((line) => /^\s*(?:#|\*\*[^*]+\*\*:?\s*$)/u.test(line)) ?? "";
    if (INSTRUMENT_AFTER.test(own) || treatyAfter(own) || underAnotherInstrument(`${heading}\n${before}`, act)) {
      cursor.set(reference.line, end);
      continue;
    }
    // A letter that introduced its own abbreviation ("dalej: k.p.c.") keeps it.
    const dotted = DOTTED_CODE[act];
    const label = dotted && new RegExp(`dalej:?\\s*[„"*_]*${escapeRegExp(dotted)}`, "u").test(lines.slice(0, reference.line).join("\n")) ? dotted : actLabel(act);
    lines[reference.line - 1] = `${lineText.slice(0, end)} ${label}${lineText.slice(end)}`;
    cursor.set(reference.line, end + label.length + 1);
    completed.push({ line: reference.line, claim: reference.claim, act: label });
  }
  return completed.length ? { text: lines.join("\n"), completed } : { text, completed };
}

export function detectLegalReferences(text: string): DetectedLegalReference[] {
  const references: DetectedLegalReference[] = [];
  const lines = text.split(/\r?\n/);
  const english = englishArticles(text);

  lines.forEach((lineText, index) => {
    const line = index + 1;
    // The application's own control note names the judgment it checked; it is no claim.
    if (APP_CONTROL_NOTE.test(lineText)) return;
    references.push(...english(lineText).map((claim) => ({ claim, kind: "statute" as const, line, lineText })));
    references.push(
      ...collectMatches(lineText, line, "statute", ARTICLE_PATTERN),
      ...collectMatches(lineText, line, "journal", DZU_PATTERN),
      ...collectMatches(lineText, line, "case", CASE_PATTERN),
      ...interpretationSignaturesInLine(lineText).map((claim) => ({ claim, kind: "interpretation" as const, line, lineText }))
    );
    // A signature without "sygn." ("uchwała SN z 2021 r., III CZP 12/21") is case law as well;
    // it used to pass the hard gate unchecked. Only repertories of a known court count.
    const written = references.filter((reference) => reference.line === line && (reference.kind === "case" || reference.kind === "interpretation"));
    for (const signature of [...signaturesIn(lineText).map((item) => item.signature), ...countryCaseNumbers(lineText)]) {
      if (written.some((reference) => caseFileKey(reference.claim) === caseFileKey(signature) || reference.claim.includes(signature))) continue;
      references.push({ claim: signature, kind: "case", line, lineText });
    }
  });

  return withListedArticles(withListedUnits(resolveActs(references, text)));
}

// "art. 85 § 2 i 3 KP", "art. 6 ust. 1, 3 i 4 ustawy o …": the further units of the enumeration. A number followed by a
// word of its own ("§ 1, 21 dni") is no unit; an act, a mark, punctuation or the end of the text follows a unit.
const LISTED_UNITS =
  /^((?:\s*(?:,|i|oraz|lub|albo)\s*\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d/⁰¹²³⁴⁵⁶⁷⁸⁹]))+)(?=\s*(?:$|[.,](?!\d)|[);:|"”*_(\]]|✅|⚠️|🟨|[–—-]\s|\p{Lu}{2,}|(?:\p{L}{1,5}\.){2,}|(?:tej|tego|ww\.)\s|(?:[Uu]staw|[Kk]odeks|[Kk]onstytucj|[Oo]rdynacj|[Rr]ozporządz|[Pp]raw[aoe]?\s)))/u;

/**
 * Each unit of an enumeration is a provision of its own. Only the first one was read: § 3 of "art. 85 § 2 i 3 KP" stood
 * under the ✅ of § 2 and nobody checked it (live letter 2026-12-29).
 */
function withListedUnits(references: DetectedLegalReference[]): DetectedLegalReference[] {
  const seen = new Set(references.map((reference) => `${reference.line}|${comparableClaim(reference.claim)}`));
  return references.flatMap((reference) => {
    if (reference.kind !== "statute") return [reference];
    const written = reference.span ?? reference.claim;
    const unit = /^(.*(?:§|ust\.|pkt)\s*)(\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?)$/iu.exec(written.replace(ACT_SUFFIX, ""));
    if (!unit) return [reference];
    const claimed = new RegExp(`^(.*(?:§|ust\\.|pkt)\\s*)(?:${escapeRegExp(unit[2]!)}|${escapeRegExp(citedCaret(unit[2]!))})(?![\\d\\p{L}^])(.*)$`, "iu").exec(reference.claim);
    if (!claimed) return [reference];
    const further: DetectedLegalReference[] = [];
    for (let at = reference.lineText.indexOf(written); at >= 0; at = reference.lineText.indexOf(written, at + written.length)) {
      const listed = LISTED_UNITS.exec(reference.lineText.slice(at + written.length))?.[1];
      for (const [number] of listed?.matchAll(/\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?/giu) ?? []) {
        // "art. 638 § 1, 508 KC": no article has a § 508, so the number is an article of its own.
        if (aboveUnits(claimed[1]!, number!)) break;
        const claim = `${claimed[1]}${citedCaret(number!)}${claimed[2]}`;
        const key = `${reference.line}|${comparableClaim(claim)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        further.push({ ...reference, claim, span: written });
      }
    }
    return [reference, ...further];
  });
}

// "art. 47 i 41 KPP", "art. 7 i 8 EKPC": the agreement, the EU act or the statute named right after the list.
function actClosingList(reference: DetectedLegalReference, rest: string): string | null {
  const named = reference.span ? reference.claim.slice(reference.span.length).trim() : "";
  const treaty = treatyAfter(rest);
  if (treaty) return named === treaty.name ? named : null;
  const eu = euActAfter(rest);
  if (eu) return !named || euAct(named)?.celex === eu.celex ? euActCited(eu) : null;
  // "art. 12 i 13 ustawy o prawach konsumenta", and "art. 8 i 9 UFR" where the text says what UFR is.
  if (/^ustawy\s+o\s/u.test(named) && citedAbbreviation(rest)) return named;
  const statute = STATUTE_CLOSING.exec(rest.replace(STATUS_MARKERS, ""))?.[1]?.replace(/[*_]/gu, "").replace(/\s+/gu, " ").trim();
  return statute ? `ustawy ${statute}` : null;
}
const STATUTE_CLOSING = /^\s*ustawy\s+(?:z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}\s*(?:r\.?|roku)?\s+)?(o\s+[^().,;:|\n]{4,200}?)\s*(?=[().,;:|\n]|$|\s(?:i|oraz|lub|a\s+także|w\s+z\p{L}+)\s+(?:art|§|ustaw|Kodeks))/u;

/** "2¹" as a claim writes it: "2^1". */
const citedCaret = (number: string): string => number.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, (digits) => `^${[...digits].map((digit) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(digit)).join("")}`);

const aboveUnits = (unit: string, number: string): boolean => Number.parseInt(number, 10) > (/§\s*$/u.test(unit) ? 30 : 100);

/**
 * "art. 415, 444 § 1, 445 i 448 KC": every article of a list one code closes. Only the first one was read, so the others
 * stood under its ✅ unchecked (found in a live objection to a payment order 2026-12-31).
 */
function withListedArticles(references: DetectedLegalReference[]): DetectedLegalReference[] {
  const seen = new Set(references.map((reference) => `${reference.line}|${comparableClaim(reference.claim)}`));
  return references.flatMap((reference) => {
    if (reference.kind !== "statute") return [reference];
    const code = ACT_SUFFIX.exec(reference.claim)?.[1];
    const written = reference.span ?? reference.claim.replace(ACT_SUFFIX, "").trim();
    if (!/^art/iu.test(written)) return [reference];
    const at = reference.lineText.indexOf(written);
    if (at < 0) return [reference];
    const after = reference.lineText.slice(at + written.length);
    const list = LISTED_ARTICLES.exec(after)?.[0] ?? "";
    if (!list) return [reference];
    const act = code ? (codeClosingList(after) === code.toUpperCase() ? code : null) : actClosingList(reference, after.slice(list.length));
    if (!act) return [reference];
    // A bare number after a unit goes on with the units ("art. 22 § 1, 2 i 3 KP"), unless no unit has it.
    let unit = /(§|ust\.|pkt)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?$/iu.exec(written)?.[1] ?? "";
    const further: DetectedLegalReference[] = [];
    for (const item of list.matchAll(/(,|i|oraz|lub|albo|ani|[–-])\s*(art\.\s*|§\s*|ust\.\s*|pkt\s*)?(\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?)((?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d]))*)/giu)) {
      const [, joint, kind = "", number = "", units = ""] = item;
      if (/^art/iu.test(kind)) break;
      const ownUnits = units.trim();
      if (/^(?:§|ust|pkt)/iu.test(kind) || (unit && !ownUnits && !aboveUnits(`${unit} `, number))) continue;
      unit = /(§|ust\.|pkt)\s*[\da-z]+$/iu.exec(ownUnits)?.[1] ?? "";
      // The two ends of a range ("art. 118–120 KC"); the articles between them are cited as a group.
      if (/[–-]/u.test(joint!) && ownUnits) break;
      const claim = `art. ${citedCaret(number)}${ownUnits ? ` ${citedCaret(ownUnits)}` : ""} ${act}`;
      const key = `${reference.line}|${comparableClaim(claim)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      further.push({ ...reference, claim, span: written });
    }
    return [reference, ...further];
  });
}
const LISTED_ARTICLES = /^(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d]))*(?:\s*(?:,|i|oraz|lub|albo|ani|[–-])\s*(?:art\.\s*|§\s*|ust\.\s*|pkt\s*)?\d+[a-z]?(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?:\^\d+[a-z]?|[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]?)?(?![\p{L}\d]))*)+/u;

/** A provision named only inside a court's words the gate has word for word ("art. 3581 § 3 k.c.", the copy's lost
 * superscript): the court's citation, not the answer's. A mark written into it broke the quotation (live 2026-12-29). */
function insideVerifiedCaseQuote(ledger: VerificationLedger, reference: DetectedLegalReference): boolean {
  if (reference.kind !== "statute") return false;
  const written = reference.span ?? reference.claim;
  let rest = reference.lineText;
  for (const [, hash] of reference.lineText.matchAll(/\[CASE-QUOTE:([0-9a-f]+)\]/gu)) {
    const quote = ledger.all().find((record) => record.status === "VERIFIED" && record.caseScope === "EXACT_QUOTE" && record.evidenceHash === hash)?.claim;
    if (quote) rest = rest.split(quote).join(" ");
  }
  return rest !== reference.lineText && !rest.includes(written);
}

function comparableClaim(value: string): string {
  return compactActAbbreviations(citedSuperscripts(value))
    .normalize("NFKC")
    .toLocaleLowerCase("pl")
    .replace(/[.,;:()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Wykrywanie rozpoznaje "art. 46", a zweryfikowano "art. 46 ust. 2 ustawy o ...": zapis
// bardziej szczegółowej jednostki tego artykułu obejmuje wzmiankę, gdy jego znacznik VER
// stoi w tym samym wierszu. Tylko jeden taki zapis; inaczej brak dopasowania.
function coveringVerifiedRecord(
  ledger: VerificationLedger,
  reference: DetectedLegalReference,
  lineMarkers: string[]
): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const prefix = comparableClaim(reference.claim) + " ";
  const covering = ledger
    .all()
    .filter(
      (record) =>
        record.status === "VERIFIED" &&
        comparableClaim(record.claim).startsWith(prefix)
    )
    .filter((record) => {
      const marker = expectedVerificationMarker(record);
      return Boolean(marker) && lineMarkers.includes(marker!);
    });
  const claims = new Set(covering.map((record) => comparableClaim(record.claim)));
  // "art. 233 KK" and "art. 233 § 1 KK" with one marker on the line: one source.
  const markers = new Set(covering.map((record) => expectedVerificationMarker(record)));
  return claims.size === 1 || markers.size === 1 ? covering.at(-1) : undefined;
}

// "art. 286 § 1 KK" mentioned, "art. 286 KK" verified: the article's fetched text covers the
// units it holds (never the reverse, never a record without its text).
const ARTICLE_UNIT = /^(art\.?\s*\d+[a-zA-Z⁰¹²³⁴⁵⁶⁷⁸⁹^]*)\s+(?:§|ust\.?|pkt|lit\.?|zd\.?)[^]*?\s(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|PZP)$/iu;

/** The key of the EU act named right after the article, also the one closing a list ("art. 15 ani art. 22 RODO"). */
function citedEuAct(reference: DetectedLegalReference): string | null {
  if (reference.kind !== "statute" || ACT_SUFFIX.test(reference.claim)) return null;
  const written = reference.span ?? reference.claim;
  const from = reference.at ?? 0;
  const found = new RegExp(`${escapeRegExp(written)}(?![\\d\\p{L}^])`, "u").exec(reference.lineText.slice(from));
  if (!found) return null;
  const after = reference.lineText.slice(from + found.index + found[0].length).replace(STATUS_MARKERS, "");
  const listed = after.replace(/^(?:\s*(?:,|i|oraz|lub|albo|ani|[–-])\s*(?:art\.\s*)?\d+[a-z]*(?:\s*(?:ust\.|pkt|lit\.)\s*[\da-z]+(?![\p{L}\d]))*)+(?!\/)/u, "");
  const act = euActAfter(after) ?? euActAfter(listed);
  return act ? euActKey(act.celex) : null;
}

/** The reading of this article in that EU act only: the exact unit, else the whole article whose text has the unit. */
function euArticleRecord(ledger: VerificationLedger, reference: DetectedLegalReference, act: string): VerificationRecord | undefined {
  const written = comparableClaim(reference.span ?? reference.claim);
  const article = /^art\.?\s*\d+[a-z]*/iu.exec(written)?.[0];
  if (!article) return undefined;
  const own = ledger.all().filter((record) => record.kind === "statute" && !record.asOf && (euActKey(/CELEX:\S+/u.exec(record.sourceUrl ?? "")?.[0] ?? "") ?? euActKey(euAct(record.claim)?.celex ?? "")) === act);
  const startsWith = (claim: string, unit: string) => claim === unit || (claim.startsWith(`${unit} `) && !/^\s*(?:§|ust|pkt|lit)/iu.test(claim.slice(unit.length)));
  const exact = own.filter((record) => startsWith(comparableClaim(record.claim), written)).at(-1);
  if (exact) return exact;
  const whole = own.filter((record) => comparableClaim(record.claim).startsWith(article) && !/^[\da-z]/iu.test(comparableClaim(record.claim).slice(article.length))).at(-1);
  if (!whole) return undefined;
  return whole.status !== "VERIFIED" || evidenceHasUnits(whole.evidence ?? "", written.slice(article.length)) ? whole : undefined;
}

function articleRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const match = ARTICLE_UNIT.exec(reference.claim.trim());
  if (!match) return undefined;
  // A reading of the article on a past date (check_case_law_currency) or one that kept no text says nothing about its units today.
  const readings = ledger.find(`${match[1]} ${match[2]}`).filter((item) => !item.asOf);
  const latest = readings.at(-1) ?? ledger.latest(`${match[1]} ${match[2]}`);
  // Read under the name of some of its units ("art. 720 § 1 i 2 KC"), with the whole article as its text.
  if (!latest) return wholeArticleRead(ledger, match[1]!, match[2]!, reference.claim.slice(match[1]!.length));
  if (latest.status !== "VERIFIED") return undefined;
  const record = latest.evidence ? latest : readings.filter((item) => item.status === "VERIFIED" && item.evidence).at(-1);
  if (!record?.evidence) return undefined;
  return evidenceHasUnits(record.evidence, reference.claim.slice(match[1]!.length)) ? record : undefined;
}

function wholeArticleRead(ledger: VerificationLedger, article: string, act: string, units: string): VerificationRecord | undefined {
  const [prefix, suffix] = [`${comparableClaim(article)} `, ` ${comparableClaim(act)}`];
  const number = /\d+[a-z]*/iu.exec(article)![0];
  return ledger.all().filter((record) => {
    const claim = comparableClaim(record.claim);
    return record.kind === "statute" && record.status === "VERIFIED" && !record.asOf && claim.startsWith(prefix) && claim.endsWith(suffix) &&
      new RegExp(`^\\s*art\\.\\s*${number}(?![\\d\\p{L}])`, "iu").test(record.evidence ?? "") && evidenceHasUnits(record.evidence!, units);
  }).at(-1);
}

/** Only a unit the fetched text of the article has ("§ 9" of a three-paragraph article is not). */
function evidenceHasUnits(evidence: string, written: string): boolean {
  const units = [...written.matchAll(/(§|ust\.?|pkt|lit\.?)\s*(\d+[a-z]*|[a-z])\b/giu)];
  const present = units.every(([, kind, value]) => {
    const unit = value!.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&");
    const pattern = kind === "§" ? `§\\s*${unit}(?![\\d\\p{L}])` : kind!.startsWith("ust") ? `(?:^|\\s)${unit}\\.\\s` : `(?:^|\\s)${unit}\\)`;
    return new RegExp(pattern, "iu").test(evidence);
  });
  return units.length > 0 && present;
}

/** "art. 6 OchrLok (Dz.U. 2023 poz. 725)": the journal beside the article names the act that was read. */
function journalNamedRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const at = reference.lineText.indexOf(reference.claim);
  const act = at < 0 ? null : /^\s*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]\s*)?(?:[\p{L}]{2,14}\s*)?\(\s*(?:t\.\s?j\.\s*)?Dz\.\s?U\.\s*(?:z\s+)?(\d{4})\s*(?:r\.\s*)?poz\.\s*(\d+)/u.exec(reference.lineText.slice(at + reference.claim.length));
  const claim = /^art\.?\s*\d+[a-z]*(?:\^?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/iu.exec(reference.claim.trim())?.[0];
  if (!act || !claim) return undefined;
  const prefix = `${comparableClaim(claim)} `;
  const units = CLAIM_UNITS.exec(reference.claim.trim())?.[0].slice(claim.length) ?? "";
  return ledger.all().filter((record) => record.kind === "statute" && record.status === "VERIFIED" && !record.asOf && record.evidence
    && (record.sourceUrl ?? "").includes(`/eli/acts/DU/${act[1]}/${act[2]}/`) && `${comparableClaim(record.claim)} `.startsWith(prefix)
    && (!/\d/u.test(units) || evidenceHasUnits(record.evidence, units))).at(-1);
}

/**
 * "art. 675 KC; art. 11 w zakresie potrzebnym": the act of the list before the semicolon was lent to the next article,
 * whose number was read in one other act only. The part after the semicolon names no act of its own.
 */
function afterSemicolonRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  const article = reference.kind === "statute" ? /^art\.?\s*\d+[a-z]*(?:\^?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/iu.exec(reference.claim.trim())?.[0] : undefined;
  const at = article ? reference.lineText.indexOf(`; ${article}`) : -1;
  if (at < 0 || reference.lineText.includes(reference.claim)) return undefined;
  const part = reference.lineText.slice(at + 2).split(/;\s|\.\s+(?=\p{Lu})/u)[0]!;
  return /^\s*(?:§|ust|pkt|lit)/iu.test(part.slice(article!.length)) || namesOtherAct(part) ? undefined : bareUnitRecord(ledger, { ...reference, claim: article! });
}

/**
 * "z pięciu przesłanek z art. 43e ust. 1" in the first sentence, "art. 43e ustawy o prawach konsumenta" verified: a
 * unit written without its act is the article's own, when this number was read in one act only and its text has the
 * unit (live analysis 2026-12-29: ⚠️ in the sentence above the verified article).
 */
function bareUnitRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  const article = reference.kind === "statute" ? /^art\.?\s*\d+[a-z]*(?:\^?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?(?=\s+(?:§|ust\.?|pkt|lit\.?)\s*[\da-z]+|$)/iu.exec(reference.claim.trim())?.[0] : undefined;
  if (!article || reference.claim.trim().replace(CLAIM_UNITS, "") !== "") return undefined;
  const prefix = `${comparableClaim(article)} `;
  const readings = ledger.all().filter((record) => record.kind === "statute" && record.status === "VERIFIED" && !record.asOf && comparableClaim(record.claim).startsWith(prefix));
  if (new Set(readings.map((record) => (record.sourceUrl ?? "").replace(/#.*$/u, ""))).size !== 1 || !readings[0]!.sourceUrl) return undefined;
  const units = reference.claim.trim().slice(article.length);
  // "art. 11" alone, after its paragraphs were read ("art. 11 ust. 1 ustawy o ochronie praw lokatorów").
  return readings.filter((record) => record.evidence && (!units || evidenceHasUnits(record.evidence, units))).at(-1);
}

function verifiedMarkersOf(ledger: VerificationLedger, claim: string): string[] {
  return ledger
    .find(claim)
    .filter((record) => record.status === "VERIFIED")
    .map(expectedVerificationMarker)
    .filter((marker): marker is string => Boolean(marker));
}

// Words of an act's title that tell no act from another (dates, "ustawy").
const ACT_TITLE_NOISE = new Set([
  "ustawy", "ustawa", "ustawą", "ustawie", "dnia", "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca",
  "sierpnia", "września", "października", "listopada", "grudnia"
]);

// An act's acronym leaves out the short function words of its title ("Prawo o postępowaniu
// przed sądami administracyjnymi" = PPSA, "ustawy o kredycie konsumenckim" = u.k.k.).
const ACRONYM_SKIP = new Set(["o", "w", "we", "z", "ze", "na", "i", "oraz", "przed", "do", "od", "dla", "po", "r"]);

function titleInitials(title: string): string {
  return title
    .split(" ")
    .filter((word) => word && !/\d/u.test(word) && !ACRONYM_SKIP.has(word) && (!ACT_TITLE_NOISE.has(word) || word.startsWith("ustaw")))
    .map((word) => word[0])
    .join("");
}

// Acronyms written on the line ("PPSA", "p.p.s.a.", "u.k.k."), lower case without dots; three letters at least.
function lineAcronyms(lineText: string): Set<string> {
  const found = new Set<string>();
  for (const match of lineText.matchAll(/(?<![\p{L}.])(?:\p{L}\.\s?){3,8}|(?<![\p{L}])\p{Lu}{3,8}(?![\p{L}])/gu)) {
    found.add(match[0].replace(/[.\s]/gu, "").toLocaleLowerCase("pl"));
  }
  return found;
}

/** The verified record of an act-less article whose act the line names in words or by its acronym. */
export function namedActRecordForClaim(ledger: VerificationLedger, claim: string, lineText: string): VerificationRecord | undefined {
  return namedActRecord(ledger, { claim, kind: "statute", line: 0, lineText });
}

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
/** The date of the statute named right after an article: "ustawy z 4.11.2022 r.", "ustawy z dnia 4 listopada 2022 r.". */
function statuteDate(words: string): string | null {
  const found = /^\s*ustaw\p{L}*\s+z\s+(?:dnia\s+)?(\d{1,2})(?:[.\s]+(\d{1,2})[.\s]+|\s+(\p{L}+)\s+)(\d{4})(?!\d)/iu.exec(words);
  if (!found) return null;
  const month = found[2] ? Number(found[2]) : MONTHS.indexOf(found[3]!.toLocaleLowerCase("pl")) + 1;
  return month >= 1 && month <= 12 ? `${Number(found[1])}.${month}.${found[4]}` : null;
}
const EU_ACT = /^(dyrektyw|rozporządze)\p{L}*\s[^]*?(\d+\/\d+)/u;

/**
 * "art. 11 ustawy o zwalczaniu nieuczciwej konkurencji": an act named in words. The
 * session's verified record of that very article, whose title words all stand on the
 * line, is that provision (it is not marked unverified again). Only one such record.
 */
function namedActRecord(ledger: VerificationLedger, written: DetectedLegalReference): VerificationRecord | undefined {
  // "art. 7 UTH" read as "art. 7 ustawy o …" (definedAbbreviations): the title counts as on the line. Only that title: another
  // statute the line also names is not the one cited ("… Ustawa o radcach prawnych też je ma: art. 4 tej ustawy").
  const title = / ustawy o .+$/u.exec(written.claim)?.[0];
  const reference = title && written.span ? { ...written, claim: written.claim.slice(0, -title.length), lineText: `${written.claim.slice(0, -title.length)}${title}` } : written;
  if (reference.kind !== "statute" || ACT_SUFFIX.test(reference.claim)) return undefined;
  const acronyms = lineAcronyms(reference.lineText);
  if (!namesOtherAct(reference.lineText) && acronyms.size === 0) return undefined;
  const line = comparableClaim(withStatuteTitles(reference.lineText));
  // An amending act by its date alone ("art. 4 ust. 1 ustawy z 4.11.2022 r."), and a directive by its number or as the only
  // one read under this kind of name: both were read and shown ⚠️ (live analysis 2026-12-30).
  const at = reference.lineText.indexOf(reference.claim);
  const dated = at < 0 ? null : statuteDate(reference.lineText.slice(at + reference.claim.length));
  const euActsRead = new Set(ledger.all().filter((record) => record.status === "VERIFIED").map((record) => /CELEX:([\dA-Z()]+)/u.exec(record.sourceUrl ?? "")?.[1]).filter(Boolean));
  const recordsFor = (prefix: string) => {
    const matching = ledger.all().filter((record) => {
      if (record.status !== "VERIFIED" || record.kind !== "statute") return false;
      const claim = comparableClaim(record.claim);
      if (!claim.startsWith(prefix)) return false;
      const tail = claim.slice(prefix.length);
      // The same unit only: "art. 11 ust. 2 ustawy …" is not the article mentioned as a whole.
      const eu = EU_ACT.exec(tail);
      if (eu) return line.includes(eu[2]!) || (line.includes(eu[1]!) && !/\d+\/\d+/u.test(line) && euActsRead.size === 1);
      if (dated && dated === statuteDate(tail)) return true;
      if (!/^(?:ustaw|kodeks|rozporządz|konstytucj|praw[aoe]?\s)/u.test(tail)) return false;
      const words = tail.split(" ").filter((word) => word.length >= 5 && !/\d/u.test(word) && !ACT_TITLE_NOISE.has(word));
      // "PPSA art. 52 § 3" with art. 52 § 3 Prawa o postępowaniu przed sądami administracyjnymi
      // verified (live B02-P04): the acronym of the verified act's title names it.
      return (words.length > 0 && words.every((word) => line.includes(word))) || acronyms.has(titleInitials(tail));
    });
    // Two names of one act ("ustawy o ochronie praw lokatorów", also with the sentence's next words) read at one address
    // are one provision: taken for two, a verified article was shown ⚠️ (live pleading 2026-12-29).
    const single = (values: Array<string | undefined>) => new Set(values).size === 1 && Boolean(values[0]);
    return single(matching.map((record) => comparableClaim(record.claim))) || single(matching.map((record) => record.sourceUrl)) ? matching.at(-1) : undefined;
  };
  const exact = recordsFor(comparableClaim(reference.claim) + " ");
  if (exact) return exact;
  // "art. 95n pkt 1 Prawa o adwokaturze" and the verified article "art. 95n Prawa o adwokaturze"
  //: the record of the whole article holds the unit when its fetched text has it.
  const match = /^(art\.?\s*\d+[a-zA-Z⁰¹²³⁴⁵⁶⁷⁸⁹^]*)\s+(?=§|ust|pkt|lit)/iu.exec(reference.claim.trim());
  if (!match) return undefined;
  const article = recordsFor(comparableClaim(match[1]!) + " ");
  return article?.evidence && unitsInEvidence(reference.claim.trim().slice(match[0].length), article.evidence) ? article : undefined;
}

// Every unit of a citation ("§ 2", "ust. 3", "pkt 1", "lit. e") stands in the article's fetched text.
function unitsInEvidence(units: string, evidence: string): boolean {
  const found = [...units.matchAll(/(§|ust\.?|pkt|lit\.?)\s*(\d+[a-z]*|[a-z])\b/giu)];
  return found.length > 0 && found.every(([, kind, value]) => {
    const unit = value!.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&");
    const pattern = kind === "§" ? `§\\s*${unit}(?![\\d\\p{L}])` : kind!.startsWith("ust") ? `(?:^|\\s)${unit}\\.\\s` : `(?:^|\\s)${unit}\\)`;
    return new RegExp(pattern, "iu").test(evidence);
  });
}

// A pleading's header line holding only the case number ("Sygn. akt I C 900/26"): the
// number of the proceeding the letter is filed in, wherever else the text repeats it.
const CASE_FILE_HEADER = /^\s*(?:\*\*)?(?:sygn\.?\s*(?:akt)?|sygnatura\s+akt)\s*:?\s*((?:[A-ZĄĆĘŁŃÓŚŹŻ0-9]{1,8}\s+){1,4}\d+\/\d{2,4})\s*(?:\*\*)?\s*$/iu;

export function headerCaseFileNumbers(text: string): string[] {
  return text.split(/\r?\n/u).flatMap((line) => {
    const signature = CASE_FILE_HEADER.exec(line)?.[1];
    return signature ? [caseFileKey(signature)] : [];
  });
}

/** Case numbers of the user's own proceeding: header lines of the case's documents and signatures the user writes. */
export function ownCaseFileNumbers(documents: string[], userText: string): string[] {
  const own = new Set<string>();
  const SIGNATURE = /\bsygn\.?\s*(?:akt\s*)?:?\s*((?:[A-ZĄĆĘŁŃÓŚŹŻa-ząćęłńóśźż0-9]{1,8}\s+){1,4}\d+\/\d{2,4})\b/giu;
  for (const document of documents) {
    // The header of a court letter, pleading or decision names its own case first; a
    // judgment of a top court attached as authority is not the user's proceeding.
    const head = document.slice(0, 1_200);
    if (/Sąd\s+Najwyższy|Naczelny\s+Sąd\s+Administracyjny|Trybunał\s+(?:Konstytucyjny|Sprawiedliwości)/iu.test(head)) continue;
    // A header line ("Sygn. akt I C 900/26", "Sygn. akt I Nc 1234/26 — nakaz"), not a sentence
    // naming another proceeding ("skazany wyrokiem …, sygn. akt II K 345/24, za czyn …").
    // The signature opens the line (after line numbers or a separator); the rest of the line may be
    // the record's heading spread by a PDF text layer ("Sygn. akt: V P 3/26      PROTOKÓŁ", user
    // report 2026-11-17: the user's own case was marked "z materiałów sprawy" and blocked the gate).
    for (const line of head.split(/\r?\n/u)) {
      for (const match of line.matchAll(SIGNATURE)) {
        if (line.slice(0, match.index!).replace(/[\s\d|.:,;-]+/gu, "").length <= 3) own.add(caseFileKey(match[1]!));
      }
    }
  }
  // The user's own case ("w mojej sprawie sygn. akt …"), never a judgment the user asks about.
  for (const match of userText.matchAll(SIGNATURE)) {
    const before = userText.slice(Math.max(0, match.index! - 60), match.index!);
    if (/(?<![\p{L}])spraw\p{L}*/iu.test(before) && !/wyrok|uchwał|orzecz|postanowieni|(?<![\p{L}])(?:SN|NSA|WSA|TK|SA)(?![\p{L}])|Sąd\p{L}*\s+Najwyższ/iu.test(before)) {
      own.add(caseFileKey(match[1]!));
    }
  }
  return [...own];
}

/** Case signatures the case's documents (whole text) or the user's messages name. */
export function mentionedCaseNumbers(texts: string[]): string[] {
  // Written with "sygn." or bare ("w sprawie II K 345/24"), when its repertory names a court.
  return [
    ...new Set(
      texts.flatMap((text) => [
        ...detectLegalReferences(text).filter((reference) => reference.kind === "case").map((reference) => caseFileKey(reference.claim)),
        ...signaturesIn(text).map((item) => caseFileKey(item.signature))
      ])
    )
  ].filter(Boolean);
}

/**
 * Rulings a letter relies on that nothing confirms: no verified record, no text read in this turn, not in
 * the case's files or the user's messages, not the proceeding's own number. A signature the model remembers.
 */
export function unconfirmedRulings(letter: string, ledger: VerificationLedger, knownTexts: string[]): string[] {
  const known = new Set([...mentionedCaseNumbers(knownTexts), ...ledger.caseReferences(), ...ledger.caseFileNumbers(), ...ledger.retrievedCases(), ...headerCaseFileNumbers(letter)]);
  const rulings = detectLegalReferences(letter).filter(
    (reference) => reference.kind === "case" && !known.has(caseFileKey(reference.claim)) && caseSignatureRecord(ledger, reference)?.status !== "VERIFIED" && !givenAsExample(reference)
  );
  return [...new Set(rulings.map((reference) => reference.claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, "")))];
}

export function unconfirmedRulingsPrompt(signatures: readonly string[]): string {
  return [
    "KONTROLA ORZECZEŃ (aplikacja): żadna baza ani dokument sprawy nie potwierdza orzeczeń powołanych w piśmie:",
    ...signatures.map((signature) => `- ${signature}`),
    "Usuń każde zdanie albo część zdania, która się na nie powołuje, i oprzyj argument na przepisie już powołanym w piśmie. Nie zastępuj orzeczenia innym i nie dopisuj sygnatur z pamięci."
  ].join("\n");
}

// Rekord orzeczenia nosi brzmienie podane przez model ("uchwała SN, sygn. I KZP 3/24"),
// a odpowiedź pisze "sygn. I KZP 3/24": rozstrzyga sygnatura znormalizowana przy weryfikacji.
const caseSignatureKey = signatureKey;

export function caseSignatureRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "case") return undefined;
  const key = caseSignatureKey(reference.claim);
  const records = ledger.all().filter((record) => record.kind === "case" && (record.caseScope ?? "FULL_TEXT") === "FULL_TEXT" && record.caseSignature && caseSignatureKey(record.caseSignature) === key);
  return records.filter((record) => record.status === "VERIFIED").at(-1) ?? records.at(-1);
}

// ⚠️ przypięty do wartości liczbowej albo do innej sygnatury interpretacji nie oznacza
// powołania, które sprawdzamy (każde ma mieć własny znacznik).
function withoutAttachedMarkers(reference: DetectedLegalReference): string {
  const line = reference.lineText;
  const signatures = interpretationSignaturesInLine(line).filter((signature) => signature !== reference.claim && line.includes(signature));
  const spans = [
    ...amountMarkerSpans(line),
    ...markerSpansAfter(line, signatures.map((signature) => line.indexOf(signature) + signature.length)),
    // "art. 5 KC ⚠️ [NIEWERYFIKOWANE] i wyrok …, sygn. akt II CSK 101/25": the provision's own ⚠️ says
    // nothing about the judgment, which otherwise passed as disclosed (an unknown one in a draft file).
    ...(reference.kind === "case"
      ? markerSpansAfter(line, collectMatches(line, reference.line, "statute", ARTICLE_PATTERN).map((statute) => {
          const written = statute.span ?? statute.claim;
          const at = line.indexOf(written);
          return at < 0 ? -1 : at + written.length;
        }).filter((at) => at > 0))
      : [])
  ];
  if (reference.kind === "interpretation" && line.includes(reference.claim)) {
    // Sygnatura sprawdzana: liczy się wyłącznie ⚠️ tuż za nią.
    return markerSpansAfter(line, [line.indexOf(reference.claim) + reference.claim.length]).length ? "⚠️ [NIEWERYFIKOWANE]" : "";
  }
  return spans
    .sort((a, b) => b.start - a.start)
    .reduce((text, span) => text.slice(0, span.start) + text.slice(span.end), line);
}

/**
 * "removed": the text is a document whose verification markers were stripped
 * before rendering (STRIP-VER-GATE). Each reference is then judged by the
 * ledger alone: VERIFIED passes, anything else needs the user's decision.
 * The markers themselves were checked on the marked text before stripping.
 */
export type FinalizationMarkers = "in-text" | "removed";

/** A Dz.U. address that is the ELI text a VERIFIED record of this session was read from. */
function journalSourceRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "journal") return undefined;
  const match = /(\d{4})\D{1,12}?poz\.?\s*(\d+)/u.exec(reference.claim);
  if (!match) return undefined;
  const eli = `DU/${match[1]}/${match[2]}`;
  return ledger
    .all()
    .find(
      (record) =>
        record.status === "VERIFIED" &&
        (record.currentEli === eli || (record.sourceUrl ?? "").includes(`/eli/acts/${eli}/`) || Boolean(record.amendedBy?.includes(eli)))
    );
}

// "art. 46" mentioned, "art. 46 ust. 2 ustawy o ..." verified: one such record covers it.
function soleCoveringVerifiedRecord(
  ledger: VerificationLedger,
  reference: DetectedLegalReference
): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const prefix = comparableClaim(reference.claim) + " ";
  const covering = ledger
    .all()
    .filter((record) => record.status === "VERIFIED" && comparableClaim(record.claim).startsWith(prefix));
  // Two names of one act read at one address are one provision (see namedActRecord).
  const provisions = new Set(covering.map((record) => comparableClaim(record.claim)));
  const addresses = new Set(covering.map((record) => record.sourceUrl ?? ""));
  const sameUnit = [...provisions].every((claim) => !/^(?:§|(?:ust|pkt|lit|zd)\s)/u.test(claim.slice(prefix.length)));
  return provisions.size === 1 || (sameUnit && addresses.size === 1 && !addresses.has("")) ? covering.at(-1) : undefined;
}

// "art. 88a Prawa o adwokaturze" with only "art. 88a ust. 4 Prawa o adwokaturze" verified: the act
// written right after the article is the covering record's own act, not another one (a live case
// marked the article ⚠️ in the notes under a pleading that had it ✅).
function coveringActNamedAfter(ledger: VerificationLedger, reference: DetectedLegalReference): boolean {
  const record = soleCoveringVerifiedRecord(ledger, reference);
  if (!record) return false;
  const at = reference.lineText.indexOf(reference.claim);
  if (at < 0) return false;
  const after = reference.lineText
    .slice(at + reference.claim.length)
    .replace(/^\s*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]\s*)?/u, "")
    .toLocaleLowerCase("pl");
  const act = comparableClaim(record.claim).replace(/^art\.?\s*\d+[a-z]*(?:\^\d+)?(?:\s*(?:§|ust\.?|pkt|lit\.?)\s*\S+)*\s*/u, "");
  if (act.length < 4) return false;
  // As many words as the act's name has: "OchrLok dotyczy dawnych kaucji" names "OchrLok".
  const length = Math.min(3, act.split(/\s+/u).filter(Boolean).length);
  const stem = (words: string) => words.split(/\s+/u).filter(Boolean).slice(0, length).map((word) => word.slice(0, 4)).join(" ");
  return stem(after) === stem(act);
}

/** The line without the application's own marks: one put after a provision inside a quotation is no change of the quotation. */
function withoutMarks(lineText: string): string {
  return lineText.replace(/ ?(?:✅\s*\[VER:|⚠️\s*\[(?:NIEWERYFIKOWANE|PRZEPIS ODCZYTANY)|\[ŹRÓDŁO BRZMIENIA:)[^\]\n]*\]/gu, "");
}

/**
 * "art. 3581 § 3 k.c." in a quoted ruling is art. 358¹: the court's page lost the raised digit. Read only where the
 * article with that index was verified in this act, and only inside a quotation.
 */
function flattenedIndexRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const article = /\d+/u.exec(reference.claim)?.[0];
  const at = article ? reference.lineText.search(new RegExp(`art\\.?\\s*${article}(?!\\d)`, "iu")) : -1;
  // Also "art. 358-1 § 3 k.c.", as the older pages write it: the claim read there is "art. 358".
  const dashed = article && at >= 0 ? new RegExp(`^art\\.?\\s*${article}-([1-9])((?:\\s*(?:§|ust\\.|pkt)\\s*\\d+)*)`, "iu").exec(reference.lineText.slice(at)) : null;
  const flat = dashed ? null : /^(art\.?\s*\d{1,3})([1-9])(?=\s|$)/iu.exec(reference.claim);
  if ((!flat && !dashed) || at < 0 || reference.lineText.lastIndexOf("„", at) <= Math.max(reference.lineText.lastIndexOf("”", at), -1)) return undefined;
  const wanted = dashed ? `art. ${article}^${dashed[1]}` : comparableClaim(reference.claim).replace(/^(art\.?\s*\d{1,3})([1-9])(?=\s|$)/iu, "$1^$2");
  const act = /\s\p{L}+$/u.exec(comparableClaim(wanted))?.[0] ?? "";
  const units = act ? comparableClaim(wanted).slice(0, -act.length) : comparableClaim(wanted);
  const record = ledger.all().filter((candidate) => candidate.kind === "statute" && candidate.status === "VERIFIED" && `${comparableClaim(candidate.claim)} `.startsWith(`${units} `) && comparableClaim(candidate.claim).endsWith(act)).at(-1);
  return record?.status === "VERIFIED" ? record : undefined;
}

/** The first words of an act's title, without "ustawa z dnia …": "o ochronie praw lokatorów". */
function titleStem(text: string): string {
  const words = text.toLocaleLowerCase("pl").replace(/^.*jednolitego\s+tekstu\s+/u, "").replace(/^\s*(?:ustaw\p{L}*|kodeks\p{L}*|rozporządzeni\p{L}*)?\s*(?:z\s+dnia\s+\d[^,]*?\d{4}\s*r?\.?\s*)?/u, "").match(/^\s*\p{L}+(?:\s+\p{L}+){0,3}/u)?.[0].trim().split(/\s+/u) ?? [];
  return words.length < 2 ? "" : words.map((word) => word.slice(0, 5)).join(" ");
}

/**
 * "art. 36 OchrLok" with "art. 36 ust. 1 OchrLok" verified, or read under the act's title: an act map's label names the
 * act at whose address any provision was read under that label. Taken for an unknown act, a provision verified two
 * paragraphs earlier got ⚠️ and the whole answer a warning (live tenancy case 2026-12-30).
 */
function mapLabelRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "statute" || reference.claim.trim().replace(CLAIM_UNITS, "") !== "") return undefined;
  const at = reference.lineText.indexOf(reference.claim);
  if (at < 0) return undefined;
  const after = reference.lineText.slice(at + reference.claim.length).replace(/^(?:\s*(?:✅|⚠️|🟨)\s*\[[^\]\n]*\])+/u, "").replace(SUBUNITS_AFTER, "");
  const label = MAP_LABEL_AFTER.exec(after)?.[0].trim().toLocaleLowerCase("pl");
  // "art. 36 ust. 2 ustawy o ochronie praw lokatorów": the act by its title.
  const title = !label && /^\s*ustaw\p{L}*\s/iu.test(after) ? titleStem(after) : "";
  if (!label && !title) return undefined;
  const address = (record: VerificationRecord) => (record.sourceUrl ?? "").replace(/#.*$/u, "");
  const read = ledger.all().filter((record) => record.kind === "statute" && record.status === "VERIFIED" && !record.asOf && record.sourceUrl);
  const addresses = new Set(read.filter((record) => (label ? comparableClaim(record.claim).endsWith(` ${label}`) : [record.actDescriptor?.title ?? "", record.claim.replace(/^.*?(?=ustaw)/iu, "")].some((name) => titleStem(name) === title))).map(address));
  if (addresses.size !== 1) return undefined;
  const article = /^art\.?\s*\d+[a-z]*(?:\^?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/iu.exec(reference.claim.trim())?.[0];
  if (!article) return undefined;
  const units = reference.claim.trim().slice(article.length);
  // By the title only where the article's own text was read: a narrower unit on record alone does not verify the article.
  const heading = new RegExp(`art\\.\\s*${comparableClaim(article).replace(/^art\.?\s*/u, "").replace("^", "\\^?")}(?![\\da-z])`, "iu");
  const same = read.filter((record) => addresses.has(address(record)) && comparableClaim(record.claim).startsWith(`${comparableClaim(article)} `) && (label || heading.test(record.evidence ?? "")));
  return same.filter((record) => comparableClaim(record.claim).startsWith(`${comparableClaim(reference.claim)} `)).at(-1) ??
    same.filter((record) => record.evidence && units && evidenceHasUnits(record.evidence, units)).at(-1);
}

/**
 * "art. 53 § 1 PPSA" with "art. 53 PPSA" read, "art. 9 ust. 2 lit. a RODO" with "art. 9 rozporządzenia 2016/679" read: the
 * same act by its abbreviation, title or number, and the unit stands in the text read. Only the codes of a fixed list had
 * this, so a read provision was reported as unconfirmed (benchmark cases P04, PL-02 and PL-03, 2026-12-31).
 */
function abbreviatedActRecord(ledger: VerificationLedger, reference: DetectedLegalReference): VerificationRecord | undefined {
  if (reference.kind !== "statute") return undefined;
  const tail = reference.claim.trim().replace(CLAIM_UNITS, "");
  const written = reference.span ?? reference.claim;
  const at = reference.lineText.indexOf(written);
  const abbreviation = at < 0 ? null : citedAbbreviation(reference.lineText.slice(at + written.length));
  const article = /^art\.?\s*\d+[a-z]*(?:\^?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/iu.exec(reference.claim.trim())?.[0];
  // The abbreviation the text does not explain is a part of the claim ("art. 7 UTH"); any other act there is found by its name.
  if (!abbreviation || !article || (tail && abbreviationKey(tail) !== abbreviation)) return undefined;
  const claimed = reference.claim.trim().slice(0, reference.claim.trim().length - tail.length).trim();
  const euCelex = euAct(abbreviation)?.celex;
  const units = comparableClaim(claimed.slice(article.length));
  const number = escapeRegExp(comparableClaim(article).replace(/^art\s*/u, ""));
  const found = ledger.all().filter((record) => {
    if (record.kind !== "statute" || record.status !== "VERIFIED" || record.asOf || ledger.latest(record.claim)?.status !== "VERIFIED") return false;
    // "art. 7 ustawy o …": the units end before "ustawy", which their pattern takes for "ust." with a letter.
    const unitsBefore = record.claim.trim().replace(/\s+ustaw\p{L}*\s.*$/iu, "");
    const act = unitsBefore === record.claim.trim() ? record.claim.trim().replace(CLAIM_UNITS, "") : record.claim.trim().slice(unitsBefore.length).trim();
    const readUnits = comparableClaim(record.claim.trim().slice(0, record.claim.trim().length - act.length));
    if (!act || !`${readUnits} `.startsWith(`${comparableClaim(article)} `)) return false;
    if (abbreviationKey(act) !== abbreviation && titleInitials(comparableClaim(act)) !== abbreviation && !(tail && lettersBeginWords(abbreviation, act.toLocaleLowerCase("pl"))) && !(euCelex && euAct(act)?.celex === euCelex)) return false;
    const read = readUnits.slice(comparableClaim(article).length).trim();
    if (read === units) return true;
    const whole = !read || new RegExp(`^\\s*art\\.\\s*${number}(?![\\d\\p{L}^])`, "iu").test(record.evidence ?? "");
    return Boolean(units && record.evidence) && (whole || units.startsWith(`${read} `)) && evidenceHasUnits(record.evidence!, claimed.slice(article.length));
  });
  // Letters that fit two acts say nothing about which one is meant.
  if (tail && new Set(found.map((record) => (record.sourceUrl ?? "").replace(/#.*$/u, ""))).size > 1) return undefined;
  return found.at(-1);
}

/** The letters begin the title's words in their order: "UTH" is the act on "… w transakcjach handlowych". */
function lettersBeginWords(abbreviation: string, title: string): boolean {
  const letters = [...abbreviation];
  for (const word of title.split(" ")) if (letters.length && word.startsWith(letters[0]!)) letters.shift();
  return letters.length === 0;
}

// "korekta art. 331 → 33¹ KC": the article before the arrow is the one corrected away, not a claim
// (live CLI test 2026-12-20: the CP-1a box's correction note blocked the step on "art. 331 KC").
function correctedFrom(reference: DetectedLegalReference): boolean {
  if (reference.kind !== "statute") return false;
  const article = /^art\.?\s*(\d+[a-z]*)/iu.exec(reference.claim.trim())?.[1];
  if (!article) return false;
  return new RegExp(`art\\.?\\s*${article}(?![\\d\\p{L}⁰¹²³⁴⁵⁶⁷⁸⁹^])\\s*(?:→|->|⇒)`, "iu").test(reference.lineText);
}

/** The heading cell over the given place of a markdown table's row, or null outside a table's body. */
function columnHeading(lines: readonly string[], index: number, at: number): { line: number; cell: string } | null {
  if (!/^\s*\|/u.test(lines[index]!)) return null;
  let rule = index - 1;
  while (rule > 0 && /^\s*\|/u.test(lines[rule]!) && !/^[\s|:-]+$/u.test(lines[rule]!)) rule -= 1;
  if (rule < 1 || !/^\s*\|[\s|:-]*-[\s|:-]*$/u.test(lines[rule]!)) return null;
  const column = lines[index]!.slice(0, at).split("|").length - 1;
  const cell = lines[rule - 1]!.split("|")[column];
  return cell === undefined ? null : { line: rule, cell };
}

/**
 * "art. 9 UFR" with only art. 9 RODO read: the number is the same, the act is not. An abbreviation the text does not
 * explain takes no record of an act it does not abbreviate (benchmark case PL-03, 2026-12-31: four such ✅).
 */
function otherActAbbreviated(reference: DetectedLegalReference, record: VerificationRecord): boolean {
  if (reference.kind !== "statute" || ACT_SUFFIX.test(reference.claim)) return false;
  const written = reference.span ?? reference.claim;
  // The act's title came from the text's own explanation of the abbreviation.
  if (reference.span && reference.claim.length > reference.span.length) return false;
  const at = reference.lineText.indexOf(written);
  const abbreviation = at < 0 ? null : citedAbbreviation(reference.lineText.slice(at + written.length));
  if (!abbreviation) return false;
  // "art. 9 RODO" and "art. 9 rozporządzenia 2016/679": one act by its number.
  const euCelex = euAct(abbreviation)?.celex;
  if (euCelex && euAct(record.claim)?.celex === euCelex) return false;
  const act = comparableClaim(record.claim).split(" ").filter((word) => !/^(?:art|ust|pkt|lit|zd)$|\d|§/u.test(word)).join(" ");
  if (abbreviationKey(act).includes(abbreviation)) return false;
  return !lettersBeginWords(abbreviation, `${act} ${record.actDescriptor?.title?.toLocaleLowerCase("pl") ?? ""}`);
}

export class FinalizationGate {
  evaluate(text: string, ledger: VerificationLedger, options: { markers?: FinalizationMarkers | undefined } = {}): FinalizationReport {
    // The proceeding's own case number (pleading header, the case's documents) is not case law.
    const caseFiles = new Set([...ledger.caseFileNumbers(), ...headerCaseFileNumbers(text)]);
    const detected = detectLegalReferences(text).filter((reference) => !(reference.kind === "case" && caseFiles.has(caseFileKey(reference.claim))));
    // A checkpoint box (a code block drawn with "│") loses its markers (tidyMarkerLayout): a claim
    // the answer's text names too is judged there, a claim only in the box stays judged in it.
    const boxed = checkpointBoxLines(text);
    const outside = new Set(detected.filter((reference) => !boxed.has(reference.line)).map((reference) => comparableClaim(reference.claim)));
    const references = detected.filter((reference) => !(boxed.has(reference.line) && outside.has(comparableClaim(reference.claim))) && !correctedFrom(reference) && !insideVerifiedCaseQuote(ledger, reference));
    const findings: FinalizationFinding[] = [];
    const caseQuoteFindings: CaseQuoteFinding[] = [];
    const caseSupportFindings: CaseSupportFinding[] = [];

    for (const reference of references) {
      if (options.markers === "removed") {
        const matched = ledger.latest(reference.claim) ?? nationalRecord(ledger, reference) ?? soleCoveringVerifiedRecord(ledger, reference) ?? caseSignatureRecord(ledger, reference) ?? abbreviatedActRecord(ledger, reference) ?? articleRecord(ledger, reference) ??
          // The journal address of a text a provision was read from, as in the marked text below: without it a letter
          // with every provision verified lost its file with the case's data (live pleading 2026-12-22).
          journalSourceRecord(ledger, reference);
        const record = matched && otherActAbbreviated(reference, matched) && nationalRecord(ledger, reference) !== matched ? undefined : matched;
        findings.push(
          record?.status === "VERIFIED"
            ? { reference, status: "VERIFIED", record }
            : { reference, status: "UNVERIFIED_MARKED", ...(record ? { record } : {}) }
        );
        continue;
      }
      const lineMarkers:
        string[] =
          reference.lineText.match(
            VERIFIED_MARKER_TOKEN
          ) ?? [];
      const allowedLineMarkers =
        new Set<string>(
          references
            .filter(
              (candidate) =>
                candidate.line ===
                  reference.line
            )
            .map(
              (candidate) =>
                ledger.latest(
                  candidate.claim
                ) ??
                coveringVerifiedRecord(
                  ledger,
                  candidate,
                  lineMarkers
                ) ??
                nationalRecord(ledger, candidate) ??
                caseSignatureRecord(ledger, candidate) ??
                namedActRecord(ledger, candidate) ??
                abbreviatedActRecord(ledger, candidate) ??
                articleRecord(ledger, candidate)
            )
            .filter(
              (
                candidate
              ): candidate is VerificationRecord =>
                candidate?.status ===
                  "VERIFIED"
            )
            .map(
              expectedVerificationMarker
            )
            .filter(
              (
                marker
              ): marker is string =>
                Boolean(marker)
            )
        );
      // A provision verified in several versions (the history of its changes: the current text
      // and the text on a past date): the marker of each of its VERIFIED records is its own.
      for (const candidate of references) {
        if (candidate.line !== reference.line) continue;
        const euCandidate = citedEuAct(candidate);
        const euRecord = euCandidate ? euArticleRecord(ledger, candidate, euCandidate) : undefined;
        const euMarker = euRecord?.status === "VERIFIED" ? expectedVerificationMarker(euRecord) : null;
        if (euMarker) allowedLineMarkers.add(euMarker);
        for (const marker of verifiedMarkersOf(ledger, candidate.claim)) allowedLineMarkers.add(marker);
        // "art. 4 pkt 1" resting on the article read under its act's name: that article's marker is the line's own.
        const unit = namesOtherAct(candidate.lineText) ? undefined : bareUnitRecord(ledger, candidate);
        const unitMarker = unit && expectedVerificationMarker(unit);
        if (unitMarker) allowedLineMarkers.add(unitMarker);
      }
      // Wyliczenie "art. 233 i 234 KK": znacznik drugiego przepisu też należy do wiersza.
      for (const claim of statuteClaimsInLine(reference.lineText)) {
        const enumerated = ledger.latest(claim);
        const marker =
          enumerated?.status === "VERIFIED"
            ? expectedVerificationMarker(enumerated)
            : null;
        if (marker) allowedLineMarkers.add(marker);
      }
      const unexpectedLineMarker =
        lineMarkers.some(
          (marker) =>
            !allowedLineMarkers.has(
              marker
            )
        );

      const euCited = citedEuAct(reference);
      const matched = euCited ? euArticleRecord(ledger, reference, euCited) :
        ledger.latest(reference.claim) ??
        nationalRecord(ledger, reference) ??
        coveringVerifiedRecord(ledger, reference, lineMarkers) ??
        caseSignatureRecord(ledger, reference) ??
        namedActRecord(ledger, reference) ??
        mapLabelRecord(ledger, reference) ??
        abbreviatedActRecord(ledger, reference) ??
        flattenedIndexRecord(ledger, reference) ??
        articleRecord(ledger, reference) ??
        // "art. 118" bez nazwy aktu, gdy w sesji zweryfikowano ten artykuł tylko jednego aktu ("art. 118 KC").
        journalNamedRecord(ledger, reference) ??
        afterSemicolonRecord(ledger, reference) ??
        (namesOtherAct(reference.lineText) && !coveringActNamedAfter(ledger, reference) ? undefined : soleCoveringVerifiedRecord(ledger, reference) ?? bareUnitRecord(ledger, reference));
      const record = matched && !euCited && otherActAbbreviated(reference, matched) && nationalRecord(ledger, reference) !== matched ? undefined : matched;
      // HARD GATE: no access to a source -> [NIEWERYFIKOWANE], never an
      // unmarked claim. A marked claim without any record is shown marked.
      const ownUnverified = UNVERIFIED_MARKER.test(withoutAttachedMarkers(reference));
      // "t.j. Dz.U. 2019 poz. 1950" przy przepisie odczytanym z tego właśnie tekstu w ELI:
      // adres publikacji jest potwierdzony tym samym odczytem.
      const sourceText = !record ? journalSourceRecord(ledger, reference) : undefined;
      if (sourceText) {
        findings.push({ reference, status: "VERIFIED", record: sourceText });
        continue;
      }
      if (!record && ownUnverified) {
        findings.push({
          reference,
          status: "UNVERIFIED_MARKED"
        });
        continue;
      }
      if (!record) {
        findings.push({
          reference,
          status: "MISSING_LEDGER_RECORD"
        });
        continue;
      }

      if (record.status === "VERIFIED") {
        // The version the line's marker names, when it is another VERIFIED record of this claim.
        const named = ledger.find(reference.claim).find((candidate) => {
          const marker = candidate.status === "VERIFIED" ? expectedVerificationMarker(candidate) : null;
          return Boolean(marker) && lineMarkers.includes(marker!);
        });
        if (named && named !== record && !unexpectedLineMarker) {
          findings.push({ reference, status: "VERIFIED", record: named });
          continue;
        }
        const expectedMarker =
          expectedVerificationMarker(
            record
          );

        // "art. 483 KC (Dz.U. 2026 poz. 795) ✅ [VER: …/795/text.pdf#page=50]": the page of the act marks its
        // address too (test 2026-12-22: the second mark stood in the table's status cell).
        const actLink = expectedMarker && /^✅ \[VER: ([^,#\]]+),/u.exec(expectedMarker)?.[1];
        if (actLink && !unexpectedLineMarker && lineMarkers.some((marker) => marker.includes(`[VER: ${actLink}#`))) {
          findings.push({ reference, status: "VERIFIED", record });
          continue;
        }

        // Two provisions of one page read on different days ("art. 248 § 1 KPC … art. 243² KPC ✅ [VER: …#page=55,
        // 2026-11-19]"): the marker of the other one, itself verified, gives this one's exact address
        // (live replica 2026-12-22: the letter's answer was blocked over it).
        const pageLink = expectedMarker && /^✅ \[VER: ([^,\]]+#page=\d+),/u.exec(expectedMarker)?.[1];
        if (pageLink && !unexpectedLineMarker && lineMarkers.some((marker) => marker.includes(`[VER: ${pageLink},`))) {
          findings.push({ reference, status: "VERIFIED", record });
          continue;
        }

        // The application's own downgrade of this provision's marker (statute-content-check: the wording was read,
        // the thesis not confirmed): shown as unconfirmed, no mismatch (live replica 2026-12-22: the accepted
        // DRAFT had no file over it).
        const readAddress = expectedMarker && /^✅ \[VER: ([^,\]]+),/u.exec(expectedMarker)?.[1];
        if (readAddress && !unexpectedLineMarker && reference.lineText.includes(`[ŹRÓDŁO BRZMIENIA: ${readAddress},`)) {
          findings.push({ reference, status: "UNVERIFIED_MARKED", record });
          continue;
        }

        // Zweryfikowany przepis pokazany ostrożniej, z własnym ⚠️ (np. po ujednoliceniu
        // sprzecznych statusów): zaniżenie statusu nie wprowadza w błąd, więc nie blokuje.
        if (ownUnverified && (!VERIFIED_MARKER.test(reference.lineText) || !expectedMarker || !lineMarkers.includes(expectedMarker))) {
          findings.push({ reference, status: "UNVERIFIED_MARKED", record });
          continue;
        }

        if (!VERIFIED_MARKER.test(reference.lineText)) {
          findings.push({
            reference,
            status: "MISSING_VERIFICATION_MARKER",
            record
          });
        } else if (
          !expectedMarker ||
          !lineMarkers.includes(
            expectedMarker
          ) ||
          unexpectedLineMarker
        ) {
          findings.push({
            reference,
            status:
              "VERIFICATION_MARKER_MISMATCH",
            record
          });
        } else {
          findings.push({
            reference,
            status: "VERIFIED",
            record
          });
        }
        continue;
      }

      if (ownUnverified) {
        findings.push({
          reference,
          status: "UNVERIFIED_MARKED",
          record
        });
      } else {
        findings.push({
          reference,
          status: "UNVERIFIED_NOT_MARKED",
          record
        });
      }
    }

    const lines = text.split(/\r?\n/u);

    // Stawka, termin, kara: potwierdzona brzmieniem przepisu VERIFIED z tego wiersza; wiersz
    // bez przepisu (cytat paragrafu, punkt "§ 3: … do lat 2") omawia ostatni przepis nad nim.
    // "art. 13 ust. 2 ustawy o kosztach sądowych …" recorded with the act's name: the record the provision itself
    // was matched to above (CLI test 2026-12-22: "5%, nie więcej niż 100 000 zł" marked next to its own ✅).
    const matched = new Map(findings.flatMap(({ reference, record }) => (reference.kind === "statute" && record ? [[reference.claim, record] as const] : [])));
    const statuteRecord = (claim: string): VerificationRecord | undefined => {
      const record = ledger.latest(claim) ?? articleRecord(ledger, { claim, kind: "statute", line: 0, lineText: "" }) ?? matched.get(claim);
      return record?.status === "VERIFIED" && record.evidence ? record : undefined;
    };
    // The lines of an agreement the answer proposes: the same as a quoted wording.
    const readWordings = ledger.all().flatMap((record) => (record.kind === "statute" && record.status === "VERIFIED" && record.evidence ? [record.evidence] : []));
    // The rate of interest stands in the minister's notice ("M.P. 2026 poz. 642"), never in the provision that grants the
    // interest: a rate read in the notice was "not marked" beside art. 7, and the file was blocked (demand of 2026-12-26).
    const limitationTerms = ledger.all().filter((record) => record.kind === "statute" && record.status === "VERIFIED" && !record.asOf && /termin\s+przedawnienia\s+wynosi/iu.test(record.evidence ?? ""));
    const interestNotices = ledger.all().filter((record) => record.status === "VERIFIED" && /^M\.\s?P\./u.test(record.claim) && /wysokości\s+odsetek/iu.test(record.evidence ?? ""));
    const elapsed = elapsedMonths(text);
    const caseDays = daysBetweenDates(text);
    const elapsedToday = elapsedMonths(`${text}\n${new Date().toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", year: "numeric" })}`);
    // A sum one paragraph calculates ("4 000,00 zł × 15,75% × 27/365 = 46,60 zł") is the same sum in the demand and in
    // the value of the dispute, alone and in the total (small claim 2026-12-26: marked there as unconfirmed).
    const caseAmounts = ledger.factAmountKeys();
    const calculated = lines.map((lineText) => (/%|\bdni\b|opłat|miesi|(?:stycz|lut|mar[zc]|kwie|maj|czerw|lip|sierp|wrze|październ|listopad|grud)/iu.test(lineText)
      ? [...monthsProductKeys(lineText, caseAmounts), ...interestKeysOnLine(lineText, caseAmounts), ...quarterFeeKeysOnLine(lineText, readWordings)] : []));
    const carried = new Set(lines.flatMap((lineText, index) => {
      const own = new Set(calculated[index]!);
      // Also in a plain sentence ("bezzasadne co do 597,00 zł"), which amountMatches leaves out: the summary's
      // "597,00 zł + 1 194,00 zł" was refused and the objection's file not saved (live run 2026-12-27).
      return own.size === 0 ? [] : [...amountMatches(lineText), ...statedAmounts(lineText)].map((amount) => amount.key).filter((key) => key.endsWith("Z") && own.has(key));
    }));
    // "6 × 199,00 zł = 1 194,00 zł" in the letter's table: the same sum in its sentences and in the total.
    for (const key of writtenProductKeys(text, caseAmounts)) carried.add(key);
    // "Opłata stanowi czwartą część kwoty 750 zł, zaokrągloną w górę" in the reasons, "Opłata sądowa: 188 zł" in the
    // header and the list of annexes, "dopłata 562 zł" in the notes: the line with the full fee counts for them all.
    const quarters = new Set(lines.flatMap((lineText) => quarterFeeKeysOnLine(lineText, readWordings)));
    if (quarters.size) {
      const fulls = lines.flatMap((lineText) => (/opłat/iu.test(lineText) ? statedAmounts(lineText).map((amount) => amount.key) : []));
      const rests = new Set(fulls.flatMap((full) => quarterFeeKeysOnLine(`opłata ${full.slice(0, -1)} zł`, readWordings).map((quarter) => `${Number(full.slice(0, -1)) - Number(quarter.slice(0, -1))}Z`)));
      for (const lineText of lines) {
        if (!/opłat/iu.test(lineText)) continue;
        for (const { key } of statedAmounts(lineText)) if (quarters.has(key) || (/dopłat/iu.test(lineText) && rests.has(key))) carried.add(key);
      }
    }
    const drafted = draftedLines(lines);
    // A sum the proposed contract fixes ("poddaje się egzekucji do kwoty 110 000,00 zł") is the parties' own, also
    // where the notes on the contract name it (lease 2026-12-26: its saving was refused for that sum).
    for (const index of drafted) for (const amount of statedAmounts(lines[index]!)) if (amount.key.endsWith("Z")) carried.add(amount.key);
    const carriedTotals = new Set(totalsWithKeys(carried, caseAmounts));
    const caseSums = new Set([...caseAmounts, ...factSumKeys(caseAmounts)]);
    for (const key of shownTotalKeys(lines, (sum) => caseSums.has(sum) || carried.has(sum) || carriedTotals.has(sum))) carriedTotals.add(key);
    const answerSums = [...new Set(lines.flatMap((lineText) => statedAmounts(lineText).map((amount) => amount.key)).filter((key) => /,\d\dZ$/u.test(key)))];
    // "Propozycje liczbowe w polach (14 dni, 30 dni) to wartości umowne": the same terms named in the notes.
    const draftedTerms = new Set([...drafted].flatMap((index) => amountMatches(`termin wynosi: ${lines[index]!}`).map((amount) => amount.key)));
    // "w terminie 7 dni od dnia doręczenia wezwania" of the letter, named again in the notes ("Termin 7 dni biegnie od…").
    const demanded = new Set(lines.flatMap((lineText) => [...lineText.matchAll(/w\s+terminie\s+(\d{1,3}\s+dni)\s+(?:od\s+(?:dnia\s+)?(?:doręczenia|otrzymania)\s+(?:niniejszego\s+|tego\s+)?(?:wezwania|pisma))/giu)].flatMap((match) => statedAmounts(match[1]!).map((amount) => amount.key))));
    // A term confirmed by the provision cited next to it, repeated later without a provision
    // ("Decyduje o terminie 60 dni", live 2026-12-24): the same term, not a new claim. Only
    // days and months; a penalty or a rate belongs to its own provision.
    const repeatable = new Map<string, VerificationRecord>();
    const repeats: Array<{ key: string; finding: FinalizationFinding }> = [];
    lines.forEach((lineText, index) => {
      const amounts = amountMatches(lineText);
      if (amounts.length === 0) return;
      const claimsOf = (line: number, text: string) => [
        ...references.filter((reference) => reference.line === line && reference.kind === "statute").map((reference) => reference.claim),
        ...statuteClaimsInLine(text)
      ];
      let claims = claimsOf(index + 1, lineText);
      const ownProvision = claims.length > 0;
      // "Termin 60 dni jest potwierdzony. Wynika z dwóch przepisów:" and the provisions listed below it: those, not the one
      // above (live court analysis 2027-01-01); the value must still stand in the wording of one of them.
      if (!ownProvision && /:[\s*_]*$/u.test(lineText)) {
        for (let below = index + 1, read = 0; below < lines.length && read < 5; below += 1) {
          if (!lines[below]!.trim()) continue;
          const listed = claimsOf(below + 1, lines[below]!);
          if (!listed.length) break;
          claims.push(...listed);
          read += 1;
        }
      }
      // Proposed or quoted contract wording ("> 1. … w terminie 10 dni roboczych …", test przeglądu
      // umowy 2026-11-07): the parties' own terms, no claim about the law, unless it cites a provision.
      if (claims.length === 0 && (/^\s*>/u.test(lineText) || drafted.has(index))) return;
      const ownTerms = claims.length === 0 && !/ustawow/iu.test(lineText.replace(/nie\s+są[^.]*/giu, "")) && /umown|proponowan|propozycj|aneks|wariant|uzgodni/iu.test(lineText);
      for (let above = index - 1; claims.length === 0 && above >= 0; above -= 1) claims = claimsOf(above + 1, lines[above]!);
      // Nagłówek lub wstęp nad przepisem ("## Termin przedawnienia: 2 lata"): przepisy całej odpowiedzi;
      // liczba nadal musi stać w brzmieniu jednego z nich.
      if (claims.length === 0) claims = references.filter((reference) => reference.kind === "statute").map((reference) => reference.claim);
      // The same provision read also as of an old day (a ruling of 2005 cited next to it): its wording in force too, or
      // "6 lat" of today's art. 118 KC was marked against the wording of 2005 (live 2026-12-29).
      const inForce = (claim: string) => ledger.find(claim).filter((record) => record.kind === "statute" && record.status === "VERIFIED" && record.evidence && record.temporalMode === "CURRENT");
      const recordsOf = (list: readonly string[]) => list.flatMap((claim) => {
        const record = statuteRecord(claim);
        return record ? [record, ...(record.temporalMode === "HISTORICAL" ? inForce(claim) : [])] : [];
      });
      const lineRecords = recordsOf(claims);
      const marked = amountMarkerSpans(lineText);
      const monthSums = new Set(monthsProductKeys(lineText, caseAmounts));
      const facts = new Set([...ledger.factAmountKeys(), ...factSumKeys(ledger.factAmountKeys()), ...factProductKeys(ledger.factAmountKeys()), ...daysBetweenOnLine(lineText, new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" })), ...ratioKeysOnLine(lineText), ...daysProductKeys(lineText, ledger.factAmountKeys()), ...interestKeysOnLine(lineText, ledger.factAmountKeys()), ...quarterFeeKeysOnLine(lineText, readWordings)]);
      for (const amount of amounts) {
        if (facts.has(amount.key)) continue;
        if (monthSums.has(amount.key) || carried.has(amount.key) || carriedTotals.has(amount.key)) continue;
        if (/zaokrągl/iu.test(lineText.slice(0, amount.start)) && amounts.some((other) => other !== amount && roundedUp(other.key) === amount.key && (facts.has(other.key) || carried.has(other.key) || carriedTotals.has(other.key)))) continue;
        // "Wartość sporu: po zaokrągleniu 14 790 zł", the sum it rounds standing elsewhere in the answer; "13 712,00 zł:
        // reszta ceny pomniejszona o 738,00 zł": arithmetic the line names, on the case's own sums (claim 2026-12-31).
        const known = (key: string) => facts.has(key) || carried.has(key) || carriedTotals.has(key);
        if (/zaokrągl[^.;|]{0,60}$/iu.test(lineText.slice(0, amount.start)) && answerSums.some((key) => roundedUp(key) === amount.key && known(key))) continue;
        if (differenceNamed(lineText, amount.key).some(known)) continue;
        if (elapsed.has(amount.key) && /(?:ponad|prawie|blisko|niemal|około)\s+$/iu.test(lineText.slice(0, amount.start))) continue;
        if (elapsed.has(`~${amount.key}`) && /(?:prawie|blisko|niemal|około)\s+$/iu.test(lineText.slice(0, amount.start))) continue;
        // "Istotne odstępy: 15 dni … i 3 miesiące od terminu do dziś": the time between the case's dates, not a term.
        if (elapsed.has(amount.key) && /odstęp|interwał|upłynęł|minęł/iu.test(lineText.slice(0, amount.start)) && /^\**\s+(?:od|między)\s/iu.test(lineText.slice(amount.end))) continue;
        // "Koniec terminu 14.12.2026, 7 dni spóźnienia": the days between two dates the case gives, a delay and no term.
        if (caseDays.has(amount.key) && /^\**\s+(?:spóźnieni|opóźnieni|zwłoki)/iu.test(lineText.slice(amount.end))) continue;
        if (ownTerms && draftedTerms.has(amount.key)) continue;
        // "Kaucja wraca w 60 dni" in the notes under a proposed contract that has that very term: the parties' own as well.
        if (!ownProvision && draftedTerms.has(amount.key) && !/ustaw|przepis|przedawni|kodeks|zgodnie\s+z\s+prawem|sąd|termin\s+(?:zawit|na\s+(?:wniesien|złożen))/iu.test(lineText)) continue;
        // "| § 3 ust. 5–6 | 30 dni od otrzymania faktury; … | … art. 483 § 1 KC |" in the table of changes: the term of that
        // very paragraph, not of the provision its reason cites (corrected contract, live run 2027-01-01).
        if (draftedTerms.has(amount.key) && /^\s*\|\s*\**\s*§\s*\d/u.test(lineText)) {
          const from = lineText.lastIndexOf("|", amount.start) + 1;
          const to = lineText.indexOf("|", amount.start);
          const cell = lineText.slice(from, to < 0 ? undefined : to);
          const clause = `${lineText.slice(from, amount.start).split(/[;.]\s/u).at(-1)!}${lineText.slice(amount.start, to < 0 ? undefined : to).split(/[;.]\s/u)[0]!}`;
          if (statuteClaimsInLine(cell).length === 0 && !/ustaw|przepis|kodeks|przedawni/iu.test(clause)) continue;
        }
        // "Ustawowy termin na odpowiedź wydłużony do 12 miesięcy", "30 dni mieści się w limicie 60 dni": the term the proposed
        // contract sets, compared with the law; the law's own value beside it is checked (live contract 2027-01-01).
        if (draftedTerms.has(amount.key) && (TERM_CHANGED_TO.test(lineText.slice(0, amount.start)) || TERM_FITS.test(lineText.slice(amount.end)))) continue;
        // The sentence around the value: a statute named in the next one says nothing about it.
        const before = lineText.slice(0, amount.start).split(/(?<=[.;?!])\s+(?=[\p{Lu}*])/u).at(-1)!;
        const sentence = `${before}${lineText.slice(amount.start).split(/(?<=[^\d][.;?!])\s+(?=[\p{Lu}*])/u)[0]!}`;
        const statutory = /ustawow/iu.test(sentence.replace(/(?<![\p{L}])(?:nie|a\s+nie)\s+(?:jest\s+)?(?:to\s+)?(?:termin\p{L}*\s+)?ustawow\p{L}*/giu, ""));
        // "wezwanie …, np. z terminem 7 dni": an example of a term the sender sets.
        if (!statutory && statuteClaimsInLine(sentence).length === 0 && /wezwani/iu.test(sentence) && /(?<![\p{L}])np\.\s+(?:(?:z|w)\s+)?(?:termin\p{L}*\s+)?\**$/iu.test(before)) continue;
        // "od 10 marca 2025 r. upłynął niespełna rok i 10 miesięcy": time counted to today, no term of the law.
        const years = /(?:(\d{1,2})\s+lat\p{L}*|(?<![\p{L}])rok)\s+i\s+$/iu.exec(before);
        if (amount.key.endsWith("M") && /upłyn|minę|minął/iu.test(before)) {
          const months = Number(amount.key.slice(0, -1)) + (years ? Number(years[1] ?? 1) * 12 : 0);
          if (elapsedToday.has(`${months}M`) || (/(?:prawie|blisko|niemal|około|niespełna)(?![\p{L}])/iu.test(before) && elapsedToday.has(`~${months}M`))) continue;
        }
        // "dwukrotność odsetek ustawowych za opóźnienie, dziś 18,50%": twice a rate read in this turn.
        if (amount.key.endsWith("P") && /dwukrotn/iu.test(sentence)) {
          const half = `${String(Math.round(Number(amount.key.slice(0, -1).replace(",", ".")) * 50) / 100).replace(".", ",")}P`;
          if (facts.has(half) || interestNotices.some((notice) => evidenceHasAmount(notice.evidence!, half))) continue;
        }
        if (demanded.has(amount.key) && !statutory && /(?<![\p{L}])termin\p{L}*\s+(?:to\s+|wynosi\s+)?\**$/iu.test(before) && statuteClaimsInLine(before).length === 0) continue;
        if (!statutory && statuteClaimsInLine(sentence).length === 0 && /(?<![\p{L}])to\s+(?:\p{L}+\s+){0,2}propozycj/iu.test(sentence)) continue;
        if (!ownProvision && !/ustawow/iu.test(lineText.replace(/(?<![\p{L}])nie\s+(?:jest\s+)?(?:to\s+)?(?:termin\p{L}*\s+)?ustawow\p{L}*/giu, "")) && SET_BY_SENDER.test(lineText.slice(0, amount.start))) continue;
        // "Szansę, że kara odpadnie w całości, oceniam na około 70%": the answer's own forecast, no rate of the law
        // (live court analysis 2027-01-01).
        if (amount.key.endsWith("P") && !statutory && statuteClaimsInLine(sentence).length === 0 && /(?<![\p{L}])(?:szans|prawdopodobieńst)\p{L}*[^%;|]{0,200}$/iu.test(before.replace(/\d+(?:,\d+)?\s*%/gu, ""))) continue;
        const reference: DetectedLegalReference = { claim: amount.text, kind: "amount", line: index + 1, lineText };
        // A comparison table names the provision in the column's heading ("| Zagrożenie | … | do 2 lat |" under
        // "art. 238 KK"): the rows above it are about other provisions (live test 2026-12-22).
        const heading = columnHeading(lines, index, amount.start);
        const columnRecords = heading
          ? recordsOf([
              ...references.filter((candidate) => candidate.line === heading.line && candidate.kind === "statute" && heading.cell.includes(candidate.claim)).map((candidate) => candidate.claim),
              ...statuteClaimsInLine(heading.cell)
            ])
          : [];
        const record = [...columnRecords, ...lineRecords, ...(amount.key.endsWith("P") && /odset/iu.test(lineText) ? interestNotices : [])].find((candidate) => evidenceHasAmount(candidate.evidence!, amount.key)) ??
          // "Termin przedawnienia wynosiłby wtedy 3 lata": the read provision on that very term, cited elsewhere in the answer.
          ((/termin\p{L}*\s+przedawnieni/iu.test(sentence) || (/^[\s>#*_-]*[^.:]{3,40}:\s*\d+\s+lat\p{L}*[\s*_]*$/iu.test(lineText) && lines.slice(index + 1, index + 3).some((next) => /przedawni/iu.test(next)))) ? limitationTerms.find((candidate) => evidenceHasAmount(candidate.evidence!, amount.key)) : undefined);
        if (record) {
          findings.push({ reference, status: "VERIFIED", record });
        } else if (drafted.has(index) && !STATED_BY_LAW.test(lineText.slice(0, amount.start))) {
          // The contract cites a provision for the act itself (art. 777 KPC), not for the term the parties set.
          continue;
        } else if (
          marked.some((span) => span.start >= amount.end && span.start <= amount.end + 3) ||
          (lineRecords.length === 0 && !VERIFIED_MARKER.test(lineText) && UNVERIFIED_MARKER.test(lineText))
        ) {
          findings.push({ reference, status: "UNVERIFIED_MARKED" });
        } else {
          const finding: FinalizationFinding = { reference, status: "UNVERIFIED_NOT_MARKED" };
          findings.push(finding);
          if (!ownProvision && (REPEATED_TERM.test(amount.text) || (amount.key.endsWith("Z") && /opłat/iu.test(sentence)))) repeats.push({ key: amount.key, finding });
        }
      }
    });
    if (repeats.length > 0) {
      lines.forEach((lineText, index) => {
        const records = references.filter((reference) => reference.line === index + 1 && reference.kind === "statute").map((reference) => statuteRecord(reference.claim));
        // The provision's words quoted on a line of their own ("Brzmienie przepisu: „… w ciągu sześciu tygodni …”").
        const words = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLocaleLowerCase("pl");
        const quotes = [...lineText.matchAll(/„([^”"]{30,})[”"]/gu)].map((match) => words(match[1]!));
        const quoted = quotes.length ? ledger.all().filter((candidate) => candidate.kind === "statute" && candidate.status === "VERIFIED" && candidate.evidence && quotes.some((quote) => words(candidate.evidence!).includes(quote))) : [];
        for (const amount of statedAmounts(digitsForWords(lineText))) {
          const record = records.find((candidate) => candidate && evidenceHasAmount(candidate.evidence!, amount.key)) ?? quoted.find((candidate) => evidenceHasAmount(candidate.evidence!, amount.key));
          if (record) repeatable.set(amount.key, record);
        }
      });
      for (const { key, finding } of repeats) {
        const record = repeatable.get(key);
        if (record) Object.assign(finding, { status: "VERIFIED", record });
      }
    }

    lines.forEach((lineText, index) => {
      CASE_QUOTE_MARKER.lastIndex = 0;

      for (
        const match of lineText.matchAll(
          CASE_QUOTE_MARKER
        )
      ) {
        const evidenceHash =
          match[1] ?? "";
        if (!evidenceHash) {
          continue;
        }

        const record =
          ledger.all().find(
            (candidate) =>
              candidate.status ===
                "VERIFIED" &&
              candidate.kind === "case" &&
              candidate.caseScope ===
                "EXACT_QUOTE" &&
              candidate.evidenceHash ===
                evidenceHash
          );

        if (!record) {
          caseQuoteFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "MISSING_CASE_QUOTE_LEDGER"
          });
          continue;
        }

        if (
          !record.claim ||
          !withoutMarks(lineText).includes(
            record.claim
          )
        ) {
          caseQuoteFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "QUOTE_TEXT_MISMATCH",
            record
          });
          continue;
        }

        const normalizedLine =
          normalizeEvidenceText(lineText);
        const normalizedSignature =
          normalizeEvidenceText(
            record.caseSignature ?? ""
          );

        if (
          !normalizedSignature ||
          !normalizedLine.includes(
            normalizedSignature
          )
        ) {
          caseQuoteFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "CASE_SIGNATURE_MISSING",
            record
          });
          continue;
        }

        caseQuoteFindings.push({
          evidenceHash,
          line: index + 1,
          lineText,
          status: "VERIFIED",
          record
        });
      }

      CASE_SUPPORT_MARKER.lastIndex = 0;

      for (
        const match of lineText.matchAll(
          CASE_SUPPORT_MARKER
        )
      ) {
        const evidenceHash =
          match[1] ?? "";
        if (!evidenceHash) {
          continue;
        }

        const record =
          ledger.all().find(
            (candidate) =>
              candidate.status ===
                "SUPPORTED" &&
              candidate.kind === "case" &&
              candidate.caseScope ===
                "PROPOSITION_SUPPORT" &&
              candidate.evidenceHash ===
                evidenceHash
          );

        if (!record) {
          caseSupportFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "MISSING_CASE_SUPPORT_LEDGER"
          });
          continue;
        }

        if (
          !record.claim ||
          !withoutMarks(lineText).includes(
            record.claim
          )
        ) {
          caseSupportFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "PROPOSITION_TEXT_MISMATCH",
            record
          });
          continue;
        }

        if (
          !record.supportQuote ||
          !withoutMarks(lineText).includes(
            record.supportQuote
          )
        ) {
          caseSupportFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "SUPPORT_QUOTE_MISSING",
            record
          });
          continue;
        }

        const normalizedLine =
          normalizeEvidenceText(lineText);
        const normalizedSignature =
          normalizeEvidenceText(
            record.caseSignature ?? ""
          );

        if (
          !normalizedSignature ||
          !normalizedLine.includes(
            normalizedSignature
          )
        ) {
          caseSupportFindings.push({
            evidenceHash,
            line: index + 1,
            lineText,
            status:
              "CASE_SIGNATURE_MISSING",
            record
          });
          continue;
        }

        caseSupportFindings.push({
          evidenceHash,
          line: index + 1,
          lineText,
          status: "SUPPORTED",
          record
        });
      }
    });

    // A verified signature with another ruling's date (NSA I FZ 104/26, I OSK 590/26) is no verified
    // citation: without its ⚠️ it blocks, in a file it needs the user's decision.
    const wrongDates = wrongCaseDates(text, ledger);
    for (const finding of wrongDates.length ? findings : []) {
      if (finding.reference.kind !== "case") continue;
      const wrong = wrongDates.find((item) => item.line === finding.reference.line && finding.reference.claim.includes(item.signature));
      if (!wrong) continue;
      finding.wrongDate = wrong;
      if (options.markers === "removed") finding.status = "UNVERIFIED_MARKED";
      else if (finding.status === "VERIFIED") finding.status = finding.reference.lineText.includes(`${caseDateMarker(wrong)}`) ? "UNVERIFIED_MARKED" : "VERIFICATION_MARKER_MISMATCH";
      else if (finding.reference.lineText.includes(caseDateMarker(wrong))) finding.status = "UNVERIFIED_MARKED";
    }

    const blocked = findings.some((finding) =>
      [
        "MISSING_LEDGER_RECORD",
        "MISSING_VERIFICATION_MARKER",
        "VERIFICATION_MARKER_MISMATCH",
        "UNVERIFIED_NOT_MARKED"
      ].includes(finding.status)
    ) ||
    caseQuoteFindings.some(
      (finding) =>
        finding.status !== "VERIFIED"
    ) ||
    caseSupportFindings.some(
      (finding) =>
        finding.status !== "SUPPORTED"
    );

    // A marked proceeding the case's files or the user named is a fact of the case, however the
    // answer words its marker ("VII P 94/25: ⚠️ [NIEWERYFIKOWANE]", "tej sygnatury nie zweryfikowano").
    const caseMaterial = new Set(ledger.caseReferences());
    const leads = new Set(ledger.leadCases());
    for (const finding of findings) {
      const key = finding.reference.kind === "case" ? caseFileKey(finding.reference.claim) : "";
      if (finding.status === "UNVERIFIED_MARKED" && key && caseMaterial.has(key) && !leads.has(key)) finding.caseMaterial = true;
    }
    const degraded =
      !blocked &&
      findings.some((finding) => finding.status === "UNVERIFIED_MARKED");

    return {
      gate: "G8_HARD_GATE_FINALIZATION",
      result: blocked ? "BLOCKED" : degraded ? "DEGRADED" : "PASS",
      references,
      findings,
      caseQuoteFindings,
      caseSupportFindings
    };
  }
}

const REPEATED_TERM = /^\d+\s+(?:dni|dnia|dzień|tygodni\p{L}*|miesi[ąę]c\p{L}*)(?:\s+robocz\p{L}*)?$/iu;

export const UNVERIFIED_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE]";
// An abbreviation from two letters on ("SR", "ustawy AML"), a code in words, an agreement ("Statutu MTS", "Protokołu z Nagoi").
const NAMED_ACT_AFTER = /^\s+(?:Prawa\s+o\s+\p{L}+|Prawa\s+\p{L}+(?:ego|ych)|Kodeksu\s+\p{L}+(?:ego|ej|ych|y)|ustawy\s+(?:\p{Lu}{2,8}|modelowej)|(?:Konwencji|Statutu|Protokołu|Karty|Traktatu|Układu|Porozumienia)\s+(?:z\s+)?\p{Lu}\p{L}*|\p{Lu}{2,10})(?![\p{L}\d])/u;
// The model's own bare warning after the act's name ("art. 44 ARSIWA ⚠️"): it becomes the full marker, not a second one.
const OWN_BARE_WARNING = /^([^.;()|\n⚠✅🟨§\d]{0,60}?)\s*⚠️?\uFE0F?(?!\s*\[)/u;
// A judgment the case's materials name (the user's messages, attached documents, the firm's
// documents): not in the judgment databases is no sign of a fabrication; the marker says where
// it comes from (a parallel proceeding, a ruling the firm holds).
export const CASE_MATERIAL_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: z materiałów sprawy]";

/** A proceeding the case's files name, marked as such ("VII P 94/25 ⚠️ [… z materiałów sprawy]"): a fact of the case, not a cited judgment. */
export function isCaseMaterialFinding(finding: { status: string; caseMaterial?: boolean | undefined; reference: { kind: string; lineText: string } }): boolean {
  return finding.status === "UNVERIFIED_MARKED" && finding.reference.kind === "case" && (finding.caseMaterial === true || finding.reference.lineText.includes(CASE_MATERIAL_MARKER_TEXT));
}

/** Signatures a text marks as coming from the case's materials ("II W 101/25 ⚠️ [… z materiałów sprawy]"). */
export function caseMaterialSignatures(text: string): string[] {
  const found = new Set<string>();
  for (let at = text.indexOf(CASE_MATERIAL_MARKER_TEXT); at >= 0; at = text.indexOf(CASE_MATERIAL_MARKER_TEXT, at + 1)) {
    const before = text.slice(Math.max(0, at - 60), at).trimEnd();
    const signature = /((?:[A-ZĄĆĘŁŃÓŚŹŻ]{1,8}\s+){1,4}\d+\/\d{2,4})$/u.exec(before)?.[1];
    if (signature) found.add(signature.replace(/\s+/g, " "));
  }
  return [...found];
}

// Wiersz sam mówi, że sygnatury nie potwierdzono ("baza zwróciła 503", "nie mogę potwierdzić",
// "tylko metadane"): to jawny trop, pokazany z ⚠️, a nie powołanie podane jako pewne.
// A signature given as an example of what to fill in ("Podaj dane, np. „sygn. I Nc 123/26; …”",
// test 500, C12-008): no citation, shown with ⚠️ instead of blocking the whole letter.
function givenAsExample(reference: DetectedLegalReference): boolean {
  const at = reference.lineText.indexOf(reference.claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, ""));
  if (at < 0) return false;
  // "Podaj dane, na przykład „1: I C 1234/26, data nakazu…”": a numbered field before it (C12-008, live).
  return /(?:\bnp\.|\bna\s+przykład|\bprzykładow\p{L}*)\s*[„"“']?\s*(?:\(?\d{1,2}\s*[.):]\s*)?(?:sygn\.?\s*(?:akt\s*)?:?\s*)?$/iu.test(reference.lineText.slice(Math.max(0, at - 40), at));
}

const DISCLOSED_UNCONFIRMED =
  /nie\s+(?:udało\s+(?:mi\s+)?się\s+)?(?:mogę\s+)?(?:potwierdzi|zweryfikowa|pobra|sprawdzi|odczyta|powołuj)|niepotwierdz|niezweryfikowan(?!\S*\])|wymaga\p{L}*\s+weryfikacji|do\s+weryfikacji|sprawdź|captcha|HTTP\s*\d{3}|tylko\s+metadane|bez\s+treści|według\s+mojej\s+wiedzy|prawdopodobnie/iu;
export const OFFICIAL_ANCHOR_MARKER_TEXT = "🟨 [KOTWICA-URZĘDOWA]";

/**
 * Inserts the HARD GATE marker after every statute or Dz.U. reference that
 * has no VERIFIED record and no marker yet, so an unverified claim is never
 * shown unmarked. Case-law findings are not marked here: they block.
 */
/**
 * "art. 278" found at the start of "art. 278 § 4 KK" is not that occurrence: a marker there splits
 * the citation ("art. 278 ⚠️ [NIEWERYFIKOWANE] § 4 KK", live test 2026-11-15).
 */
function longerUnitAfter(line: string, end: number): boolean {
  // Only units a statute claim itself holds (ARTICLE_PATTERN: §, ust., pkt): "lit. a" and "zd. 2"
  // after "art. 35 ust. 1" belong to this claim (live 2026-12-19: skipped, left unmarked, BLOCKED).
  return /^(?:\s*(?:§|ust\.|pkt)\s*\d|[\p{L}\d])/u.test(line.slice(end, end + 12));
}

/** "–15", "lit. a", "zd. 2" right after a claim: the marker goes after them, not inside the citation. */
function trailingSubunit(line: string, end: number): string {
  // Also the end of a range: "art. 13–15" (live 2026-12-19: "art. 13 ⚠️ [NIEWERYFIKOWANE]–15").
  return /^(?:\s*[–-]\s*\d+[a-z]*(?![\p{L}\d]))?(?:\s*(?:lit\.|zd\.|zdanie)\s*[\da-z]+(?![\p{L}\d]))*/u.exec(line.slice(end))?.[0] ?? "";
}

/** A mention inside the application's own note ("⚠️ [PRZEPIS ODCZYTANY, …: … art. 278 …]") needs no marker of its own. */
function insideApplicationNote(line: string, at: number): boolean {
  const open = line.lastIndexOf("[", at);
  if (open < 0) return false;
  const close = line.lastIndexOf("]", at);
  return close < open && /^\[(?:PRZEPIS ODCZYTANY|TREŚĆ|CYTAT|KONTROLA)/u.test(line.slice(open, open + 20));
}

export function markUnverifiedReferences(
  text: string,
  report: FinalizationReport,
  // Signatures of proceedings the case's materials or the user name: marked like an
  // unverified statute. Any other unverified case signature stays blocking (HARD GATE).
  caseReferences: ReadonlySet<string> = new Set(),
  // Signatures an official case-law database returned in this turn (sn.pl, CBOSA, the courts'
  // portal, TK, KIO, CURIA, ETPCz): an official anchor without full verification, 🟨 (NSA/WSA
  // snapshot, no promotion). SAOS, LEX, Legalis and other portals are leads (⚠️).
  retrievedCases: ReadonlySet<string> = new Set(),
  // Signatures only a lead (SAOS, a web search) named: plain ⚠️, not "z materiałów sprawy".
  leadCases: ReadonlySet<string> = new Set()
): string {
  const markable = new Set<FinalizationFinding["status"]>([
    "MISSING_LEDGER_RECORD",
    "UNVERIFIED_NOT_MARKED"
  ]);
  const byLine = new Map<number, Array<{ claim: string; marker: string }>>();
  // Sygnatura raz opisana jako niepotwierdzona (albo już z ⚠️) jest tym samym tropem w całej odpowiedzi.
  const disclosed = new Set(
    report.findings
      .filter((finding) => finding.reference.kind === "case" && (finding.status === "UNVERIFIED_MARKED" || DISCLOSED_UNCONFIRMED.test(finding.reference.lineText) || givenAsExample(finding.reference)))
      .map((finding) => caseFileKey(finding.reference.claim))
  );
  for (const finding of report.findings) {
    if (!markable.has(finding.status)) continue;
    const key = finding.reference.kind === "case" ? caseFileKey(finding.reference.claim) : "";
    if (finding.reference.kind === "case" && !caseReferences.has(key) && !retrievedCases.has(key) && !disclosed.has(key)) continue;
    // An official database's hit outranks the same number in the user's words or the files.
    const marker =
      finding.reference.kind === "case" && retrievedCases.has(key)
        ? OFFICIAL_ANCHOR_MARKER_TEXT
        : finding.reference.kind === "case" && caseReferences.has(key) && !leadCases.has(key)
          ? CASE_MATERIAL_MARKER_TEXT
          : scanAnchorMarker(finding.record) ?? UNVERIFIED_MARKER_TEXT;
    byLine.set(finding.reference.line, [
      ...(byLine.get(finding.reference.line) ?? []),
      { claim: finding.reference.span ?? finding.reference.claim, marker }
    ]);
  }
  return caseMaterialMarkers(insertMarkersAfterClaims(text, byLine), report, caseReferences, retrievedCases, leadCases);
}

/** A proceeding of the case's files the answer marked with the plain ⚠️ itself ("VII P 94/25 ⚠️
 * [NIEWERYFIKOWANE]", live 2026-12-19): the marker says where it comes from, like the ones the
 * application adds, so the signature is not read as an unverified judgment. */
function caseMaterialMarkers(
  text: string,
  report: FinalizationReport,
  caseReferences: ReadonlySet<string>,
  retrievedCases: ReadonlySet<string>,
  leadCases: ReadonlySet<string>
): string {
  const claims = new Set(
    report.findings
      .filter((finding) => finding.reference.kind === "case" && finding.status === "UNVERIFIED_MARKED")
      .filter((finding) => {
        const key = caseFileKey(finding.reference.claim);
        return caseReferences.has(key) && !retrievedCases.has(key) && !leadCases.has(key);
      })
      .map((finding) => finding.reference.claim)
  );
  let out = text;
  for (const claim of claims) {
    out = out.replace(new RegExp(`(${escapeRegExp(claim)})\\s*⚠️?\\uFE0F?\\s*\\[NIEWERYFIKOWANE\\]`, "gu"), `$1 ${CASE_MATERIAL_MARKER_TEXT}`);
  }
  return out;
}

/**
 * Rulings read in this turn in the court's own database: the documents themselves, not signatures their texts cite. A SAOS
 * result or an open copy is a lead and never counts.
 */
export function officiallyReadRulings(results: readonly string[]): Set<string> {
  const keys = new Set<string>();
  for (const result of results) {
    if (/"source"\s*:\s*"SAOS"|"origin"\s*:\s*"COPY"|"saosCopy"|"status"\s*:\s*"AMBIGUOUS"/iu.test(result)) continue;
    for (const match of result.matchAll(/"signature"\s*:\s*"([^"]{5,60})"/gu)) keys.add(caseFileKey(match[1]!));
    if (!result.trimStart().startsWith("{")) {
      for (const reference of detectLegalReferences(result.trimStart().split("\n")[0]!)) if (reference.kind === "case") keys.add(caseFileKey(reference.claim));
    }
  }
  keys.delete("");
  return keys;
}

/**
 * The plain mark the answer itself put at a ruling read in the court's own database: 🟨, as where the application marks it.
 * It stayed ⚠️ and the answer explained that the registry covers the Supreme Court only (live court analysis 2027-01-01).
 */
export function officialAnchorsOfOwnMarks(text: string, read: ReadonlySet<string>): string {
  if (!read.size) return text;
  let out = text;
  const claims = new Set(detectLegalReferences(text).filter((reference) => reference.kind === "case" && read.has(caseFileKey(reference.claim))).map((reference) => reference.claim));
  for (const claim of claims) {
    out = out.replace(
      new RegExp(`(${escapeRegExp(claim)}(?![\\p{L}\\d])(?:\\]\\([^()\\s]*\\))?\\**(?:\\s*\\((?:\\[[^\\]\\n]*\\]\\([^()\\s]*\\)|[^()\\n]{1,60})\\))?\\**)\\s*⚠\\uFE0F?\\s*\\[NIEWERYFIKOWANE\\]`, "gu"),
      `$1 ${OFFICIAL_ANCHOR_MARKER_TEXT}`
    );
  }
  return out;
}

function insertMarkersAfterClaims(
  text: string,
  byLine: Map<number, Array<{ claim: string; marker: string }>>,
  // The last resort (softenRemainingBlockers): only a ⚠️/🟨 standing right at the claim counts as its
  // own. A ✅ a few words on belongs to another provision ("art. 6 ustawy lokatorskiej warunkowo ✅
  // [VER: …]", live test 2026-11-27): read as this claim's marker, nothing was inserted and the turn
  // stayed blocked.
  strict = false
): string {
  if (byLine.size === 0) return text;
  const lines = text.split(/\r?\n/u);
  for (const [line, claims] of byLine) {
    let lineText = lines[line - 1] ?? "";
    const done = new Set<string>();
    for (const { claim, marker } of claims) {
      if (done.has(claim)) continue;
      done.add(claim);
      // An occurrence another finding already marked ("XII Kp 176/20 🟨" holds "Kp 176/20"): the
      // next one, never a second marker on the same place (2026-11-12).
      const MARKED_AFTER = strict ? /^\s*(?:⚠️|🟨)\s*\[/u : /^\s*(?:\p{L}+\s+){0,4}?(?:⚠️|🟨|✅)\s*\[/u;
      let at = lineText.indexOf(claim);
      while (
        at >= 0 &&
        (MARKED_AFTER.test(lineText.slice(at + claim.length, at + claim.length + 60)) ||
          longerUnitAfter(lineText, at + claim.length) ||
          insideApplicationNote(lineText, at))
      ) at = lineText.indexOf(claim, at + claim.length);
      if (at < 0) continue;
      // After the act's short name, not inside the citation: "art. 4 pkt 1 RODO ⚠️", not
      // "art. 4 pkt 1 ⚠️ RODO" (a live case; also "art. 95n pkt 1 Prawa o adwokaturze").
      const subunit = trailingSubunit(lineText, at + claim.length);
      const rest = lineText.slice(at + claim.length + subunit.length);
      const bare = marker === UNVERIFIED_MARKER_TEXT ? OWN_BARE_WARNING.exec(rest) : null;
      if (bare) {
        const from = at + claim.length + subunit.length;
        lineText = `${lineText.slice(0, from)}${bare[1]!.trimEnd()} ${marker}${lineText.slice(from + bare[0].length)}`;
        continue;
      }
      // After the placeholder of a draft, not inside it: "⚠️[art. 563 § 1 k.c. ⚠️ [NIEWERYFIKOWANE] — WERYFIKACJA W3]" was
      // found by no correction, and the provision stayed unresolved (live pleading 2027-01-01).
      const open = lineText.lastIndexOf("[", at);
      const placeholder = open >= 0 ? /^\[[^[\]\n]*WERYFIKACJA\s+W3\s*\]/u.exec(lineText.slice(open)) : null;
      if (placeholder && open + placeholder[0].length > at) {
        const close = open + placeholder[0].length;
        if (!lineText.slice(close).trimStart().startsWith(marker)) lineText = `${lineText.slice(0, close)} ${marker}${lineText.slice(close)}`;
        continue;
      }
      const actName = treatyAt(rest)?.written ?? NAMED_ACT_AFTER.exec(rest)?.[0] ?? MAP_LABEL_AFTER.exec(rest)?.[0] ?? "";
      const end = at + claim.length + subunit.length + actName.length;
      lineText = `${lineText.slice(0, end)} ${marker}${lineText.slice(end)}`;
    }
    lines[line - 1] = lineText;
  }
  return lines.join("\n");
}

/**
 * A provision verified in this turn but cited again without its marker (another
 * paragraph, a comparison table) gets the marker of its VERIFIED record from the
 * ledger. Only true ledger markers are added; a fabricated marker is not touched.
 * In a table row the markers go into the last cell, keeping the row valid.
 */
/** Markers of every verified record of the turn, also of provisions no finding names (a copied
 * marker of art. 35 KPA on a line about art. 35 ust. 3 Prawa budowlanego is a real one). */
export function verifiedLedgerMarkers(ledger: VerificationLedger): Set<string> {
  return new Set(
    ledger
      .all()
      .filter((record) => record.status === "VERIFIED")
      .map((record) => expectedVerificationMarker(record))
      .filter((marker): marker is string => Boolean(marker))
  );
}

/**
 * The mark of a verified source on its line. In a table row it stands at the source it marks: in the last cell it read
 * as a mark of "wysoka" or "★★★" (live court analysis 2026-12-31); there only when the row does not name the source
 * word for word.
 */
function withOwnMark(line: string, claim: string | undefined, marker: string): string {
  if (!/\|\s*$/u.test(line)) return `${line.trimEnd()} ${marker}`;
  const placed = claim ? insertMarkersAfterClaims(line, new Map([[1, [{ claim, marker }]]])) : line;
  return placed !== line ? placed : line.replace(/\s*\|\s*$/u, ` ${marker} |`);
}

export function addMissingVerificationMarkers(
  text: string,
  report: FinalizationReport,
  // Markers of every verified record of the turn: a copied real marker can be told from a fabricated one.
  ledgerMarkers: ReadonlySet<string> = new Set(
    report.findings.flatMap((finding) => (finding.record?.status === "VERIFIED" ? [expectedVerificationMarker(finding.record)].filter((marker): marker is string => Boolean(marker)) : []))
  )
): string {
  const byLine = new Map<number, Set<string>>();
  const claimed = new Map<string, string>();
  const mismatched = new Set<number>();
  for (const finding of report.findings) {
    if (finding.status !== "MISSING_VERIFICATION_MARKER" && finding.status !== "VERIFICATION_MARKER_MISMATCH") continue;
    // The ruling is verified, not this date of it: no ✅ here.
    if (finding.wrongDate) continue;
    const marker = finding.record ? expectedVerificationMarker(finding.record) : null;
    if (!marker) continue;
    byLine.set(finding.reference.line, (byLine.get(finding.reference.line) ?? new Set()).add(marker));
    claimed.set(`${finding.reference.line}|${marker}`, finding.reference.span ?? finding.reference.claim);
    if (finding.status === "VERIFICATION_MARKER_MISMATCH") mismatched.add(finding.reference.line);
  }
  if (byLine.size === 0) return text;
  // A real ledger marker of another provision copied onto this line ("art. 477⁹ § 3 KPC ✅ [VER: …
  // page=93]" holding § 1's marker; test 500, C03-016) stays a mismatch however many right
  // markers are added: on such a line only the markers of the line's own verified provisions stay.
  const owned = new Map<number, Set<string>>();
  for (const finding of report.findings) {
    if (!mismatched.has(finding.reference.line) || finding.record?.status !== "VERIFIED") continue;
    const marker = expectedVerificationMarker(finding.record);
    if (marker) owned.set(finding.reference.line, (owned.get(finding.reference.line) ?? new Set()).add(marker));
  }
  const lines = text.split(/\r?\n/u);
  for (const line of mismatched) {
    const keep = owned.get(line) ?? new Set<string>();
    // Only a ledger marker of another provision goes; a fabricated one stays and keeps blocking.
    lines[line - 1] = (lines[line - 1] ?? "").replace(/ ?✅\s*\[VER:[^\]\r\n]*\]/gu, (match) =>
      keep.has(match.trimStart()) || !ledgerMarkers.has(match.trimStart()) ? match : ""
    );
  }
  for (const [line, markers] of byLine) {
    const current = lines[line - 1] ?? "";
    const missing = [...markers].filter((marker) => !current.includes(marker));
    if (missing.length === 0) continue;
    lines[line - 1] = missing.reduce((text, marker) => withOwnMark(text, claimed.get(`${line}|${marker}`), marker), current);
  }
  return lines.join("\n");
}


export const UNCONFIRMED_CASE_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: sygnatury nie potwierdzono w bazach orzeczeń]";
export const OUTSIDE_FILES_PROCEEDING_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: sprawa spoza akt]";

// A first-instance proceeding named as a fact ("13.11.2026 r. w V P 3/26 świadek zeznał …"), not as a
// ruling relied on: no case-law database confirms it, the files do not hold it (a live case labelled
// a party's other case "not confirmed in case-law databases").
const FIRST_INSTANCE_REPERTORY = /^(?:sygn\.?\s*(?:akt\s*)?)?[IVXLC]{1,6}\s+(?:P|C|K|W|U|Ns|Nc|GC|GNc|RC|Kp|Ko|Nsm)\s+\d+\/\d{2,4}$/u;
const RULING_WORDS = /(?:wyrok\p{L}*|uchwał\p{L}*|postanowieni\p{L}*|orzeczeni\p{L}*|orzecz\p{L}*|teza|tezie|sygn\.)/iu;

function caseMarkerFor(reference: DetectedLegalReference): string {
  const claim = reference.claim.trim();
  if (!FIRST_INSTANCE_REPERTORY.test(claim)) return UNCONFIRMED_CASE_MARKER_TEXT;
  const at = reference.lineText.indexOf(claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, ""));
  const before = at >= 0 ? reference.lineText.slice(Math.max(0, at - 60), at) : "";
  return RULING_WORDS.test(before) ? UNCONFIRMED_CASE_MARKER_TEXT : OUTSIDE_FILES_PROCEEDING_MARKER_TEXT;
}
export const UNCONFIRMED_CASE_EVIDENCE_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: brak potwierdzenia w tekście orzeczenia]";
export const UNSUPPORTED_CASE_PROPOSITION_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: teza nie wynika z tekstu orzeczenia]";
/** No check says the sentence is unsupported, and the quotation beside it is the ruling's own text: only that sentence is open. */
export const UNCHECKED_CASE_PROPOSITION_MARKER_TEXT = "⚠️ [NIEWERYFIKOWANE: cytat zgodny; zdania przed nim nie porównano z orzeczeniem]";

const BLOCKING_FINDINGS = new Set<FinalizationFinding["status"]>([
  "MISSING_LEDGER_RECORD",
  "MISSING_VERIFICATION_MARKER",
  "VERIFICATION_MARKER_MISMATCH",
  "UNVERIFIED_NOT_MARKED"
]);

/**
 * Last resort after the corrective rounds (user 2026-11-15: no blocked answers, warnings
 * instead): every place the hard gate still objects to is shown ⚠️ and named, never ✅.
 * A case signature no source confirmed, a ✅ marker the ledger does not back, a case quote or
 * proposition without evidence: the false ✅ goes, a ⚠️ with the reason comes in its place.
 * Returns the claims it marked, for the warning over the answer.
 */
/** The line is the quotation with its label, court, signature and date, and claims nothing itself. */
function quotationAlone(line: string): boolean {
  const rest = line
    .replace(/\s*(?:✅|⚠️|🟨|🔗)\s*\[[^\]\n]*\]/gu, " ")
    .replace(/„[^”]*”|"[^"]*"/gu, " ")
    .replace(/[^\s:.]{0,30}(?:\s+[^\s:.]+){0,3}:/u, " ")
    .replace(/(?<!\p{L})(?:sygn|akt|wyrok\p{L}*|uchwał\p{L}*|postanowieni\p{L}*|orzeczeni\p{L}*|sąd\p{L}*|najwyższ\p{L}*|SN|NSA|TK|z|dnia|r|w|pkt|izb\p{L}*|cywiln\p{L}*|karn\p{L}*|stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia|[IVXLC]+|C[A-Z]{1,3}|[A-Z]{1,4}[a-z]?)(?!\p{L})/giu, " ");
  return !/\p{L}{3,}/u.test(rest);
}

export function softenRemainingBlockers(
  text: string,
  report: FinalizationReport,
  // The line's quotations are in the text of the ruling it names, word for word (verbatimRulingLine).
  verbatim: (line: string) => boolean = () => false
): { text: string; marked: string[] } {
  const lines = text.split(/\r?\n/u);
  const marked = new Set<string>();
  const evidence = [
    ...report.caseQuoteFindings.filter((item) => item.status !== "VERIFIED").map((item) => ({ line: item.line, token: new RegExp(`✅\\s*\\[CASE-QUOTE:${item.evidenceHash}\\]`, "gu"), record: item.record, claim: false, open: false, marker: UNCONFIRMED_CASE_EVIDENCE_MARKER_TEXT })),
    ...report.caseSupportFindings.filter((item) => item.status !== "SUPPORTED").map((item) => ({ line: item.line, token: new RegExp(`🔗\\s*\\[CASE-SUPPORT:${item.evidenceHash}\\]`, "gu"), record: item.record, claim: true, open: item.status === "MISSING_CASE_SUPPORT_LEDGER", marker: UNSUPPORTED_CASE_PROPOSITION_MARKER_TEXT }))
  ];
  for (const item of evidence) {
    const current = lines[item.line - 1] ?? "";
    // A true quotation confirms itself, not what the sentence next to it says the court held.
    if (item.token.test(current) && (!item.claim || quotationAlone(current)) && verbatim(current)) {
      lines[item.line - 1] = current.replace(new RegExp(` ?${item.token.source}`, "gu"), "");
      continue;
    }
    item.token.lastIndex = 0;
    const unchecked = item.open && verbatim(current) && /„[^”]{30,}”/u.test(current);
    const next = current.replace(item.token, unchecked ? UNCHECKED_CASE_PROPOSITION_MARKER_TEXT : item.marker);
    if (next !== current) {
      lines[item.line - 1] = next;
      marked.add(item.record?.caseSignature ?? item.record?.claim ?? "cytat z orzeczenia");
    }
  }
  // On a line the gate objects to, only the ✅ markers of that line's own VERIFIED provisions stay.
  const owned = new Map<number, Set<string>>();
  for (const finding of report.findings) {
    // A mismatch too: the foreign marker goes, the verified provision keeps its own (live claim 2027-01-01: a ruling
    // without a record left art. 405 KC, read in ELI, "unverified" at the head of the file).
    if (finding.wrongDate || finding.record?.status !== "VERIFIED" || (finding.status !== "VERIFIED" && !BLOCKING_FINDINGS.has(finding.status))) continue;
    const marker = expectedVerificationMarker(finding.record);
    if (marker) owned.set(finding.reference.line, (owned.get(finding.reference.line) ?? new Set()).add(marker));
  }
  const byLine = new Map<number, Array<{ claim: string; marker: string }>>();
  for (const finding of report.findings) {
    if (!BLOCKING_FINDINGS.has(finding.status)) continue;
    const line = finding.reference.line;
    const own = finding.record?.status === "VERIFIED" ? expectedVerificationMarker(finding.record) : null;
    const keep = new Set([...(owned.get(line) ?? []), ...(own ? [own] : [])]);
    lines[line - 1] = (lines[line - 1] ?? "").replace(/ ?✅\s*\[VER:[^\]\r\n]*\]/gu, (match) =>
      keep.has(match.trimStart()) ? match : ""
    );
    if (own && (lines[line - 1] ?? "").includes(own)) continue;
    // A reference read and verified whose ✅ only is missing gets it: never "not confirmed in case-law databases" beside
    // a ruling the same answer lists as verified (objection of 2026-12-26: III CZP 42/04, art. 481 KC).
    if (own && !finding.wrongDate) {
      lines[line - 1] = withOwnMark(lines[line - 1] ?? "", finding.reference.span ?? finding.reference.claim, own);
      continue;
    }
    const claim = finding.reference.span ?? finding.reference.claim;
    byLine.set(line, [
      ...(byLine.get(line) ?? []),
      { claim, marker: finding.reference.kind === "case" ? caseMarkerFor(finding.reference) : UNVERIFIED_MARKER_TEXT }
    ]);
    marked.add(finding.reference.claim);
  }
  return { text: tidyEvidenceMarkers(insertMarkersAfterClaims(lines.join("\n"), byLine, true)), marked: [...marked] };
}

/** Rulings cited with a date their source does not give; the proceeding's own case is not case law. */
const PUBLISHER_BEFORE_MARK =
  /\(Dz\.\s?U\.\s?(?:z\s+)?(\d{4})(?:\s?r\.)?,?\s+poz\.\s?(\d+)[^()\n]{0,30}\)(\s*(?:✅\s*)?\[(?:VER|ŹRÓDŁO BRZMIENIA): https:\/\/api\.sejm\.gov\.pl\/eli\/acts\/DU\/(\d{4})\/(\d+)\/)/gu;
/**
 * The journal number written before a verification mark is the one the mark's link reads: a model
 * wrote "art. 556 KC (Dz.U. 2022 poz. 1360) ✅ [… DU/2026/795 …]" from memory (Gemini, 2026-12-23).
 */
export function withVerifiedPublisher(text: string): string {
  return text.replace(PUBLISHER_BEFORE_MARK, (whole, year: string, position: string, mark: string, actYear: string, actPosition: string) =>
    year === actYear && Number(position) === Number(actPosition) ? whole : `(Dz.U. ${actYear} poz. ${actPosition})${mark}`);
}

export function wrongCaseDates(text: string, ledger: VerificationLedger): CaseDateFinding[] {
  const own = new Set([...ledger.caseFileNumbers(), ...headerCaseFileNumbers(text)]);
  return caseDateFindings(text, (signature) => ledger.knownDecisions(signature)).filter((item) => !own.has(caseFileKey(item.signature)));
}

export const markCaseDates = (text: string, ledger: VerificationLedger): string => markWrongCaseDates(text, wrongCaseDates(text, ledger));

/**
 * One "brak potwierdzenia w tekście orzeczenia" per line, standing at the quote it concerns
 * („…” ⚠️ sygn. … ✅), not after the signature's ✅, which reads as if the quote were confirmed.
 */
/**
 * One VER marker per provision where two stand next to each other ("✅ [VER: art. 460 KPK,
 * 2026-11-15] ✅ [VER: art. 460 KPK, 2026-11-15, STAN NA 2026-10-14]", a live case): the fuller one.
 */
/**
 * A marker of a provision verified in this turn, written with the same source link and an older
 * date (a pleading carried over from an earlier turn or day): the same reading, so the date is
 * brought up to this turn's instead of the marker being dropped and the provision marked ⚠️.
 * Only a link the turn's ledger holds is touched; any other marker stays for the gate.
 */
export function refreshVerMarkerDates(text: string, ledger: VerificationLedger): string {
  const current = new Map<string, string>();
  for (const record of ledger.all()) {
    if (record.status !== "VERIFIED") continue;
    const marker = expectedVerificationMarker(record);
    const link = marker ? /^✅ \[VER: ([^,\]\n]+),/u.exec(marker)?.[1]?.trim() : undefined;
    if (marker && link) current.set(link, marker);
  }
  if (current.size === 0) return text;
  return text.replace(/✅ \[VER: ([^,\]\n]+), (\d{4}-\d{2}-\d{2})\]/gu, (match, link: string) => current.get(link.trim()) ?? match);
}

/** One mark per source in a run of marks side by side. */
export function collapseRepeatedVerMarkers(text: string): string {
  return text.replace(/✅ \[VER: [^\]\n]+\](?:[ \t]*✅ \[VER: [^\]\n]+\])+/gu, (run) => {
    const marks = new Map<string, string>();
    for (const [, link, rest] of run.matchAll(/✅ \[VER: ([^,\]\n]+)((?:, [^\]\n]*)?)\]/gu)) {
      const key = link!.trim();
      const kept = marks.get(key);
      if (kept === undefined || rest!.length >= kept.length) marks.set(key, rest!);
    }
    return [...marks].map(([link, rest]) => `✅ [VER: ${link}${rest}]`).join(" ");
  });
}

/**
 * A provision verified in today's text and on the event's date with the same wording: the marker of
 * today's text says it all. The second one stood on 30 lines of a pleading's first step (live test
 * 2026-12-22). A wording that differs on that date keeps its own marker.
 */
export function dropSameWordingPastMarkers(text: string, ledger: VerificationLedger): string {
  const flat = (value: string | undefined) => (value ?? "").replace(/[\s\u00ad-]+/gu, "").toLocaleLowerCase("pl");
  const pairs: Array<{ past: string; current: string }> = [];
  const records = ledger.all().filter((record) => record.kind === "statute" && record.status === "VERIFIED" && record.evidence);
  for (const past of records.filter((record) => record.asOf)) {
    const marker = expectedVerificationMarker(past);
    if (!marker) continue;
    for (const current of records) {
      if (current.asOf || comparableClaim(current.claim) !== comparableClaim(past.claim) || flat(current.evidence) !== flat(past.evidence)) continue;
      const own = expectedVerificationMarker(current);
      if (own) pairs.push({ past: marker, current: own });
    }
  }
  if (!pairs.length) return text;
  return text
    .split("\n")
    .map((line) => pairs.reduce((out, { past, current }) => (out.includes(current) && out.includes(past) ? out.split(` ${past}`).join("").split(past).join("") : out), line))
    .join("\n");
}

export function tidyEvidenceMarkers(text: string): string {
  const marker = UNCONFIRMED_CASE_EVIDENCE_MARKER_TEXT;
  const proposition = UNSUPPORTED_CASE_PROPOSITION_MARKER_TEXT;
  return text
    .split("\n")
    .map((line) => {
      // The proposition's marker once, at the end of the line.
      if (line.includes(UNCHECKED_CASE_PROPOSITION_MARKER_TEXT)) line = `${line.split(UNCHECKED_CASE_PROPOSITION_MARKER_TEXT).map((part) => part.replace(/[ \t]+$/u, "")).join("").trimEnd()} ${UNCHECKED_CASE_PROPOSITION_MARKER_TEXT}`;
      if (line.includes(proposition)) line = `${line.split(proposition).map((part) => part.replace(/[ \t]+$/u, "")).join("").trimEnd()} ${proposition}`;
      if (!line.includes(marker)) return line;
      const bare = line.split(marker).map((part, index, parts) => (index < parts.length - 1 ? part.replace(/[ \t]+$/u, "") : part)).join("");
      const close = bare.indexOf("”");
      if (close >= 0) return `${bare.slice(0, close + 1)} ${marker}${bare.slice(close + 1)}`;
      return `${bare.trimEnd()} ${marker}`;
    })
    .join("\n");
}

/** Line numbers (from 1) of checkpoint boxes: code-block lines drawn with "│". */
export function checkpointBoxLines(text: string): Set<number> {
  const lines = new Set<number>();
  let fenced = false;
  text.split(/\r?\n/u).forEach((line, index) => {
    if (/^\s*```/u.test(line)) fenced = !fenced;
    else if (fenced && line.includes("│")) lines.add(index + 1);
  });
  return lines;
}

const LAYOUT_MARKER = /\s*(?:✅\s*\[VER:[^\]\r\n]*\]|\[ŹRÓDŁO BRZMIENIA:[^\]\r\n]*\]|⚠️\s*\[(?:NIEWERYFIKOWANE|PRZEPIS ODCZYTANY)[^\]\r\n]*\]|\[\[LEXDOC(?:REF)?:[^\]\r\n]{1,200}\]\])/gu;

/**
 * Markers where they break the layout (real11, 2026-11-25): after a table row's last "|" (a cell
 * the header has not, dropped when shown) they go into the last cell; in a checkpoint box (a code
 * block drawn with "│") they go, the same provision keeps its marker in the answer's text.
 */
export function tidyMarkerLayout(text: string): string {
  return collapseRepeatedVerMarkers(tidyRowMarkers(text)).split("\n").map((line) => withoutRepeatedRowMarks(withoutActMarksBesidePages(line))).join("\n");
}

/**
 * The mark of the act as a whole ("Dz.U. 2026 poz. 795") on a line that marks a provision of that act on
 * its page says nothing more and stood in a table's status cell (test 2026-12-22); the gate takes the page's mark
 * for the act's address too.
 */
function withoutActMarksBesidePages(line: string): string {
  const paged = new Set([...line.matchAll(/✅ \[VER: ([^,#\]]+)#[^\]]*\]/gu)].map((match) => match[1]!));
  if (paged.size === 0) return line;
  return line.replace(/ ?✅ \[VER: ([^,#\]]+)(?:,[^\]]*)?\]/gu, (mark, link: string) => (paged.has(link.trim()) ? "" : mark));
}

/**
 * A quoted passage ("> „Zgodnie z art. 484 § 2 k.c., kwestia…”") stays word for word as in the source:
 * the markers of the provisions it names stand after the quote (live test 2026-12-22).
 */
function markersAfterQuote(line: string): string {
  const open = line.indexOf("„");
  const markers: string[] = [];
  const body = line.slice(open).replace(LAYOUT_MARKER, (marker, at: number, whole: string) => {
    // Markers after the closing quotation mark are where they belong.
    if (!whole.slice(at).replace(LAYOUT_MARKER, "").includes("”")) return marker;
    markers.push(marker.trim());
    return "";
  });
  if (!markers.length) return line;
  const close = body.replace(LAYOUT_MARKER, (marker) => " ".repeat(marker.length)).lastIndexOf("”");
  return `${line.slice(0, open)}${body.slice(0, close + 1)} ${markers.join(" ")}${body.slice(close + 1)}`;
}

/** "| art. 353¹ KC ✅ [VER: …] | … | ★★★ ✅ [VER: …] |": the same mark again in the last cell, which names no provision
 * and has words of its own (live strategy table 2026-12-31). A cell that is a mark alone is a column of marks. */
function withoutRepeatedRowMarks(line: string): string {
  const row = /^(\s*\|.*\|)([^|]+)(\|\s*)$/u.exec(line);
  if (!row) return line;
  const [, before, cell, end] = row as unknown as [string, string, string, string];
  const words = cell.replace(LAYOUT_MARKER, "").trim();
  if (!words || /(?<!\p{L})(?:art\.|ust\.|sygn|poz\.)|§/iu.test(words)) return line;
  const kept = cell.replace(/ ?✅ \[VER: [^\]\n|]+\]/gu, (mark) => (before.includes(mark.trim()) ? "" : mark));
  return kept === cell ? line : `${before}${kept.trimEnd()} ${end}`;
}

function tidyRowMarkers(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*```/u.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line.includes("│") ? line.replace(LAYOUT_MARKER, "").replace(/[ \t]+$/u, "") : line;
      if (/^\s*>\s*[*_]*„/u.test(line)) return markersAfterQuote(line);
      if (!/^\s*\|/u.test(line)) return line;
      const last = line.lastIndexOf("|");
      const after = line.slice(last + 1);
      if (!after.trim() || after.replace(LAYOUT_MARKER, "").trim()) return line;
      return `${line.slice(0, last).trimEnd()} ${after.trim()} |`;
    })
    .join("\n");
}
