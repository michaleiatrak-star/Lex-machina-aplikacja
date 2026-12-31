// What an amending act in force does to one article of the amended act, read from its own text
// (user, 2026-11-17: the t.j. may still be the same while an amendment already changed the
// article; the amendment must be read and its wording applied, not only flagged). The amending
// part is split into its points ("1) art. 12 otrzymuje brzmienie: „…”;", "2) w art. 13: a) § 1 …"),
// quote-aware so the points of a quoted new wording are not taken for the act's own points.

import { articlePlaces, divisionChanges, divisionHolds } from "./amended-divisions.js";
import { amendmentMentionsArticle } from "./temporal-source-freshness.js";

export type ArticleChangeKind = "REPLACED" | "CHANGED" | "REPEALED";

export type ArticleChange = {
  kind: ArticleChangeKind;
  // The amendment's point for the article, verbatim (the cased text, line breaks joined).
  instruction: string;
  // REPLACED: the article's whole new wording, as the amendment gives it.
  wording?: string;
  // Word substitutions the point makes ("wyrazy „a” zastępuje się wyrazami „b”").
  substitutions?: Array<{ from: string; to: string }>;
};

/** The amending act's text on one line: hyphenated line breaks joined, Dz.U. page headers out. */
export function amendmentTextLine(text: string): string {
  return text
    .replace(/Dziennik Ustaw\s+[–—-]\s*\d+\s*[–—-]\s+Poz\.\s*\d+/gu, " ")
    .replace(/(\p{Ll})-\s*\n\s*(\p{Ll})/gu, "$1$2")
    .replace(/\s+/gu, " ")
    .trim();
}

// Top-level points of a part: "1) …; 2) …" outside quotes. Quotes nest („ … » … « … ”), and
// a quoted wording has points of its own.
function topLevelPoints(part: string): string[] | null {
  const points: string[] = [];
  let depth = 0;
  let start = -1;
  let end = part.length;
  for (let at = 0; at < part.length; at++) {
    const char = part[at]!;
    if (char === "„" || char === "»") depth++;
    else if ((char === "”" || char === "«") && depth > 0) depth--;
    else if (depth === 0) {
      const rest = part.slice(at, at + 12);
      // The next unit of the amending act ("Art. 2. Ustawa wchodzi w życie …") ends the points.
      if (start >= 0 && /^Art\.\s*\d+[a-z]*\.\s/u.test(rest) && /\s$/u.test(part.slice(0, at))) {
        end = at;
        break;
      }
      if (/^\d+[a-z]*\)\s/u.test(rest) && (at === 0 || /[:;]\s*$/u.test(part.slice(Math.max(0, at - 3), at)))) {
        if (start >= 0) points.push(part.slice(start, at).trim());
        start = at;
      }
    }
  }
  if (depth !== 0) return null;
  if (start >= 0) points.push(part.slice(start, end).trim());
  return points;
}

// A single-change unit ends where the amending act's next unit begins outside quotes ("… „…”.
// Art. 2. Ustawa wchodzi w życie …").
function untilNextUnit(text: string): string {
  let depth = 0;
  for (let at = 1; at < text.length; at++) {
    const char = text[at]!;
    if (char === "„" || char === "»") depth++;
    else if ((char === "”" || char === "«") && depth > 0) depth--;
    else if (depth === 0 && /\s/u.test(text[at - 1]!) && /^Art\.\s*\d+[a-z]*\.\s/u.test(text.slice(at, at + 12))) return text.slice(0, at).trim();
  }
  return text;
}

// The point's own words, its quoted wordings out: they name other articles ("o której mowa w art. 8").
const head = (point: string) => point.replace(/„[^]*?”/gu, "„…”");

// "647^1" also as the PDF prints it without the superscript ("6471").
const articleRe = (article: string) => article.replace(/\^/gu, "\\^?");

const TREATY_ARTICLE = /(?<!\p{L})artyku\p{L}*\s+\d/iu;
// Words before "artykuł N" that only refer to it.
const REFERS_TO = /(?:zgodnie\s+z|(?:określon|wskazan|opisan|wymienion|przewidzian)\p{L}*\s+w|mowa\s+w|stosowani\p{L}*|w\s+rozumieniu)\s*$/iu;
/**
 * Amendments to a treaty have no points of a Polish amending act ("Uchyla się artykuł 5 ust. 2. Następującą treść dodaje
 * się po artykule 8"). The article is untouched only when every place naming it merely refers to it; any other place
 * leaves the change uncertain.
 */
