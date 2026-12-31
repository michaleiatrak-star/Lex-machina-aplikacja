import { treatyAt } from "./treaty-names.js";
import { caretSuperscripts } from "./superscripts.js";
import { quoteEvidenceHash } from "./case-law-verifier.js";
import { courtOfSignature } from "./court-of-signature.js";
import { compactActAbbreviations, withStatuteTitles } from "./legal-act-abbreviations.js";
import { euAct, euActAfter, euActCited } from "./eu-law-verifier.js";
import { POLISH_DATE_SOURCE, polishDateToIso } from "./event-date-check.js";
import { ACT_JUST_BEFORE,
  citedAbbreviation,
  codeClosingList,
  caseSignatureRecord,
  detectLegalReferences,
  type DetectedLegalReference
} from "./finalization-gate.js";
import type {
  NormalizedToolCall
} from "./providers/types.js";
import {
  verificationMarker
} from "./source-anchor.js";
import {
  VerificationLedger,
  type VerificationRecord
} from "./verification-ledger.js";

const ACT_ALIAS =
  /\b(KC|KPC|KK|KPK|KPA|KP|KRO|KSH|KW|KPW|KKS|KKW|PPSA|PZP)\b/giu;
const SUPREME_COURT =
  /\b(?:SN|SĄD\s+NAJWYŻSZY|SĄDU\s+NAJWYŻSZEGO)\b/iu;
const CASE_SIGNATURE =
  /\bsygn\.?\s*(?:akt\s*)?([A-ZĄĆĘŁŃÓŚŹŻ0-9]{1,8}(?:\s+[A-ZĄĆĘŁŃÓŚŹŻ0-9]{1,12}){0,3}\s+\d+\/\d{2,4})\b/iu;
// "stan prawny na 1 maja 2023", "na dzień 01.05.2023", "według stanu na 2023-05-01".
const HISTORICAL_SCOPE =
  new RegExp(
    `\\b(?:według\\s+stanu\\s+na|stan(?:u)?\\s+(?:prawn\\p{L}*\\s+|prawa\\s+)?na|na\\s+dzień)\\s+(?:dzień\\s+)?(${POLISH_DATE_SOURCE})\\b`,
    "giu"
  );
// "rozwiązana ze skutkiem na dzień 31 października 2024 r.", "saldo na dzień …", "odpis KRS stan na …": the date of
// an event, a balance or a register, not of the law. Taken for the legal state, it verified a whole pleading of
// 2026 against the codes of 2024 (live replica 2026-12-22).
const DATE_OF_FACTS =
  /(?<![\p{L}])(?:skutk\p{L}*|rozwiąz\p{L}*|wypowiedz\p{L}*|sald\p{L}*|zadłużeni\p{L}*|zaległ\p{L}*|należnoś\p{L}*|kont\p{L}{0,3}|rachun\p{L}*|odsetk\p{L}*|wycen\p{L}*|wartoś\p{L}*|kurs\p{L}*|bilans\p{L}*|inwentaryzacj\p{L}*|KRS|CEIDG|rejestr\p{L}*|odpis\p{L}*|wyciąg\p{L}*|rozpraw\p{L}*|posiedzeni\p{L}*|termin\p{L}*|wyznacz\p{L}*|zaplanowan\p{L}*)(?![\p{L}])/iu;
const LAW_OF_THE_DATE =
  /(?<![\p{L}])(?:art\.|§|przepis\p{L}*|brzmieni\p{L}*|ustaw\p{L}*|kodeks\p{L}*|praw(?:a|o|n\p{L}*)|obowiąz(?:uj|ywa)\p{L}*|stawk\p{L}*|opłat\p{L}*|podat\p{L}*|minimaln\p{L}*)/iu;

function legalStateDate(value: string, match: RegExpMatchArray): boolean {
  if (/praw/iu.test(match[0].slice(0, match[0].length - match[1]!.length))) return true;
  const at = match.index!;
  const lineStart = value.lastIndexOf("\n", at) + 1;
  const before = value.slice(Math.max(lineStart, at - 90), at);
  if (DATE_OF_FACTS.test(before)) return false;
  if (!/^na\s/iu.test(match[0])) return true;
  const lineEnd = value.indexOf("\n", at);
  const after = value.slice(at + match[0].length, Math.min(lineEnd < 0 ? value.length : lineEnd, at + match[0].length + 90));
  return LAW_OF_THE_DATE.test(`${before} ${after}`);
}

const EXPLICIT_UNVERIFIED_MARKER =
  "⚠️ [NIEWERYFIKOWANE]";

export function detectHistoricalAsOf(
  value: string
): string | undefined {
  const matches = [
    ...value.matchAll(
      HISTORICAL_SCOPE
    )
  ]
    .filter((match) => legalStateDate(value, match))
    .map((match) =>
      match[1]
        ? polishDateToIso(match[1])
        : null
    )
    .filter(
      (date): date is string =>
        Boolean(date)
    );
  const unique = [
    ...new Set(matches)
  ];
  return unique.length === 1
    ? unique[0]
    : undefined;
}

/**
 * The legal state an answer writes about. "Brzmienie z tekstu jednolitego ELI (stan na 19.11.2026)" with the
 * day this turn's current wording was read is the source's date, not a historical question: it had a law in
 * force from 21.11.2026 checked for the 19th and refused (live test 2026-12-22).
 */
function answerAsOf(text: string, ledger: VerificationLedger): string | undefined {
  const date = detectHistoricalAsOf(text);
  if (!date) return undefined;
  const readThatDay = ledger.all().some((record) => record.status === "VERIFIED" && record.temporalMode !== "HISTORICAL" && !record.asOf && record.fetchedAt?.startsWith(date));
  return readThatDay ? undefined : date;
}

