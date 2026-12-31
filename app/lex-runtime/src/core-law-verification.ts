import { isTreatyEli, treatyArticleKept, treatyByName, treatyWithTwoNumberings } from "./treaty-names.js";
import { actText, citedSuperscripts, withSuperscripts } from "./superscripts.js";
import { amendedDivisions, articleChanges, type ArticleChange } from "./amendment-instructions.js";
import type { CoreLawIndex } from "./core-law-index.js";
import { searchStems } from "./core-law-search.js";
import { ARTICLE_LEAD } from "./legal-act-abbreviations.js";
import { articleWording, futureDate, hasPendingWording } from "./core-law-footnotes.js";
import { anchoredUrl, normalizeArticleId } from "./source-anchor.js";
import { todayWarsaw } from "./warsaw-date.js";
import { markSuperscripts } from "./amended-divisions.js";
import { amendmentMentionsArticle,
  amendmentNotRead, amendmentPartFor, transitionalProvisions } from "./temporal-source-freshness.js";
import { claimedUnitState, superscriptsAsCaret } from "./legal-source-verifier.js";
import { provisionExcerpt } from "./provision-excerpt.js";
import {
  QUOTE_CONTRADICTS_UNIT,
  QUOTE_NOT_IN_UNIT,
  inflectedPhrase,
  type VerificationKind,
  type VerificationRecord
} from "./verification-ledger.js";

/**
 * verify_legal_reference na lokalnej kopii ELI (CoreLawIndex, akty z map DR), bez sieci.
 *
 * O wyniku decyduje prawidłowość powołania, nie skrót aktu:
 * - akt rozpoznany po ELI, Dz.U., nazwie z mapy albo po treści tytułu (rdzenie słów,
 *   odporne na odmianę: "ustawy o wychowaniu w trzeźwości" = tytuł aktu);
 * - jednostka redakcyjna musi istnieć w tekście jednolitym, a podany cytat musi się w niej
 *   znajdować; wtedy VERIFIED ze wskazaniem ELI i daty kopii, inaczej UNVERIFIED;
 * - odmowa tylko wtedy, gdy kopia nie może być prawidłowa: znane nowelizacje po tekście
 *   jednolitym, akt nieobowiązujący, stan historyczny albo brak tekstu.
 */

export type CoreLawVerificationIndex = Pick<
  CoreLawIndex,
  "resolve" | "summary" | "summaries" | "currentRecord"
> &
  // Amendments after the t.j. are documents of the copy: their text decides per provision.
  Partial<Pick<CoreLawIndex, "record">> &
  // Sprawdzenie w ELI przy użyciu kopii (CoreLawIndex); bez niego kopia bez kontroli na żywo.
  Partial<Pick<CoreLawIndex, "confirmCurrent">>;

// Why the copy does not stand for a provision in time: the amendments that touch it (or whose
// impact is unknown) with their dates, and their transitional provisions from the amendment texts
// in the copy. Offline this is all the model gets, so the answer can name the change and its date.
export type CoreLawTemporalDetails = {
  amendments: Array<{ eli: string; title: string | null; from?: string; promulgation?: string | null }>;
  transitionalProvisions: Array<{ eli: string; text: string }>;
  // The amendments' own points for the article (a new wording, units changed, a repeal).
  articleChanges?: Array<ArticleChange & { eli: string }>;
};

export type CoreLawVerificationOutcome =
  | {
      decision: "DENY";
      reason: string;
      temporal?: CoreLawTemporalDetails;
    }
  | {
      decision: "RECORD";
      record: VerificationRecord;
      act: {
        eli: string;
        currentEli: string;
        title: string;
        resolvedBy: "REFERENCE" | "TITLE";
        relationsCheckedAt: string | null;
        // Amendments after the t.j. read and found not to touch the provision.
        amendmentsChecked: string[];
      };
    };

// Nazwa podana przez model musi być w >= 75% pokryta rdzeniami tytułu aktu.
const TITLE_MATCH_MIN = 0.75;

function articleToken(claim: string): string | null {
  // Every way to write the number ("art. 6b[5]", "art. 151^9a", "Art. 190A") -> the copy's key ("6b⁵", "151⁹a", "190a").
  const token = new RegExp(`${ARTICLE_LEAD}(\\d+[a-ząćęłńóśźż]*(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]+[a-z]*)?)`, "iu").exec(citedSuperscripts(claim))?.[1];
  return token ? normalizeArticleId(token) : null;
}