function treatyArticleOnlyCited(line: string, article: string): boolean {
  const groups = [...line.matchAll(/(?<!\p{L})art(?:yku\p{L}*|\.)\s*\d+[^;:.()\p{Lu}]{0,60}/giu)];
  return groups.every((group) => amendmentMentionsArticle(group[0].toLocaleLowerCase("pl"), article) === false || REFERS_TO.test(line.slice(Math.max(0, group.index - 40), group.index)));
}

/**
 * The changes an amending part (the act's unit amending this act, cased) makes to the article.
 * null when the part cannot be read with certainty (unbalanced quotes); [] when no point of
 * it is about the article (it is named only inside another article's new wording).
 */
export function articleChanges(part: string, article: string): ArticleChange[] | null {
  const line = amendmentTextLine(part);
  const intro = /wprowadza się następujące zmiany:\s*/iu.exec(line);
  if (!intro && !/\bw ustawie\b/iu.test(line) && TREATY_ARTICLE.test(line)) return treatyArticleOnlyCited(line, article) ? [] : null;
  const points = intro ? topLevelPoints(line.slice(intro.index + intro[0].length)) : [untilNextUnit(line.replace(/^.*?\bw ustawie\b[^„]*?\)+\s*/iu, ""))];
  if (!points) return null;
  const changes: ArticleChange[] = [];
  const wanted = articleRe(article);
  for (const point of points) {
    const own = head(point);
    if (amendmentMentionsArticle(own.toLocaleLowerCase("pl"), article) !== true) continue;
    // "po art. 12 dodaje się art. 12a": a new article, not a change of art. 12.
    if (new RegExp(`^(?:\\d+[a-z]*\\)\\s*)?po\\s+art\\.\\s*${wanted}\\s+dodaje\\s+się\\s+art\\.`, "iu").test(own)) continue;
    const instruction = point.replace(/[;.]\s*$/u, "").slice(0, 4_000);
    // The amending act's own unit ("Art. 1. Uchyla się …") and the point number are not the instruction.
    const bare = own.replace(/^\d+[a-z]*\)\s*/u, "").replace(/^Art\.\s*\d+[a-z]*\.\s+/u, "");
    // The whole article repealed, alone or in a list or range ("uchyla się art. 188–192").
    const unitFree = "(?:(?!§|ust\\.|pkt|lit\\.|zdani|zd\\.)[^„])";
    if (new RegExp(`^(?:uchyla\\s+się\\s+art\\.${unitFree}*$|art\\.${unitFree}*?\\s+uchyla\\s+się\\s*[;.,]?\\s*$)`, "iu").test(bare.trim())) {
      changes.push({ kind: "REPEALED", instruction });
      continue;
    }
    // A wording or words given without the quoted text: the point was not read whole.
    if (/brzmieni|wyraz/iu.test(own) && !point.includes("„")) return null;
    const text = point.replace(/^\d+[a-z]*\)\s*/u, "").replace(/^Art\.\s*\d+[a-z]*\.\s+/u, "");
    const whole = new RegExp(`^art\\.\\s*${wanted}\\s+otrzymuje\\s+brzmienie:\\s*„([^]*)”`, "iu").exec(text);
    if (whole) {
      changes.push({ kind: "REPLACED", instruction, wording: whole[1]!.trim() });
      continue;
    }
    // "art. 189, 190a i 191 otrzymują brzmienie: „Art. 189. … Art. 190a. … Art. 191. …”".
    const several = /^art\.[^§„:]*otrzymują\s+brzmienie:\s*„([^]*)”/iu.exec(text);
    const ownWording = several ? new RegExp(`(?:^|\\s)(Art\\.\\s*${wanted}\\.\\s[^]*?)(?=\\sArt\\.\\s*\\d+[^\\s]*\\.\\s|$)`, "u").exec(several[1]!) : null;
    if (ownWording) {
      changes.push({ kind: "REPLACED", instruction, wording: ownWording[1]!.trim() });
      continue;
    }
    const substitutions = [...point.matchAll(/wyraz\p{L}*\s+„([^”]+)”\s+zastępuje\s+się\s+wyraz\p{L}*\s+„([^”]+)”/gu)].map((match) => ({ from: match[1]!, to: match[2]! }));
    changes.push({ kind: "CHANGED", instruction, ...(substitutions.length ? { substitutions } : {}) });
  }
  return changes;
}