// The mark of one provision read for a past day ("[VER: …, STAN NA 2026-03-14]") dates that provision, not the
// answer: taken for the whole text, it had every other provision checked for that day and refused, art. 126 § 3
// KPC in force among them (live pleading 2026-12-22).
const VERIFICATION_MARK = /\[(?:VER|ŹRÓDŁO BRZMIENIA):[^\]\n]*\]/gu;

const PROCEDURE_CODE = /(?<![\p{L}])(?:KPC|KPK|KPA|KPW|PPSA)(?![\p{L}])/iu;

function wholeTextAsOf(text: string, ledger: VerificationLedger): string | undefined {
  return answerAsOf(text.replace(VERIFICATION_MARK, ""), ledger);
}

function ledgerRecordForScope(
  ledger: VerificationLedger,
  claim: string,
  asOf?: string
): VerificationRecord | undefined {
  const records =
    ledger.find(claim);
  return [...records]
    .reverse()
    .find(
      (record) =>
        // Interpretacja nie ma stanu prawnego na dzień: liczy się jej sygnatura.
        record.kind === "interpretation" ||
        (asOf
          ? record.asOf === asOf &&
            record.temporalMode ===
              "HISTORICAL"
          : !record.asOf &&
            record.temporalMode !==
              "HISTORICAL")
    );
}

function normalizedClaim(
  value: string
): string {
  return caretSuperscripts(value)
    .normalize("NFKC")
    .toLocaleLowerCase("pl")
    .replace(/\s+/gu, " ")
    .trim();
}

function aliases(
  value: string
): string[] {
  return [
    ...new Set(
      [...value.matchAll(
        ACT_ALIAS
      )]
        .map(
          (match) =>
            match[1]
              ?.toLocaleUpperCase(
                "pl"
              )
        )
        .filter(
          (
            item
          ): item is string =>
            Boolean(item)
        )
    )
  ];
}

function journalEli(claim: string): string | null {
  const match = /Dz\.?\s*U\.?\s*(?:z\s+)?(\d{4})\s*(?:r\.?)?\s*(?:nr\s*\d+\s*,?\s*)?poz\.?\s*(\d+)/iu.exec(claim);
  return match ? `DU/${match[1]}/${match[2]}` : null;
}

// The article number of a statute claim ("art. 385^1 § 1 KC" -> "385^1", "Art. 8a ust. 2" -> "8a").
function articleNumberOf(claim: string): string | null {
  // The letter after the superscript too: "477^7b" is not art. 477^7.
  return /art(?:ykuł\p{L}*|\.)\s*(\d+[a-z]*(?:\^\d+[a-z]*)?)/iu.exec(caretSuperscripts(claim))?.[1]?.toLocaleLowerCase("pl") ?? null;
}

/**
 * The acts in which the conversation already verified each article number (from the ledger's
 * VERIFIED records with their ELI): "art. 8a ust. 2" written bare is the tenants' act when only that
 * act's art. 8a was read (user 2026-12-04: the acts cited in the conversation first, the very
 * passage of the copy that was used).
 */
function conversationActs(ledger: VerificationLedger): Map<string, Set<string>> {
  const acts = new Map<string, Set<string>>();
  for (const record of ledger.all()) {
    if (record.status !== "VERIFIED" || record.kind !== "statute") continue;
    const eli = record.currentEli ?? /\/eli\/acts\/((?:DU|MP)\/\d{4}\/\d+)\//u.exec(record.sourceUrl ?? "")?.[1];
    const number = articleNumberOf(record.claim);
    if (!eli || !number) continue;
    acts.set(number, (acts.get(number) ?? new Set()).add(eli));
  }
  return acts;
}