function journalMatches(claim: string, elis: string[]): boolean {
  const year = /\b(19\d{2}|20\d{2})\b/u.exec(claim)?.[1];
  const position = /\bpoz\.?\s*(\d+)\b/iu.exec(claim)?.[1];
  if (!year || !position) return false;
  return elis.includes(`DU/${year}/${Number(position)}`);
}

/** "art. 3851 KC" copied from a text that lost its superscripts: the act has art. 385¹. */
function lostSuperscript(article: string | null, articles: Readonly<Record<string, unknown>>): string {
  if (!article || !/^\d{2,5}[a-z]?$/u.test(article)) return "";
  const meant = Object.keys(articles).filter((id) => /[⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(id) && id.normalize("NFKC") === article);
  return meant.length ? ` Akt ma art. ${meant.join(", art. ")}: w powołaniu mógł zginąć indeks górny.` : "";
}

function comparable(value: string): string {
  return withSuperscripts(value)
    .normalize("NFKC")
    .toLocaleLowerCase("pl")
    .replace(/[„”"«»]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function titleStems(value: string): Set<string> {
  return new Set(
    searchStems(
      value.replace(/\b(?:z\s+dnia\s+)?\d{1,2}\s+\S+\s+\d{4}\s*r?\.?/giu, " ")
    ).filter((stem) => !/^\d+$/.test(stem) && stem !== "dnia")
  );
}

// Odmiana skraca albo zmienia końcówkę ("karny"/"karnego" -> "karny"/"karneg"): wspólny
// przedrostek >= 4 liter, najwyżej jedna litera krócej niż krótszy rdzeń.
function stemsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common += 1;
  return common >= 4 && common >= Math.min(a.length, b.length) - 1;
}

/**
 * Akt po treści nazwy (odporne na odmianę): pokrycie rdzeni nazwy z zapytania przez tytuł,
 * remis rozstrzyga pokrycie tytułu ("kodeks karny" -> KK, nie KKS); bez jednoznaczności null.
 */
/**
 * Whether the act named by an abbreviation, a map label or a title holds the article of the claim,
 * in the local copy of its t.j.; null when the act or its text is not in the copy.
 */
export function articleInAct(
  index: Pick<CoreLawIndex, "summaries" | "resolve" | "currentRecord">,
  act: string,
  claim: string
): { eli: string; has: boolean } | null {
  const eli = /^(?:DU|MP)\/\d{4}\/\d+$/u.test(act) ? act : index.resolve(act)?.eli ?? resolveActByTitle(index, act);
  if (!eli) return null;
  const record = index.currentRecord(eli);
  const article = articleToken(claim);
  if (!record || !article || Object.keys(record.articles).length === 0) return null;
  return { eli, has: record.articles[article] !== undefined };
}

export function resolveActByTitle(
  index: Pick<CoreLawIndex, "summaries"> & Partial<Pick<CoreLawIndex, "resolve">>,
  act: string
): string | null {
  // One promulgation with two numberings (UN Charter, ICJ Statute): "art. 38" could be read in the other one.
  if (treatyWithTwoNumberings(act)) return null;
  const treaty = treatyByName(act);
  if (treaty) return index.summaries().some((summary) => summary.eli === treaty.eli) ? treaty.eli : null;
  const whole = resolveTitleOnce(index, act);
  if (whole) return whole;
  // The words of the sentence after the act's name ("ustawy o ochronie praw lokatorów mówi o zwrocie",
  // live contract test 2026-12-03: 6 provisions stayed ⚠️ though held in the copy): the longest start
  // of the title, at least three words, that names one act.
  const words = act.trim().split(/\s+/u);
  for (let length = words.length - 1; length >= 2; length -= 1) {
    const start = words.slice(0, length).join(" ");
    // Three meaningful words at least: "ustawy o ochronie" alone names no one act.
    if ([...titleStems(start)].filter((stem) => !/^(?:ustaw|kodeks|rozporz)/u.test(stem)).length < 3) {
      // A shorter start only as an act's whole name in the map ("Prawa o adwokaturze odsyła do KPK"
      // is "Prawo o adwokaturze"): the gazetteer's longest match, as citation linkers resolve names.
      const eli = exactLabelAct(index, start);
      if (eli) return eli;
      continue;
    }
    // The map's own label first (the act's current t.j.), then the titles.
    const eli = index.resolve?.(start)?.eli ?? resolveTitleOnce(index, start);
    if (eli) return eli;
  }
  return null;
}

/**
 * The act's name without the words of the sentence after it ("ustawy o ochronie praw lokatorów kaucja podlega
 * zwrotowi"): up to the first word the act's own title does not have. A record kept under the longer name stood next
 * to the one of the short name as another provision, and a verified article was shown ⚠️ (live pleading 2026-12-29).
 */
export function actNameOnly(index: Pick<CoreLawIndex, "summaries"> & Partial<Pick<CoreLawIndex, "resolve">>, act: string): string {
  const words = act.trim().split(/\s+/u);
  if (words.length < 4) return act;
  const eli = resolveActByTitle(index, act);
  const title = eli ? index.summaries().find((summary) => summary.eli === eli)?.title : undefined;
  if (!title) return act;
  const known = [...titleStems(title)];
  let end = words.length;
  for (let at = 1; at < words.length; at += 1) {
    const stems = [...titleStems(words[at]!)];
    if (stems.length && !stems.every((stem) => known.some((other) => stemsMatch(stem, other)))) { end = at; break; }
  }
  // "i", "w", "z" left at the cut belong to the sentence.
  while (end < words.length && end > 1 && words[end - 1]!.length <= 2) end -= 1;
  const name = words.slice(0, end).join(" ");
  return end < words.length && resolveActByTitle(index, name) === eli ? name : act;
}

/** The one act whose map label is exactly these words (inflection aside), at least two of them. */
function exactLabelAct(index: Pick<CoreLawIndex, "summaries">, name: string): string | null {
  const wanted = [...titleStems(name)];
  if (wanted.length < 2) return null;
  const same = (label: string) => {
    const stems = [...titleStems(label.replace(/^\S+\s+[—–-]\s+/u, ""))];
    return stems.length === wanted.length && wanted.every((stem) => stems.some((other) => stemsMatch(stem, other)));
  };
  const found = new Set(index.summaries().filter((summary) => summary.articleCount > 0 && (summary.labels ?? []).some(same)).map((summary) => summary.eli));
  return found.size === 1 ? [...found][0]! : null;
}

function resolveTitleOnce(
  index: Pick<CoreLawIndex, "summaries">,
  act: string
): string | null {
  act = act.replace(NUMERIC_DAY, (whole, day: string, month: string, year: string) => (MONTHS[Number(month) - 1] ? ` z dnia ${Number(day)} ${MONTHS[Number(month) - 1]} ${year} r.` : whole));
  // A statute named by its day alone ("art. 5 ustawy z 13.04.2018 r."): the one passed that day, never the shortest
  // title that holds the word "ustawa" (live 2026-12-29: confirmed in Prawo o stowarzyszeniach).
  if (KIND_ONLY.test(act.replace(PASSED_ON, " ").trim())) {
    const day = PASSED_ON.exec(act)?.[1]?.replace(/\s+/gu, " ").toLocaleLowerCase("pl");
    const kind = actKind(act);
    const same = day ? index.summaries().filter((summary) => summary.title && summary.articleCount > 0 && actKind(summary.title) === kind && !/^obwieszczenie/iu.test(summary.title) && PASSED_ON.exec(summary.title)?.[1]?.replace(/\s+/gu, " ").toLocaleLowerCase("pl") === day) : [];
    return same.length === 1 ? same[0]!.eli : null;
  }
  // The day a statute was passed is in no title of its consolidated text: without it the name matches better.
  const passed = PASSED_ON.exec(act)?.[1]?.replace(/\s+/gu, " ").toLocaleLowerCase("pl") ?? null;
  if (passed) {
    const undated = matchTitle(index, act.replace(PASSED_ON, " "), passed);
    if (undated) return undated;
  }
  return matchTitle(index, act, passed);
}

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const NUMERIC_DAY = /\s+z\s+(?:dnia\s+)?(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?:\s*r(?:\.|oku)?(?![\p{L}]))?/iu;
const KIND_ONLY = /^(?:ustaw|rozporządzeni)\p{L}*[\s.,]*$/iu;
const PASSED_ON = /\s+z\s+(?:dnia\s+)?(\d{1,2}\s+\p{L}+\s+\d{4})\s*r(?:\.|oku)?(?=\s|$)/iu;

/** What kind of act a name or a title says it is; null when it says neither ("Prawo budowlane"). */
function actKind(text: string): "STATUTE" | "REGULATION" | null {
  const start = text.trim().replace(/^obwieszczenie\s.*?jednolitego\s+tekstu\s+/isu, "");
  if (/^rozporządz/iu.test(start)) return "REGULATION";
  return /^(?:ustaw|kodeks|ordynacj)/iu.test(start) ? "STATUTE" : null;
}

/** The acts of the maps and consolidated texts first; one without a consolidated text when none of them is named. */
function matchTitle(index: Pick<CoreLawIndex, "summaries">, act: string, passed: string | null): string | null {
  const all = index.summaries();
  const first = matchAmong(all.filter((summary) => !summary.plain), act, passed);
  if (first?.eli && first.query === 1) return first.eli;
  const plain = matchAmong(all.filter((summary) => summary.plain), act, passed);
  if (plain && (!first || plain.query > first.query)) return plain.eli;
  return first?.eli ?? null;
}

function matchAmong(
  summaries: ReturnType<CoreLawIndex["summaries"]>,
  act: string,
  passed: string | null
): { eli: string | null; query: number } | null {
  const wanted = titleStems(act);
  if (wanted.size === 0) return null;
  const kind = actKind(act);
  // An amending act ("o zmianie ustawy o podatku od towarów i usług") holds the words of the act it
  // amends: it is the answer only when the amendment is what is named.
  const amending = /zmian/iu.test(act);
  // "Przepisy wprowadzające ustawę - Kodeks wyborczy" holds the code's whole name and is shorter than the title of its
  // consolidated text: "Kodeksu wyborczego" named it instead of the code (own case set 2026-12-31).
  const named = /^\s*(?:ustaw\p{L}*\s*[–—-]?\s*)?(kodeks|praw(?:o|a|u|em)(?![\p{L}])|ordynacj)/iu.exec(act)?.[1]?.toLocaleLowerCase("pl");
  const lead = !named ? null : named === "kodeks" ? /(?<![\p{L}])kodeks/iu : named === "ordynacj" ? /(?<![\p{L}])ordynacj/iu : /(?<![\p{L}])praw(?:o|a|ie|em|ach)(?![\p{L}])/iu;
  const introducing = /wprowadzając/iu.test(act);
  const scored = summaries
    .filter((summary) => summary.title && summary.articleCount > 0)
    // "ustawa o podatku od towarów i usług" is not the regulation "w sprawie obniżonych stawek podatku od towarów i
    // usług", which holds the same words (contract run 2026-12-27: art. 106na looked for in the regulation).
    .filter((summary) => {
      const other = kind ? actKind(summary.title!) : null;
      return !other || other === kind;
    })
    // A statute of another day is another statute.
    .filter((summary) => {
      const own = passed && /^ustawa\s/iu.test(summary.title!) ? PASSED_ON.exec(summary.title!)?.[1]?.replace(/\s+/gu, " ").toLocaleLowerCase("pl") : null;
      return !own || own === passed;
    })
    // "zmieniająca ustawę o zmianie ustawy - Kodeks karny" is an amending act too: "Kodeksu karnego"
    // resolved to DU/2025/1844 and art. 190a "was not" in it (2026-12-04).
    .filter((summary) => amending || !/^\s*\S+\s+z\s+dnia\s+.{1,40}?\d{4}\s*r\.\s*(?:o\s+zmianie|zmieniając\p{L}*)(?![\p{L}])/iu.test(summary.title!))
    // A code is a code and a "Prawo …" says so in its title: "Kodeksu wyborczego" named "ustawa o bezpośrednim wyborze
    // wójta", whose words have the same stem (own case set 2026-12-31).
    .filter((summary) => !lead || lead.test(summary.title!))
    .filter((summary) => introducing || !/(?<![\p{L}])przepisy\s+wprowadzając/iu.test(summary.title!))
    .map((summary) => {
      const title = titleStems(summary.title!);
      const shared = [...wanted].filter((stem) =>
        [...title].some((candidate) => stemsMatch(stem, candidate))
      ).length;
      return {
        eli: summary.eli,
        query: shared / wanted.size,
        title: title.size ? shared / title.size : 0
      };
    })
    .filter((item) => item.query >= TITLE_MATCH_MIN)
    .sort((a, b) => b.query - a.query || b.title - a.title);
  const [best, second] = scored;
  if (!best) return null;
  if (second && second.query === best.query && second.title === best.title) return { eli: null, query: best.query };
  return { eli: best.eli, query: best.query };
}

/**
 * Whether the amendments published after the t.j. touch the article: their text in the copy is
 * searched for the article ("w art. 484 § 2", "art. 480–485"). OCR text, a missing amendment
 * text or an article the search cannot read leave the impact unknown.
 */
export function postConsolidationImpact(
  index: Pick<CoreLawVerificationIndex, "record">,
  amendments: string[],
  article: string | null,
  actTitle?: string,
  /** The consolidated text itself: its headings say which division the article stands in. */
  actText?: string
):
  | { status: "UNAFFECTED"; checked: string[] }
  | { status: "AFFECTED" | "UNKNOWN"; reason: string; amendments: string[]; articleChanges?: Array<ArticleChange & { eli: string }> } {
  if (!article || !index.record) {
    return { status: "UNKNOWN", reason: "TEMPORAL_POST_TJ_AMENDMENTS", amendments };
  }
  const affected: string[] = [];
  const unknown: string[] = [];
  const changes: Array<ArticleChange & { eli: string }> = [];
  for (const eli of amendments) {
    const record = index.record(eli);
    const body =
      record && record.textSource !== "ocr" && record.textSource !== "none"
        ? record.text ?? record.articleOrder.map((unit) => `Art. ${unit}. ${record.articles[unit] ?? ""}`).join("\n")
        : "";
    const part = body.trim() && !amendmentNotRead(body) ? markSuperscripts(amendmentPartFor(body, actTitle)) : "";
    let touches = part ? amendmentMentionsArticle(part, article) : null;
    // Its own points for the article; none when it names the article only inside a new wording.
    const own = touches === true ? articleChanges(part, article) : null;
    if (own?.length === 0) touches = false;
    // A division repealed or given anew names no article: the article's own place decides.
    const divisions = part ? amendedDivisions(part, article, actText ?? "") : { changes: [], unknown: false };
    // No unit names the act among several: the division may be another act's.
    if (divisions.changes.length && severalActs(part, actTitle)) divisions.unknown = Boolean(divisions.changes.splice(0));
    if (divisions.changes.length) {
      affected.push(eli);
      for (const change of [...(own ?? []), ...divisions.changes]) changes.push({ eli, ...change });
      continue;
    }
    if (divisions.unknown && touches === false) touches = null;
    if (touches === true) {
      affected.push(eli);
      for (const change of own ?? []) changes.push({ eli, ...change });
    } else if (touches === null) unknown.push(eli);
  }
  if (affected.length) return { status: "AFFECTED", reason: "TEMPORAL_POST_TJ_AMENDMENT_TOUCHES_ARTICLE", amendments: affected, ...(changes.length ? { articleChanges: changes } : {}) };
  if (unknown.length) return { status: "UNKNOWN", reason: "TEMPORAL_POST_TJ_AMENDMENT_IMPACT_UNKNOWN", amendments: unknown };
  return { status: "UNAFFECTED", checked: amendments };
}

/** The part is the whole text of an act amending several others: no unit of it was found to name the given one. */
function severalActs(part: string, actTitle: string | undefined): boolean {
  const units = part.match(/^\s*art\.\s*\d+[a-z]*\.\s+w\s+ustawie\b/gimu) ?? [];
  return units.length > 1 && amendmentPartFor(part, actTitle) === part;
}

function temporalDetails(
  index: Pick<CoreLawVerificationIndex, "record">,
  amendments: Array<{ eli: string; title: string | null; from?: string; promulgation?: string | null }>
): CoreLawTemporalDetails {
  const transitional: Array<{ eli: string; text: string }> = [];
  for (const amendment of amendments) {
    const record = index.record?.(amendment.eli);
    const body =
      record && record.textSource !== "ocr" && record.textSource !== "none"
        ? record.text || record.articleOrder.map((unit) => `Art. ${unit}. ${record.articles[unit] ?? ""}`).join("\n")
        : "";
    if (body.trim()) for (const text of transitionalProvisions(body)) transitional.push({ eli: amendment.eli, text });
  }
  return { amendments, transitionalProvisions: transitional.slice(0, 6) };
}

const REPEALED_ARTICLE = /^Art\.?\s*[^\s.]+\s*\.?\s*\((?:uchylony|uchylona|uchylone|skreślony|pominięty)\)/iu;

export function verifyFromCoreLaw(args: {
  index: CoreLawVerificationIndex;
  claim: string;
  kind: VerificationKind;
  act: string;
  quote?: string;
  asOf?: string;
  toolCallId: string;
  now?: number;
}): CoreLawVerificationOutcome {
  if (args.asOf) {
    return { decision: "DENY", reason: "CORE_LAW_CURRENT_STATE_ONLY" };
  }
  const byReference = args.index.resolve(args.act)?.eli ?? null;
  const eli = byReference ?? resolveActByTitle(args.index, args.act);
  if (!eli) return { decision: "DENY", reason: "UNKNOWN_LEGAL_ACT" };
  // The promulgated text numbers this article otherwise than it is cited today (the ECHR after Protocol No. 11).
  if (args.kind === "statute" && !treatyArticleKept(eli, args.claim)) return { decision: "DENY", reason: "CORE_LAW_TREATY_TEXT_REPLACED" };
  const summary = args.index.summary(eli);
  if (!summary) return { decision: "DENY", reason: "CORE_LAW_ACT_NOT_IN_MAP" };
  const record = args.index.currentRecord(eli);
  if (!record || record.articleOrder.length === 0) {
    return { decision: "DENY", reason: "CORE_LAW_TEXT_UNAVAILABLE" };
  }
  // Amendments after the t.j.: the copy's wording stands for a provision none of them touches
  // (the same rule as in ELI, temporal-source-freshness.ts); a touched provision, or one whose
  // amendment cannot be read with certainty, is not verified from the copy.
  let amendmentsChecked: string[] = [];
  if (summary.amendmentsAfter.length > 0) {
    const impact = postConsolidationImpact(args.index, summary.amendmentsAfter.map((item) => item.eli), args.kind === "statute" ? articleToken(args.claim) : null, summary.title ?? undefined, record.text);
    if (impact.status !== "UNAFFECTED") {
      const touched = new Set(impact.amendments);
      return {
        decision: "DENY",
        reason: impact.reason,
        temporal: {
          ...temporalDetails(args.index, summary.amendmentsAfter.filter((item) => touched.has(item.eli))),
          ...(impact.status === "AFFECTED" && impact.articleChanges ? { articleChanges: impact.articleChanges } : {})
        }
      };
    }
    amendmentsChecked = impact.checked;
  }
  // Tekst z OCR skanu może mieć błędy odczytu: nie jest podstawą VERIFIED.
  // An act ELI holds only as a scan (an agreement, a statute without a consolidated text): no other official text can
  // confirm it, so an article found in the reading gets 🟨, never ✅ (see scanAnchor below).
  const scanOnly = record.textSource === "ocr" && args.kind === "statute" && (Boolean(summary.plain) || isTreatyEli(eli));
  if (record.textSource === "ocr" && !scanOnly) {
    return { decision: "DENY", reason: "CORE_LAW_OCR_TEXT" };
  }
  // A newer t.j. or new amendments were found but not applied yet
  // (automatic updates off): the copy is not the current wording.
  if (summary.pendingConsolidated || summary.pendingAmendments.length > 0) {
    return { decision: "DENY", reason: "TEMPORAL_UPDATE_PENDING" };
  }
  if (
    record.status &&
    !record.status.toLocaleLowerCase("pl").includes("obowiązując")
  ) {
    return { decision: "DENY", reason: "TEMPORAL_ACT_NOT_IN_FORCE" };
  }
  // T.j. zawiera zmiany w vacatio legis (KP t.j. 2026/1245 ze zmianą od 5.11.2026). Zmiana
  // objęta t.j., a jeszcze nieobowiązująca, ma przy jednostce odnośnik z datą („wejdzie w życie
  // z dniem …”, dwa brzmienia): odmowa dotyczy tylko takich artykułów. Bez odnośników w kopii
  // (HTML, starsza kopia) albo gdy żaden odnośnik nie zapowiada zmiany — odmowa dla całego aktu.
  if (args.kind === "statute" && summary.notYetInForce.length > 0) {
    const today = todayWarsaw(args.now ?? Date.now());
    const article = articleToken(args.claim);
    const notes = record.footnotes;
    const announced =
      notes !== undefined &&
      Object.values(notes).some((note) => {
        const from = futureDate(note);
        return from !== null && from > today;
      });
    const known = Boolean(article) && record.articles[article!] !== undefined;
    // The article carries a wording that is not in force yet: never from the copy.
    if (known && notes && hasPendingWording(record.markedArticles?.[article!] ?? record.articles[article!]!, notes, today)) {
      return { decision: "DENY", reason: "TEMPORAL_NOT_YET_IN_FORCE", temporal: temporalDetails(args.index, summary.notYetInForce) };
    }
    // An article the act does not have (u.k.k. art. 36a cited as KC): no wording to be pending;
    // the lookup below says the unit is not in the text, so the model sees the wrong act.
    const missing = Boolean(article) && !known;
    if (!missing && (!notes || !announced || !known)) {
      // No dated footnotes to tell the articles apart: the amending acts in vacatio legis are
      // read as the amendments after the t.j. are (KC t.j. 2026/795 with the CEIDG act from
      // 2028: art. 481 is not touched by it, so its copy wording is the one in force).
      const impact = known
        ? postConsolidationImpact(args.index, summary.notYetInForce.map((item) => item.eli), article, summary.title ?? undefined, record.text)
        : null;
      if (impact?.status !== "UNAFFECTED") {
        const touched = impact ? new Set(impact.amendments) : null;
        return {
          decision: "DENY",
          reason: "TEMPORAL_NOT_YET_IN_FORCE",
          temporal: temporalDetails(args.index, summary.notYetInForce.filter((item) => !touched || touched.has(item.eli)))
        };
      }
    }
  }

  let evidence: string | undefined;
  let anchor: string | undefined;
  let failure = "";
  if (args.kind === "statute") {
    const article = articleToken(args.claim);
    anchor = article ? record.articleAnchors?.[article] : undefined;
    evidence = article ? record.articles[article] : undefined;
    // Artykuł z kilkoma brzmieniami: dowodem jest brzmienie obowiązujące w dniu weryfikacji.
    let pending: Array<{ from: string | null; text: string }> = [];
    if (article && record.footnotes && record.markedArticles?.[article]) {
      const wording = articleWording(record.markedArticles[article]!, record.footnotes, todayWarsaw(args.now ?? Date.now()));
      if (!wording.unresolved) evidence = wording.text;
      pending = wording.pending;
    }
    // Jak w odczycie ELI (legal-source-verifier): artykuł uchylony i jednostka, której artykuł nie
    // ma, nie są VERIFIED. Test 500 na żywo: „art. 4 pkt 3 KC” VERIFIED z dowodem „Art. 4. (uchylony)”.
    if (evidence && REPEALED_ARTICLE.test(evidence.trim())) {
      evidence = undefined;
      failure = "Przepis jest w aktualnym tekście jednolitym uchylony.";
    } else if (evidence) {
      const unit = claimedUnitState(args.claim, evidence, pending);
      const problem =
        unit.state === "REPEALED"
          ? "Ta jednostka jest w aktualnym tekście jednolitym uchylona."
          : unit.state === "MISSING"
            ? "Artykuł w aktualnym tekście jednolitym nie ma tej jednostki."
            : unit.state === "PENDING"
              ? `Ta jednostka jeszcze nie obowiązuje: tekst jednolity drukuje ją z wejściem w życie${unit.from ? ` z dniem ${unit.from}` : " w późniejszym terminie"}.`
              : null;
      if (problem) {
        evidence = undefined;
        failure = problem;
      }
    }
    // Zgubiony nagłówek przy wyciąganiu z PDF: ten artykuł może zawierać tekst następnego.
    if (article && record.extractionCheck?.suspectArticles.includes(article)) {
      return { decision: "DENY", reason: "CORE_LAW_EXTRACTION_SUSPECT" };
    }
    if (!evidence) {
      failure ||= `Tekst jednolity ELI nie zawiera wskazanej jednostki redakcyjnej.${lostSuperscript(article, record.articles)}`;
    } else if (
      args.quote?.trim() &&
      !comparable(evidence).includes(comparable(args.quote)) &&
      !inflectedPhrase(args.quote, evidence)
    ) {
      // A quote with the provision's own words and numbers in another order ("od 2 do 15 lat"
      // for "od lat 2 do 15") is a paraphrase: QUOTE_NOT_IN_UNIT, which does not undo the
      // provision's verification. Other words or numbers ("od 2 do 12 lat") contradict the text.
      const words = (value: string) => comparable(value).match(/[\p{L}\p{N}]+/gu) ?? [];
      const textWords = new Set(words(evidence));
      evidence = undefined;
      failure = words(args.quote).every((word) => textWords.has(word)) ? QUOTE_NOT_IN_UNIT : QUOTE_CONTRADICTS_UNIT;
    }
  } else if (args.kind === "journal") {
    evidence = journalMatches(args.claim, [summary.eli, record.eli])
      ? record.title
      : undefined;
    if (!evidence) failure = "Numer Dz.U. nie odpowiada rozpoznanemu aktowi.";
  } else {
    return { decision: "DENY", reason: "CORE_LAW_UNSUPPORTED_KIND" };
  }

  const now = args.now ?? Date.now();
  const base = {
    claim: args.claim,
    kind: args.kind,
    sourceUrl: record.sourceUrl,
    sourceTier: "R1" as const,
    toolCallId: args.toolCallId,
    verificationMethod: "file_read" as const,
    sourceFormat: record.textSource === "pdf" ? "PDF" as const : "TEXT" as const,
    temporalMode: "CURRENT" as const,
    currentEli: record.eli
  };

  // Brzmienie na dzień pobrania kopii z ELI; ostatnie sprawdzenie relacji, jeśli było późniejsze.
  const checkedAt =
    summary.relationsCheckedAt &&
    Date.parse(summary.relationsCheckedAt) > Date.parse(record.fetchedAt)
      ? summary.relationsCheckedAt
      : record.fetchedAt;

  // Raz odczytany z ELI przepis pozostaje zweryfikowany z datą ostatniego sprawdzenia, także gdy ELI od dawna nie
  // odpowiada (użytkownik, 2026-12-30). Odbiera to dopiero znana zmiana aktu (nowy t.j., nowelizacja: wyżej), nie upływ czasu.
  if (evidence && Number.isNaN(Date.parse(checkedAt))) {
    return { decision: "DENY", reason: "TEMPORAL_COPY_STALE" };
  }

  const sourceAnchorUrl = anchoredUrl(record.sourceUrl, anchor);
  // A misread scan may lose a unit or a word: what is not found in it is no proof against the citation.
  if (scanOnly && !evidence) return { decision: "DENY", reason: "CORE_LAW_OCR_TEXT" };
  const verificationRecord: VerificationRecord = scanOnly
    ? {
        ...base,
        status: "UNVERIFIED",
        officialAnchor: true,
        ...(sourceAnchorUrl ? { sourceAnchorUrl } : {}),
        fetchedAt: record.fetchedAt,
        evidence: provisionExcerpt(actText(evidence!, record.footnotes, record.articles), args.claim, superscriptsAsCaret(args.claim), 4_000)
      }
    : evidence
    ? {
        ...base,
        status: "VERIFIED",
        ...(sourceAnchorUrl ? { sourceAnchorUrl } : {}),
        fetchedAt: record.fetchedAt,
        retrieval: "RAG",
        temporalFreshnessStatus: "CURRENT",
        freshnessCheckedAt: checkedAt,
        // comparable text above is the whole article; the model gets the unit it asked about.
        evidence: provisionExcerpt(actText(evidence, record.footnotes, record.articles), args.claim, superscriptsAsCaret(args.claim), 4_000)
      }
    : {
        ...base,
        status: "UNVERIFIED",
        fetchedAt: new Date(now).toISOString(),
        evidence: failure
      };

  return {
    decision: "RECORD",
    record: verificationRecord,
    act: {
      eli: summary.eli,
      currentEli: record.eli,
      title: record.title,
      resolvedBy: byReference ? "REFERENCE" : "TITLE",
      relationsCheckedAt: summary.relationsCheckedAt,
      amendmentsChecked
    }
  };
}