/** The part's points repealing or replacing a whole division that holds the article; `unknown` when its place is not known. */
export function amendedDivisions(part: string, article: string, actText: string): { changes: ArticleChange[]; unknown: boolean } {
  const line = amendmentTextLine(part);
  const intro = /wprowadza się następujące zmiany:\s*/iu.exec(line);
  const points = (intro ? topLevelPoints(line.slice(intro.index + intro[0].length)) : null) ?? [line];
  const found = points.flatMap((point) => divisionChanges(point).map((change) => ({ point, change })));
  if (!found.length) return { changes: [], unknown: false };
  const places = articlePlaces(actText, article);
  const changes: ArticleChange[] = [];
  let unknown = false;
  for (const { point, change } of found) {
    const holds = divisionHolds(change, places);
    if (holds === null) unknown = true;
    if (holds !== true) continue;
    const instruction = point.replace(/[;.]\s*$/u, "").slice(0, 4_000);
    if (change.kind === "REPEALED") {
      // The same act repeals the division and gives the article anew in another point: changed, not gone.
      const anew = points.some((other) => other !== point && new RegExp(`(?:^|[\\s„])Art\\.\\s*${articleRe(article)}\\s*\\.\\s`, "u").test(other));
      changes.push({ kind: anew ? "CHANGED" : "REPEALED", instruction });
      continue;
    }
    const wording = new RegExp(`(?:^|[\\s„])(Art\\.\\s*${articleRe(article)}\\.\\s[^]*?)(?=\\sArt\\.\\s*\\d+[^\\s]*\\.\\s|”|$)`, "u").exec(point)?.[1]?.trim();
    changes.push(wording ? { kind: "REPLACED", instruction, wording } : { kind: "CHANGED", instruction });
  }
  return { changes, unknown };
}

/**
 * The article's wording after the changes, applied in order: a new wording replaces it, a word
 * substitution is applied where the replaced words occur exactly once. `applied` is false when a
 * change could not be applied mechanically (a unit replaced or added, an ambiguous substitution):
 * the instructions then go to the model next to the consolidated text.
 */
export function applyArticleChanges(consolidated: string, changes: readonly ArticleChange[]): { text: string; applied: boolean } {
  let text = consolidated;
  let applied = true;
  for (const change of changes) {
    if (change.kind === "REPLACED" && change.wording) {
      text = change.wording;
      continue;
    }
    if (change.kind === "CHANGED" && change.substitutions?.length && !/otrzymuj\p{L}*\s+brzmienie|dodaje\s+się|uchyla\s+się/iu.test(head(change.instruction))) {
      for (const substitution of change.substitutions) {
        const count = text.split(substitution.from).length - 1;
        if (count === 1) text = text.replace(substitution.from, substitution.to);
        else applied = false;
      }
      continue;
    }
    applied = false;
  }
  return { text, applied };
}

// ── The claimed unit (Leksio wzór, plugin isap_tekst 6.144, user 2026-12-09) ──
// "art. 16 ust. 1 pkt 11 CIT": an amendment's point changing art. 16 in ust. 1 pkt 4 and pkt 8 does not
// change pkt 11. Its letters ("a) …, b) …") are kept only where they reach the claimed unit.

export type UnitStep = ["par" | "ust" | "pkt" | "lit", string];

const UNIT_LIST = "([0-9a-z^]+(?:\\s*[–-]\\s*\\d+)?(?:\\s*(?:,|\\bi\\b|\\boraz\\b)\\s*(?!§|ust|pkt|lit|art|tiret)[0-9a-z^]+(?:\\s*[–-]\\s*\\d+)?)*)";

/** "5, 10 i 15", "2–4", "b i c" as numbers; null for a range that is not numeric. */
function unitNumbers(text: string): string[] | null {
  const out: string[] = [];
  for (const item of text.split(/\s*(?:,|\bi\b|\boraz\b)\s*/u).filter(Boolean)) {
    const range = /^(\d+)\s*[–-]\s*(\d+)$/u.exec(item);
    if (range) {
      for (let at = Number(range[1]); at <= Number(range[2]); at++) out.push(String(at));
      continue;
    }
    if (/[–-]/u.test(item)) return null;
    out.push(item);
  }
  return out;
}