function uniqueActAlias(
  reference: DetectedLegalReference,
  readActs: Map<string, Set<string>> = new Map()
): string | null {
  const number = articleNumberOf(reference.claim);
  const read = number ? readActs.get(number) : undefined;
  const conversationAct = read?.size === 1 ? [...read][0]! : null;
  // The final gate's resolution put the act's ELI after a bare article (the act named in the answer
  // that holds the article): that act, not one read again from the line.
  const decided = reference.span ? /\s((?:DU|MP)\/\d{4}\/\d+)$/u.exec(reference.claim)?.[1] : undefined;
  if (decided) return decided;
  // An international agreement named after the article ("art. 31 KWPT"): the final gate put its name into the claim.
  const agreement = reference.span ? treatyAt(reference.claim.slice(reference.span.length)) : null;
  if (agreement) return agreement.treaty.eli;
  const claimAliases =
    aliases(
      compactActAbbreviations(reference.claim)
    );
  // An act the final gate borrowed for a bare article (span set) gives way to the act its own
  // citation names further on ("art. 8a, 10 i 11 OchrLok" was borrowed as KC from the line).
  const borrowed = Boolean(reference.span) && aliases(compactActAbbreviations(withStatuteTitles(reference.span!))).length === 0;
  if (
    claimAliases.length === 1 &&
    !borrowed
  ) {
    return claimAliases[0]!;
  }
  if (
    claimAliases.length > 1
  ) {
    return null;
  }

  // The act named right after the article ("art. 6 ust. 1 lit. f RODO", "art. 10 dyrektywy
  // 2008/48/WE"), up to the next article: an EU act goes to the EU verification; another act
  // named in words never takes the only abbreviation elsewhere on the line (before, "art. 6 …
  // RODO" on a line with "art. 415 KC" was verified as art. 6 KC and got KC's marker).
  const written = reference.span ?? reference.claim;
  // A document's marker and a footnote digit stand between the unit and its act ("Art. 481 § 2
  // [[LEXDOCREF:docref_4]]¹ KC"): no part of the citation.
  const line = reference.lineText.replace(/\s*\[\[LEXDOCREF:[^\]]*\]\][¹²³⁴⁵⁶⁷⁸⁹⁰]*/gu, "");
  // The whole number only: "art. 4" is not the start of "art. 415".
  const found = new RegExp(`${written.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&")}(?![\\d\\p{L}^])`, "u").exec(line);
  const after = found ? line.slice(found.index + found[0].length) : "";
  // Up to the next article and the end of its sentence or brackets: "(art. 8 ust. 1 Prawa o
  // adwokaturze). Te granice wyznaczają … przepisy RODO" is not RODO.
  // Status markers are no part of the act's name ("Prawa o adwokaturze ✅ [VER: …]" became a claim).
  const own = after
    .replace(/\s*(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]/gu, "")
    .split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!
    .split(CITATION_END)[0]!
    .slice(0, 160)
    // The rest of the unit chain is the same act's ("art. 327 § 1 zd. 2 KPK", "art. 307 § 1 i 2 KPK",
    // "art. 6 ust. 1 i 4 OchrLok", "Art. 91, 90 i 93 Prawa o adwokaturze").
    .replace(UNIT_CHAIN_REST, "")
    // A quotation closed right after the article ("w art. 190a” Kodeksu karnego").
    .replace(/^\s*[”"’»]+/u, " ")
    .replace(SAME_ACT_NAMED, " ");
  // "art. 10 tej ustawy": the act named last before it on the line (an explicit anaphor only).
  if (ANAPHOR.test(own) && found) {
    const named = lastActNamedIn(line.slice(0, found.index));
    if (named) return named;
  }
  // "art. 7 i art. 77 KPA oraz EKPC art. 6": the code closing this article's own list, not an act named further on.
  if (borrowed && claimAliases.length === 1 && found && codeClosingList(after) === claimAliases[0]) return claimAliases[0]!;
  const ownAct = namedActIn(own);
  // The final gate wrote the act's full name into the claim ("art. 54 ustawy AML", with "dalej: ustawa AML" above; the
  // name on the next line): the line itself names none.
  if (reference.span && (!ownAct || ownAct === OTHER_ACT_NAMED)) {
    // A further article of a list has the first one's place ("art. 41 KPP" of "art. 47 i 41 KPP").
    const title = reference.claim.startsWith(reference.span)
      ? reference.claim.slice(reference.span.length).trim()
      : reference.claim.replace(/^art\.\s*\S+(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\da-z]+(?![\p{L}\d]))*\s*/iu, "");
    // "Art. 47 Karty" where the text speaks of the Charter: "KPP".
    const written = /\s/u.test(title) || euAct(title) ? namedActIn(title) : null;
    if (written && written !== OTHER_ACT_NAMED) return written;
  }
  if (ownAct) return ownAct === OTHER_ACT_NAMED ? null : ownAct;
  // "k.p.a. art. 7 i art. 77 KPA oraz EKPC art. 6": the act written right before the article is its act, not one that
  // closes a list further on nor the only other one on the line.
  const lead = found ? ACT_JUST_BEFORE.exec(line.slice(0, found.index))?.[1]?.trim() : undefined;
  if (lead) {
    const leadAct = aliases(compactActAbbreviations(lead))[0] ?? treatyAt(lead)?.treaty.eli ?? euAct(lead)?.celex;
    if (leadAct) return leadAct;
  }
  // "sprzeczne z art. 6 ust. 4 i nie wiąże (art. 58 § 1 i § 3 k.c.)": the k.c. is art. 58's, the
  // art. 6 is the tenants' act of the line above (C12-018 verified it as art. 6 KC). The line's act
  // is taken only in an enumeration ("art. 5 i art. 6 KC") or when it stands before the article.
  const enumeration = /^\s*(?:,|i|oraz|lub|albo|a także|[–-]|w\s+zw\.?\s*z|w\s+związku\s+z)?\s*$/u.test(own);
  // The act closing the enumeration names every article of it: "art. 6a i art. 6b ustawy o
  // ochronie praw lokatorów" is the tenants' act for art. 6a too, not the KC elsewhere on the line
  // (live contract test 2026-12-03: art. 6a, 8a and 11 were verified as KC; art. 11 KC "passed").
  if (enumeration) {
    const closing = namedActIn(actTextAfterEnumeration(after));
    if (closing) return closing === OTHER_ACT_NAMED ? null : closing;
  }
  // An abbreviation the text does not explain is an act of its own, not the code named elsewhere on the line.
  // One it does explain ("dalej: UKSC") stands in the claim as the statute's title (finalization-gate).
  if (citedAbbreviation(after)) {
    const titled = reference.span ? namedActIn(reference.claim.slice(reference.span.length)) : null;
    // An abbreviation in use that the text does not explain ("art. 67t ust. 3 UPP"): the act the map gives it to, as
    // with "OchrLok" above. The act index names none for one it does not know.
    return titled === OTHER_ACT_NAMED ? null : titled ?? citedAbbreviation(after)!.toLocaleUpperCase("pl");
  }
  const before = found ? line.slice(0, found.index) : "";
  // The act set before its articles: "OchrLok (art. 6, 8a, 10, 11)", "(u.o.p.l., art. 6, 11, 19f)",
  // "Dz.U. 2026 poz. 1290, art. 4" (the segment before holds the act's name and nothing else).
  {
    const leadAct = actSetBefore(before);
    if (leadAct) return leadAct;
  }
  if (borrowed && claimAliases.length === 1) return claimAliases[0]!;
  // The act right after the article ("art. 95n KPK"), not one the sentence names later as the
  // act it refers to ("art. 95n odsyła do kpk": a live case verified art. 95n as KPK).
  const leading = /^[\s,]*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]\s*)?(\S+)/u.exec(compactActAbbreviations(own))?.[1]?.replace(/[.,;:*_)\]]+$/u, "") ?? "";
  if (
    !enumeration &&
    aliases(leading).length === 0 &&
    aliases(compactActAbbreviations(before)).length === 0
  ) return conversationAct;
  const lineAliases =
    aliases(
      compactActAbbreviations(line)
    );
  return lineAliases.length === 1
    ? lineAliases[0]!
    : conversationAct;
}

// The units after the article's own span that belong to the same citation.
// "$" is OCR's "§" in a quoted document ("art. 190a $ 1 Kodeksu karnego").
const UNIT_CHAIN_REST = /^(?:\s*(?:zd\.|zdanie)\s*\d+|\s*(?:,|i|oraz|lub|[–-])\s*(?:(?:§|\$|ust\.|pkt|lit\.|zd\.)\s*)?\d+[\p{L}]?(?![\p{L}\d.])|\s*(?:§|\$|ust\.|pkt|lit\.)\s*\d+[\p{L}]?(?![\p{L}\d])|\s*lit\.?\s*\p{Ll}{1,2}\)?(?:\s*(?:,|i|oraz|lub|[–-])\s*(?:lit\.?\s*)?\p{Ll}(?![\p{L}\d]))*(?![\p{L}\d]))+/u;
// A bracket, a semicolon or the end of the sentence closes a citation, not the bracket of an EU act's own name: every
// "art. 50 ust. 4 rozporządzenia (UE) 2024/1689" was cut at "rozporządzenia (UE" and stood unverified (kazusy 2026-12-31).
const CITATION_END = /(?<!\((?:UE|WE|EWG|Euratom|EU|EC|UE,\s*Euratom|WE,\s*Euratom)\s*)\)|;|\.\s+(?=\p{Lu})/u;
// "art. 79 ust. 1 tej samej ustawy o prawie autorskim": the name follows, so the words before it say nothing.
const SAME_ACT_NAMED = /^\s*(?:tej|tego|tejże|tegoż)\s+(?:sam(?:ej|ego)\s+)?(?=(?:ustawy|rozporządzenia|dyrektywy)\s+(?:z\s+dnia|o\s|\(|\d))/iu;
const ANAPHOR = /^\s*(?:tej|tejże|tego|tegoż|ww\.|wyżej\s+wymienionej|powołanej)\s+(?:ustawy|kodeksu|rozporządzenia|aktu)(?![\p{L}])/iu;
const ARTICLE_CITATION = /(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d+[\p{L}]?(?:\s*(?:§|ust\.|pkt|lit\.|zd\.)\s*[\d\p{L}]+)*/giu;

/** The act named last in `text` (the text before an anaphor), by the same reading as after an article. */
function lastActNamedIn(text: string): string | null {
  const segments = text.replace(STATUS_MARKER, "").split(ARTICLE_CITATION);
  for (const segment of segments.reverse()) {
    const act = namedActIn(segment.replace(UNIT_CHAIN_REST, ""));
    if (act && act !== OTHER_ACT_NAMED) return act;
    const codes = aliases(compactActAbbreviations(segment));
    if (codes.length === 1) return codes[0]!;
    if (codes.length > 1) return null;
  }
  return null;
}

/** The act the citation itself names right after its units, in words or as an EU act; null when it names none. */
export function actWrittenAfter(reference: DetectedLegalReference): string | null {
  const written = reference.span ?? reference.claim;
  const at = reference.lineText.indexOf(written);
  if (at < 0) return null;
  const own = reference.lineText.slice(at + written.length).replace(STATUS_MARKER, "").split(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu)[0]!.split(CITATION_END)[0]!.slice(0, 160).replace(UNIT_CHAIN_REST, "");
  const eu = euActAfter(own);
  if (eu) return euActCited(eu);
  const act = NAMED_ACT_LEAD.test(own) ? namedActIn(own) : null;
  return act && act !== OTHER_ACT_NAMED ? act : null;
}

/** The act standing right before "(art. …" or ", art. …", alone in its segment of the line. */
function actSetBefore(before: string): string | null {
  const head = before.replace(STATUS_MARKER, "").replace(/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d+[\p{L}]?(?:\s*,\s*\d+[\p{L}]?)*\s*,\s*$/u, "");
  const segment = /(?:^|[(:;*]|\s[–—-]\s)\s*([^(:;*]{2,80}?)\s*[(,]\s*$/u.exec(head)?.[1]?.trim();
  if (!segment) return null;
  const journal = /^Dz\.\s?U\.\s*(?:z\s*)?(\d{4})\s*(?:r\.\s*)?(?:nr\s*\d+\s*)?poz\.\s*(\d+)$/u.exec(segment);
  if (journal) return `DU/${journal[1]}/${Number(journal[2])}`;
  if (segment.split(/\s+/u).length === 1) {
    const codes = aliases(compactActAbbreviations(segment));
    if (codes.length === 1 && codes[0] === compactActAbbreviations(segment).trim()) return codes[0]!;
  }
  const act = namedActIn(segment);
  if (!act || act === OTHER_ACT_NAMED) return null;
  // The whole segment is the act's name: "zgodnie z KC" or "Reżim: KC" with words before it is not.
  return /^(?:\p{L}+\.)+$|^[\p{Lu}][\p{L}]*$/u.test(segment) || /^(?:praw|ustaw|kodeks|ordynacj)/iu.test(segment) ? act : null;
}

/** An act map's abbreviation: capital letters inside the word ("OchrLok", "PrBud", "UOKiK", "KOZZiD"). */
export const MAP_ACT_CODE = /^\s*((?=[\p{L}]*[a-ząćęłńóśźż])[A-ZŁŚŻŹĆ][a-ząćęłńóśźż]{0,6}[A-ZŁŚŻŹĆ][\p{L}]{0,10})(?![\p{L}\d])/u;
const OTHER_ACT_NAMED = "\u0000other";
const STATUS_MARKER = /\s*(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]/gu;

/**
 * The act named in words or as an EU act at the start of `own` (the text right after an article):
 * its CELEX or title, OTHER_ACT_NAMED for another act this resolver does not name, null for none.
 */
function namedActIn(text: string): string | null {
  // A table cell or a colon ends the act's name ("ustawy o … | ELI DU/2023/725").
  // Dotted statute abbreviations as their titles ("u.o.p.l." is "ustawy o ochronie praw lokatorów").
  // So does a bracket or a dash with a remark: "⚠️[art. 3 ust. 2 ustawy o własności lokali — WERYFIKACJA W3]"
  // (live pleading 2026-12-22); "ustawy z dnia … – Prawo o adwokaturze" goes on after its dash.
  const own = withStatuteTitles(text.split(/[|:;\]]|\s[–—]\s(?!\p{Lu}\p{Ll})/u)[0]!)
    // "art. 98 § 1 ustawy – Kodeks postępowania cywilnego" is the code, not a title "ustawy – Kodeks …"
    // no act index knows (live pleading 2026-12-22: the costs' provision came out unverified).
    .replace(/^\s*[Uu]staw\p{L}*\s+(?:z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.?\s*)?[–—-]\s*(?=Kodeks)/u, "");
  const eu = euAct(own);
  if (eu) return eu.celex;
  // An act map's abbreviation right after the article ("art. 8a OchrLok", "art. 48 PrBud"):
  // verify_legal_reference resolves it by the map's label (live contract test 2026-12-04: the
  // tenants' act written "OchrLok" was verified as KC).
  // A code named in words ("Kodeksu karnego") is its abbreviation (KK), not a title search.
  const codeWord = /^\s*(\S+)/u.exec(compactActAbbreviations(own))?.[1]?.replace(/[.,;:”"]+$/u, "");
  if (codeWord && aliases(codeWord).length === 1 && aliases(codeWord)[0] === codeWord && /^\s*kodeks/iu.test(own)) return codeWord;
  const mapCode = MAP_ACT_CODE.exec(own)?.[1];
  if (mapCode && aliases(mapCode).length === 0) return mapCode;
  // The act named in words right after the article ("art. 8 ust. 1 Prawa o adwokaturze", "art. 11
  // ustawy o zwalczaniu nieuczciwej konkurencji") goes by its title: verify_legal_reference resolves
  // a title in the act index and denies an unknown or ambiguous one (a live case skipped these).
  const named = NAMED_ACT_LEAD.exec(own)?.[1]?.split(/,|\s(?:i|oraz|lub|albo|w\s+zw\.?|w\s+związku|w\s+brzmieniu|któr\p{L}+|stanowi\p{L}*|nakład\p{L}*|przewiduj\p{L}*|obowiązuj\p{L}*|pozosta\p{L}*|stanowi\p{L}*|daje|dotycz\p{L}*|wymaga\p{L}*)(?![\p{L}])/u)[0]?.replace(/[\s.:]+$/u, "").trim();
  // "ustawy z dnia 26 maja 1982 r. – Prawo o adwokaturze" is the act "Prawo o adwokaturze";
  // "ustawy z dnia 16 kwietnia 1993 r. o zwalczaniu …" is "ustawy o zwalczaniu …".
  const title = named
    ?.replace(/^(ustaw\p{L}*)\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.?\s*(?:[–—-]\s*)?/iu, (_, word: string) => `${word} `)
    .replace(/^ustaw\p{L}*\s+(?=\p{Lu})/u, "");
  if (title && title.length >= 8) return title.split(/\s+/u).slice(0, 8).join(" ");
  return OTHER_ACT_WORDS.test(own) ? OTHER_ACT_NAMED : null;
}

/** The text after the last article of an enumeration that starts right after this article. */
function actTextAfterEnumeration(after: string): string {
  const rest = after
    .replace(STATUS_MARKER, "")
    .replace(/^(?:\s*(?:,|i|oraz|lub|albo|a także|[–-]|w\s+zw\.?\s*z|w\s+związku\s+z)?\s*art(?:ykuł\p{L}*|\.)\s*\d+[\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰]*(?:\s*(?:ust\.|§|pkt|lit\.|zd\.)\s*[\d\p{L}]+[\p{L}^¹²³⁴⁵⁶⁷⁸⁹⁰]*)*)+/iu, "");
  return rest.split(CITATION_END)[0]!.slice(0, 160);
}

// "art. 95n pkt 1 Prawa o adwokaturze i odpowiednio art. 306 KPK": an act "Prawo …" in words is
// another act, not the line's KPK (a live case verified art. 95n as KPK and marked it ⚠️).
// An act in words at the start of the text after the article; not "Dz.U.", a treaty or the Charter.
// A closing quotation mark or a bracketed note ends the name ("Kodeksu karnego” [OCR: …]").
const NAMED_ACT_LEAD = /^\s*((?:praw[aoe]?\s+\p{L}|ustaw\p{L}*\s|kodeks\p{L}*\s|ordynacj\p{L}*\s)[^;()\n„”"\[]*)/iu;

const OTHER_ACT_WORDS = /(?<![\p{L}])(?:praw[aoe]?\s+(?:o\s+\p{L}+|budowlan|bankow|upadłościow|restrukturyzacyjn|energetyczn|autorsk|wodn|geologiczn|lotnicz|pocztow|telekomunikacyjn|przedsiębiorc|ochrony\s+środowiska|zamówień|spółdzielcz|łowieck|atomow|farmaceutyczn|oświatow)\p{L}*|ustaw\p{L}*|konstytucj\p{L}*|rozporządz\p{L}*|dyrektyw\p{L}*|kodeks\p{L}*|Dz\.?\s?U\.?|traktat\p{L}*|konwencj\p{L}*|regulamin\p{L}*|statut\p{L}*|TFUE|TUE|EKPC|Karty)(?![\p{L}])/iu;

function caseSignature(
  reference: DetectedLegalReference
): string | null {
  const bare = reference.claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, "").trim();
  if (
    reference.kind !== "case" ||
    (!SUPREME_COURT.test(reference.lineText) && courtOfSignature(bare) !== "SN")
  ) {
    return null;
  }
  // "sygn. III CZP 25/11" or the bare "III CZP 25/11" (the repertory names the court).
  return reference.claim
    .match(
      CASE_SIGNATURE
    )?.[1]
    ?.trim() ?? (courtOfSignature(bare) ? bare : null);
}

export type GateIAutoVerificationPlan = {
  calls: NormalizedToolCall[];
  skipped: Array<{
    claim: string;
    reason:
      | "ALREADY_IN_LEDGER"
      | "ACT_ALIAS_AMBIGUOUS"
      | "COURT_FAMILY_AMBIGUOUS"
      | "CASE_SIGNATURE_INVALID"
      | "EXPLICIT_UNVERIFIED_MARKER"
      | "UNSUPPORTED_KIND";
  }>;
};

const MARK_RIGHT_AFTER = /^(?:\s*\([^()\n]{0,80}\))?[\s.,;:)]{0,4}⚠️?\s*\[NIEWERYFIKOWANE\]/u;

/**
 * Whether a ⚠️ [NIEWERYFIKOWANE] of the line is this reference's own. A provision's is the one right after it: the mark
 * of a figure or of a judgment in the same paragraph says nothing about the provision. Before, one such mark left every
 * provision of the paragraph unchecked, and the finished letter named art. 483, 471, 455 and 484 KC as unverified,
 * each read at the source in ten steps before (live pleading 2026-12-27).
 */
function explicitlyUnverified(reference: DetectedLegalReference): boolean {
  if (!reference.lineText.includes(EXPLICIT_UNVERIFIED_MARKER)) return false;
  if (reference.kind !== "statute" && reference.kind !== "journal") return true;
  const written = reference.span ?? reference.claim;
  // Written another way than the claim: the line's mark stays decisive, as before.
  if (!reference.lineText.includes(written)) return true;
  for (let at = reference.lineText.indexOf(written); at >= 0; at = reference.lineText.indexOf(written, at + written.length)) {
    if (MARK_RIGHT_AFTER.test(reference.lineText.slice(at + written.length))) return true;
  }
  return false;
}

/**
 * A ⚠️ [NIEWERYFIKOWANE] the model wrote at a statute is its own guess, not a
 * status: the registry decides. The marker is released so the provision is
 * verified automatically (fresh, from the thread's evidence memory or the ELI
 * copy); the final gate puts the marker back where verification fails.
 * On a line with a case citation only the provision's own is released (court records have their own rules).
 */
export function releaseModelUnverifiedMarkers(text: string): { text: string; released: number } {
  let released = 0;
  const lines = text.split(/\r?\n/u).map((line) => {
    if (!line.includes("NIEWERYFIKOWANE")) return line;
    const plain = line.replace(/⚠️?\s*\[NIEWERYFIKOWANE\]/gu, "");
    const references = detectLegalReferences(plain);
    if (!references.some((reference) => reference.kind === "statute" || reference.kind === "journal")) return line;
    if (references.some((reference) => reference.kind === "case")) {
      // Only the marks right after a provision: the judgment and the figures keep theirs.
      let kept = line;
      for (const written of new Set(references.filter((reference) => reference.kind !== "case").map((reference) => reference.span ?? reference.claim))) {
        kept = kept.replace(new RegExp(`(${written.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&")})\\s*⚠️?\\s*\\[NIEWERYFIKOWANE\\]`, "gu"), (_whole, own: string) => {
          released += 1;
          return own;
        });
      }
      return kept;
    }
    released += (line.match(/⚠️?\s*\[NIEWERYFIKOWANE\]/gu) ?? []).length;
    return plain.replace(/[ \t]{2,}/g, " ").replace(/ +([,.;:)])/g, "$1").trimEnd();
  });
  return { text: lines.join("\n"), released };
}

/**
 * The wording a line quotes ("w brzmieniu: „…”"), 20 characters or more; with an ellipsis
 * its longest uninterrupted part (the verifier checks it as a literal fragment).
 */
export function lineQuote(lineText: string): string | null {
  const quoted = /[„"“]([^„"“”]{20,600})[”"“]/u.exec(lineText)?.[1];
  return quoted ? quotedPart(quoted) : null;
}

/**
 * The provision's wording quoted with it: a quotation introduced after the reference ("art. 415
 * KC: „…”", "stanowi, że „…”", "w brzmieniu: „…”") or standing right before it („…” (art. 5 KC)).
 * Another quotation on the line (a party's letter: „wszelkich kroków prawnych”) is not the
 * provision's text; a live case checked it against art. 245 KK and marked the article unverified.
 */
export function provisionQuote(lineText: string, written: string): string | null {
  const found = new RegExp(`${written.replace(/[.*+?^$()|[\]\\{}]/gu, "\\$&")}(?![\\d\\p{L}^])`, "u").exec(lineText);
  if (!found) return null;
  const start = found.index;
  const end = start + found[0].length;
  for (const match of lineText.matchAll(/[„"“]([^„"“”]{20,600})[”"“]/gu)) {
    const quoteStart = match.index;
    const quoteEnd = quoteStart + match[0].length;
    if (quoteStart >= end) {
      const gap = lineText.slice(end, quoteStart);
      if (
        gap.length <= 120 &&
        !/(?<![\p{L}])art(?:ykuł\p{L}*|\.)\s*\d/iu.test(gap) &&
        /(?:stanowi\p{L}*|brzmi\p{L}*|brzmieni\p{L}*|któr\p{L}+\s+(?:stanowi|brzmi)\p{L}*|zgodnie\s+z\s+którym|przewiduj\p{L}*|:)[\s,]*(?:że|iż)?\s*$/iu.test(gap)
      ) return quotedPart(match[1]!);
      // "Zgodnie z art. 118 k.c. „…”": the sentence introduces the provision's wording before the
      // reference (seeded-defect measurement 2026-12-01: an outdated quote passed unchecked).
      if (
        /^[\s,]*$/u.test(gap) &&
        /(?:zgodnie\s+z|w\s+myśl|stosownie\s+do|na\s+mocy|w\s+świetle)\s*$/iu.test(lineText.slice(Math.max(0, start - 40), start))
      ) return quotedPart(match[1]!);
      return null;
    }
    if (quoteEnd <= start && /^[\s,;(–-]*$/u.test(lineText.slice(quoteEnd, start))) return quotedPart(match[1]!);
  }
  return null;
}

function quotedPart(quoted: string): string | null {
  const part = quoted
    .split(/\s*(?:…|\.\.\.|\[\.\.\.\]|\(\.\.\.\))\s*/u)
    .map((item) => item.trim())
    .sort((a, b) => b.length - a.length)[0];
  return part && part.length >= 20 ? part : null;
}

const CARRIED_CASE_QUOTE = /\[CASE-QUOTE:([a-f0-9]{20})\]/giu;

/**
 * A ruling's quotation proven in an earlier turn: the file made of the stored letter starts with an
 * empty ledger, and its head said a verified quotation was not confirmed (live pleading 2026-12-22).
 * It is compared with the ruling again. Only the very quotation the marker was made for: a changed
 * one gives another hash and stays unconfirmed.
 */
function carriedCaseQuotes(text: string, ledger: VerificationLedger): Array<{ signature: string; quote: string }> {
  const known = new Set(ledger.all().map((record) => record.evidenceHash));
  const found = new Map<string, { signature: string; quote: string }>();
  for (const line of text.split(/\r?\n/u)) {
    const hashes = new Set([...line.matchAll(CARRIED_CASE_QUOTE)].map((match) => match[1]!.toLowerCase()).filter((hash) => !known.has(hash)));
    if (!hashes.size) continue;
    const signatures = detectLegalReferences(line).filter((reference) => reference.kind === "case")
      .map((reference) => reference.claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, "").trim());
    for (const signature of new Set(signatures)) {
      for (const match of line.matchAll(/„([^„”]+)”/gu)) {
        const hash = quoteEvidenceHash(signature, match[1]!);
        if (hashes.has(hash)) found.set(hash, { signature, quote: match[1]!.trim() });
      }
    }
  }
  return [...found.values()];
}

export function planAutomaticLegalVerification(
  text: string,
  ledger: VerificationLedger,
  requestedAsOf?: string,
  // The text as written, when `text` has its act names shortened: a quotation is compared word for word.
  quotedText: string = text
): GateIAutoVerificationPlan {
  const references =
    detectLegalReferences(text);
  const readActs = conversationActs(ledger);
  const actOf = new Map(references.map((reference) => [reference, reference.kind === "journal"
    ? journalEli(reference.claim) ?? uniqueActAlias(reference)
    : reference.kind === "statute" ? uniqueActAlias(reference) : null]));
  // "art. 3 ust. 2" alone is the act the text names with it elsewhere, not another act read in the conversation.
  for (const reference of references) {
    if (reference.kind !== "statute" || actOf.get(reference)) continue;
    const named = references.find((other) => actOf.get(other) && normalizedClaim(other.claim) === normalizedClaim(reference.claim));
    actOf.set(reference, named ? actOf.get(named)! : uniqueActAlias(reference, readActs));
  }
  // "ustawy o własności lokali ujęty niezależnie od tytułu": the act another line names alone.
  const actNames = [...new Set([...actOf.values()].filter((act): act is string => /^\S+(?:\s+\S+){2,}$/u.test(act ?? "")))].sort((a, b) => a.length - b.length);
  const globalAsOf =
    requestedAsOf ??
    wholeTextAsOf(text, ledger);
  const calls:
    NormalizedToolCall[] = [];
  const skipped:
    GateIAutoVerificationPlan["skipped"] =
      [];
  const seen =
    new Set<string>();

  for (const reference of references) {
    const written = actOf.get(reference) ?? null;
    const alias = written && (actNames.find((name) => written.startsWith(`${name} `)) ?? written);
    // The same unit of two acts ("art. 3 ust. 2" of two statutes) is two provisions.
    const key =
      `${normalizedClaim(
        reference.claim
      )}|${alias ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    // Procedure applies as it stands on the day of the act, not of the event: the mark of a neighbour on the same
    // line ("art. 75–85 … (art. 505⁴ § 1 k.p.c.)") or its own old one sets it no past day. Checked for the event's
    // day, a verified provision came out unverified at the head of the finished letter (live pleading 2026-12-22).
    const procedural = PROCEDURE_CODE.test(`${reference.claim} ${alias ?? ""}`);
    const referenceAsOf =
      answerAsOf(
        procedural ? reference.lineText.replace(VERIFICATION_MARK, "") : reference.lineText,
        ledger
      ) ??
      (procedural ? requestedAsOf : globalAsOf);

    if (explicitlyUnverified(reference)) {
      skipped.push({
        claim:
          reference.claim,
        reason:
          "EXPLICIT_UNVERIFIED_MARKER"
      });
      continue;
    }

    if (
      ledgerRecordForScope(
        ledger,
        reference.claim,
        referenceAsOf
      ) ||
      caseSignatureRecord(ledger, reference)
    ) {
      skipped.push({
        claim:
          reference.claim,
        reason:
          "ALREADY_IN_LEDGER"
      });
      continue;
    }

    if (
      reference.kind ===
        "statute" ||
      reference.kind ===
        "journal"
    ) {
      // A Dz.U. reference is its own address: "Dz.U. 2023 poz. 725" is ELI DU/2023/725. Before,
      // the act came from the line, and a title "... i o zmianie Kodeksu cywilnego" sent it to KC.
      if (!alias) {
        skipped.push({
          claim:
            reference.claim,
          reason:
            "ACT_ALIAS_AMBIGUOUS"
        });
        continue;
      }

      calls.push({
        id:
          `gate-i-auto-${calls.length + 1}`,
        name:
          "verify_legal_reference",
        input: {
          // An act in words joins the claim ("art. 95n pkt 1 Prawa o adwokaturze"): the record is that
          // act's provision, not a bare article another act's line could take.
          claim:
            reference.kind === "statute" && /\s/u.test(alias) && !reference.claim.includes(alias)
              ? `${reference.claim} ${alias}`
              : reference.claim,
          kind:
            reference.kind,
          act:
            alias,
          // The provision's wording quoted on its line is checked against the ELI text: a
          // matching article number alone gave ✅ to a made-up quotation.
          ...(provisionQuote(reference.lineText, reference.span ?? reference.claim) ? { quote: provisionQuote(reference.lineText, reference.span ?? reference.claim) } : {}),
          ...(referenceAsOf
            ? {
                asOf:
                  referenceAsOf
              }
            : {})
        }
      });
      continue;
    }

    if (
      reference.kind ===
        "case"
    ) {
      if (
        !SUPREME_COURT.test(
          reference.lineText
        ) &&
        // "III CZP 12/21" without the court's name: the repertory names SN.
        courtOfSignature(reference.claim.replace(/^sygn\.?\s*(?:akt\s*)?/iu, "")) !== "SN"
      ) {
        skipped.push({
          claim:
            reference.claim,
          reason:
            "COURT_FAMILY_AMBIGUOUS"
        });
        continue;
      }
      const signature =
        caseSignature(
          reference
        );
      if (!signature) {
        skipped.push({
          claim:
            reference.claim,
          reason:
            "CASE_SIGNATURE_INVALID"
        });
        continue;
      }
      calls.push({
        id:
          `gate-i-auto-${calls.length + 1}`,
        name:
          "verify_case_reference",
        input: {
          claim:
            reference.claim,
          signature,
          courtFamily:
            "SN"
        }
      });
      continue;
    }

    // Interpretacja podatkowa: sygnatura sprawdzana w EUREKA przez aplikację.
    if (reference.kind === "interpretation") {
      calls.push({
        id: `gate-i-auto-${calls.length + 1}`,
        name: "verify_interpretation",
        input: { signature: reference.claim }
      });
      continue;
    }

    skipped.push({
      claim:
        reference.claim,
      reason:
        "UNSUPPORTED_KIND"
    });
  }

  for (const quote of carriedCaseQuotes(quotedText, ledger)) {
    calls.push({
      id: `gate-i-auto-${calls.length + 1}`,
      name: "verify_case_quote",
      input: { caseClaim: quote.signature, signature: quote.signature, quote: quote.quote, courtFamily: "SN" }
    });
  }

  return {
    calls,
    skipped
  };
}

function marker(
  record:
    VerificationRecord
): string | null {
  // Its 🟨 stands right after the citation (markUnverifiedReferences): at the end of the line it would also cover
  // another provision of that line.
  if (record.officialAnchor && !record.substituteFor) return null;
  if (
    record.status ===
      "UNVERIFIED"
  ) {
    return "⚠️ [NIEWERYFIKOWANE]";
  }

  if (
    record.status !==
      "VERIFIED" ||
    record.sourceTier ===
      "R2B" ||
    record.sourceTier ===
      "R3" ||
    !record.sourceUrl ||
    !record.fetchedAt
  ) {
    return null;
  }

  return verificationMarker(
    record
  );
}

export function applyAutomaticVerificationMarkers(
  text: string,
  ledger: VerificationLedger,
  requestedAsOf?: string,
  // Record claim -> the mark to show instead of ✅: the provision was read, but its wording
  // does not say what the answer claims (kontrola treści przepisów, session-executor).
  contentWarnings?: ReadonlyMap<string, string>
): {
  text: string;
  inserted: number;
} {
  const references =
    detectLegalReferences(text);
  const globalAsOf =
    requestedAsOf ??
    wholeTextAsOf(text, ledger);
  if (
    references.length === 0
  ) {
    return {
      text,
      inserted: 0
    };
  }

  const byLine =
    new Map<
      number,
      VerificationRecord[]
    >();

  for (const reference of references) {
    if (explicitlyUnverified(reference)) {
      continue;
    }
    const referenceAsOf =
      answerAsOf(
        reference.lineText,
        ledger
      ) ??
      globalAsOf;
    // Procedure was verified as it stands today (planAutomaticLegalVerification), not for the event's day.
    const record =
      ledgerRecordForScope(
        ledger,
        reference.claim,
        referenceAsOf
      ) ??
      (PROCEDURE_CODE.test(reference.claim) && !requestedAsOf ? ledgerRecordForScope(ledger, reference.claim, undefined) : undefined) ??
      caseSignatureRecord(ledger, reference);
    if (!record) {
      continue;
    }

    const current =
      byLine.get(
        reference.line
      ) ?? [];
    if (
      !current.some(
        (item) =>
          normalizedClaim(
            item.claim
          ) ===
          normalizedClaim(
            record.claim
          )
      )
    ) {
      current.push(record);
      byLine.set(
        reference.line,
        current
      );
    }
  }

  if (
    byLine.size === 0
  ) {
    return {
      text,
      inserted: 0
    };
  }

  let inserted = 0;
  const lines =
    text.split(/\r?\n/u)
      .map(
        (line, index) => {
          const records =
            byLine.get(
              index + 1
            );
          if (
            !records ||
            records.length === 0
          ) {
            return line;
          }

          // Dwa przepisy z tej samej strony aktu dają ten sam znacznik.
          const missingMarkers =
            [...new Set(records
              .map((record) => contentWarnings?.get(record.claim) ?? marker(record)))]
              .filter(
                (
                  value
                ): value is string =>
                  Boolean(value)
              )
              .filter(
                (value) =>
                  !line.includes(
                    value
                  )
              );

          if (
            missingMarkers.length ===
              0
          ) {
            return line;
          }
          inserted +=
            missingMarkers.length;
          // A bare ✅ the model left (its own marker, or the remainder of one stripped as
          // unbacked) goes: the ledger's marker carries it ("✅ ✅ [VER: …]", user report 2026-11-06).
          return [
            line.trimEnd().replace(/(?:\s*✅)+$/u, ""),
            ...missingMarkers
          ].join(" ");
        }
      );

  return {
    text:
      lines.join("\n"),
    inserted
  };
}