/** The units the claim names below its article, in order: [["ust","1"],["pkt","11"]]; [] for the whole article. */
export function claimUnitPath(claim: string): UnitStep[] {
  const text = claim.replace(/\s+/gu, " ");
  const article = /\bart\.\s*\d+[a-z^\d]*/iu.exec(text);
  if (!article) return [];
  const rest = text.slice(article.index + article[0].length);
  const path: UnitStep[] = [];
  let tail = rest;
  for (;;) {
    const step = /^\s*(§|ust\.|pkt|lit\.)\s*(\d+[a-z]{0,3}(?:\^\d+)?|[a-z]{1,2})(?![0-9a-z])/u.exec(tail);
    if (!step) break;
    path.push([step[1] === "§" ? "par" : (step[1]!.replace(".", "") as UnitStep[0]), step[2]!]);
    tail = tail.slice(step[0].length);
  }
  return path;
}

/**
 * Whether a change's own words (quoted wordings out) reach the unit: true, false, or null when that
 * cannot be told (another article named, a range of letters).
 */
export function changeReachesUnit(words: string, article: string, path: readonly UnitStep[]): boolean | null {
  if (!path.length) return true;
  let text = words.replace(/„[^]*?”/gu, "„…”").replace(new RegExp(`(?:^|\\s)(?:w\\s+)?art\\.\\s*${articleRe(article)}(?![0-9a-z])\\s*:?`, "iu"), " ");
  if (/\bart\.\s*\d/iu.test(text)) return null;
  // "po pkt 11 dodaje się pkt 11a": the new unit, not pkt 11.
  text = text.replace(/\bpo\s+(?:§|ust\.|pkt|lit\.)\s*[0-9a-z]+/giu, " ");
  const levels: Partial<Record<UnitStep[0], string[]>> = {};
  for (const match of text.matchAll(new RegExp(`(§|ust\\.|pkt|lit\\.)\\s*${UNIT_LIST}`, "gu"))) {
    const kind = match[1] === "§" ? "par" : (match[1]!.replace(".", "") as UnitStep[0]);
    const numbers = unitNumbers(match[2]!);
    if (!numbers) return null;
    (levels[kind] ??= []).push(...numbers);
  }
  for (const [kind, number] of path) if (levels[kind] && !levels[kind]!.includes(number)) return false;
  return true;
}

// The letters of a point outside quotes: "w art. 16 w ust. 1: a) pkt 4 …, b) pkt 11 …".
function letterParts(instruction: string): { head: string; letters: string[] } | null {
  const starts: number[] = [];
  let depth = 0;
  for (let at = 0; at < instruction.length; at++) {
    const char = instruction[at]!;
    if (char === "„" || char === "»") depth++;
    else if ((char === "”" || char === "«") && depth > 0) depth--;
    else if (depth === 0 && /^[a-z]{1,2}\)\s/u.test(instruction.slice(at, at + 4)) && (at === 0 || /[:;,]\s*$/u.test(instruction.slice(Math.max(0, at - 3), at)))) starts.push(at);
  }
  if (!starts.length) return null;
  return {
    head: instruction.slice(0, starts[0]).trim(),
    letters: starts.map((start, index) => instruction.slice(start, starts[index + 1] ?? instruction.length).replace(/[;,]\s*$/u, "").trim())
  };
}

/**
 * The change narrowed to the claimed unit: the whole article's new wording or repeal stays; a point's
 * letters that do not reach the unit go. null when the change does not reach the unit at all.
 */
export function changeForUnit<T extends ArticleChange>(change: T, article: string, path: readonly UnitStep[]): T | null {
  if (!path.length || change.kind !== "CHANGED") return change;
  const bare = change.instruction.replace(/^\d+[a-z]*\)\s*/u, "").replace(/^Art\.\s*\d+[a-z]*\.\s+/u, "");
  const parts = letterParts(bare);
  if (!parts) return changeReachesUnit(bare, article, path) === false ? null : change;
  const kept = parts.letters.filter((letter) => changeReachesUnit(`${parts.head} ${letter}`, article, path) !== false);
  if (!kept.length) return null;
  if (kept.length === parts.letters.length) return change;
  const instruction = `${parts.head} ${kept.join("; ")}`;
  const substitutions = [...instruction.matchAll(/wyraz\p{L}*\s+„([^”]+)”\s+zastępuje\s+się\s+wyraz\p{L}*\s+„([^”]+)”/gu)].map((match) => ({ from: match[1]!, to: match[2]! }));
  const { substitutions: _all, ...rest } = change;
  return { ...rest, instruction, ...(substitutions.length ? { substitutions } : {}) } as T;
}
