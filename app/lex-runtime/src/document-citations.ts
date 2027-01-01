import { draftedAgreementSpans, insideSpan } from "./drafted-agreement.js";
import type {
  SessionDocumentAttachment
} from "./session-executor.js";
import { CASE_MATERIAL_MARKER_TEXT } from "./finalization-gate.js";
import { classifyDocument, type DocumentKind } from "./document-kind.js";
import { inFunction, isFormula, isSumOf, moneyValue, sourceRank, writtenMoney } from "./document-source.js";

export type PublicDocumentCitation = {
  citationId: string;
  marker: string;
  label: string;
  caseId?: string;
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
  contextText: string;
  quote?: string;
  // EXACT: the quote is in the document (whitespace, typography, case and [...] elisions
  // folded); NOT_FOUND: it is not, shown with QUOTE_MISMATCH_MARKER; DIGEST_UNCHECKED: only
  // an extractive digest of the passage was available, so the wording could not be checked.
  quoteFidelity?: "EXACT" | "NOT_FOUND" | "DIGEST_UNCHECKED";
  highlightStart?: number;
  highlightEnd?: number;
};

export type ProcessedDocumentCitations = {
  text: string;
  citations: PublicDocumentCitation[];
  rejectedMarkers: number;
  quoteFindings: {
    // A quote without a marker found verbatim in a case document: linked by the application.
    autoLinked: number;
    // A linked quote whose wording is not in the document.
    mismatched: number;
    // A quote attributed to a pleading or case document, without a marker, found nowhere.
    unsourced: number;
  };
};

/**
 * One to three words quoted in the grammatical form the sentence needs („ostatecznym”, „obejmującym montaż” for
 * "Ostateczne wynagrodzenie …, obejmujące montaż"): the place of the same words. A longer quote stays word for word.
 */
export function locateInflected(text: string, quote: string): { start: number; end: number } | undefined {
  const wanted = quote.toLocaleLowerCase("pl").match(/[\p{L}\d]+/gu) ?? [];
  if (wanted.length === 0 || wanted.length > 3 || !wanted.some((word) => word.length >= 6)) return undefined;
  const words = [...text.matchAll(/[\p{L}\d]+/gu)];
  const same = (a: string, b: string): boolean => {
    if (a === b) return true;
    // All but the ending: "wymagalne" is not "wymagane".
    const stem = Math.max(4, Math.min(a.length, b.length) - 1);
    return !/\d/u.test(a + b) && Math.min(a.length, b.length) >= stem && Math.abs(a.length - b.length) <= 3 && a.slice(0, stem) === b.slice(0, stem);
  };
  for (let index = 0; index + wanted.length <= words.length; index += 1) {
    if (!wanted.every((word, offset) => same(word, words[index + offset]![0].toLocaleLowerCase("pl")))) continue;
    const last = words[index + wanted.length - 1]!;
    return { start: words[index]!.index, end: last.index + last[0].length };
  }
  return undefined;
}

export const QUOTE_MISMATCH_MARKER = "⚠️ [CYTAT NIEZGODNY Z DOKUMENTEM]";
export const QUOTE_UNSOURCED_MARKER = "⚠️ [CYTAT NIEODNALEZIONY W AKTACH]";

// ":u<N>" is the application's own: a numbered unit ("pkt 5") of the document, highlighted.
// ":a<N>" likewise: an anchor of the answer (a §, an exhibit, an amount, a date) found in it.
// A document pasted into the chat is "message:<hash>": its colon is part of the name.
const MARKER = /\[\[LEXDOC:((?:message:)?[^:\]\r\n]{1,180}):(\d{1,7})(?::(u|a)(\d{1,4}))?\]\]/g;
const MAX_QUOTE_SCAN = 4_500;

function quoteBefore(text: string, markerStart: number): string | undefined {
  // "*„…”* [[LEXDOC…]]": emphasis around the quote and a space before the marker.
  const window = text.slice(
    Math.max(0, markerStart - MAX_QUOTE_SCAN),
    markerStart
  ).trimEnd().replace(/[*_]+$/u, "");

  const candidates = [
    /„([^„”]{2,4000})”\s*$/s,
    // Opened „ and closed with a straight quote; else the text between two such quotes was read as the quote
    // and a verbatim one was marked as not matching its document (CLI test 2026-12-22).
    /„([^„”"\r\n]{2,4000})"\s*$/s,
    /“([^“”]{2,4000})”\s*$/s,
    /"([^"\r\n]{2,4000})"\s*$/s,
    /'([^'\r\n]{2,4000})'\s*$/s
  ];
  for (const pattern of candidates) {
    const match = window.match(pattern);
    const quote = match?.[1]?.trim();
    if (quote) return quote;
  }
  return undefined;
}

// Folds only what does not change the wording: whitespace, line-break hyphenation, dashes,
// quotation-mark style and letter case. Never fuzzy matching: a changed word is a mismatch.
// Each quote of an answer is sought in every source text (files, acts and judgments read in the turn). The
// sources are prepared once per answer: folding them again for each quote held the server's only thread at
// 100% for minutes after a live CP-PEER (2026-12-22). Empty between answers: no matter text is kept.
const prepared = new Map<string, { folded?: ReturnType<typeof fold>; words?: string[]; masked?: ReturnType<typeof maskPersonSymbols> }>();
let preparing = false;

function prepare<K extends "folded" | "words" | "masked", V>(text: string, key: K, make: (text: string) => V): V {
  if (!preparing) return make(text);
  let entry = prepared.get(text);
  if (!entry) prepared.set(text, (entry = {}));
  return ((entry as Record<K, V | undefined>)[key] ??= make(text));
}

function fold(text: string): { text: string; map: number[] } {
  // Parts, not one growing string: asking a growing string for its end copies it each time (quadratic).
  const out: string[] = [];
  const map: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "\u00AD") continue;
    if (/[-‐‑‒–—−]/u.test(ch)) {
      // "praco-\nwnik" is "pracownik"; other dashes are dropped on both sides.
      if (/^.[ \t]*\r?\n/u.test(text.slice(i, i + 6))) {
        while (i + 1 < text.length && /\s/u.test(text[i + 1]!)) i += 1;
      }
      continue;
    }
    let folded: string;
    if (/\s/u.test(ch)) {
      if (out.length === 0 || out.at(-1) === " ") continue;
      folded = " ";
    } else if (/[„“”"«»]/u.test(ch)) folded = "\"";
    else if (/[‚‘’'`]/u.test(ch)) folded = "'";
    else if (ch === "…") folded = "...";
    else if (/[,.;:!?]/u.test(ch) && out.at(-1) === " ") {
      // "skarżyli się , że" in a hearing record is "skarżyli się, że" in a quote (V P 3/26).
      out.pop();
      map.pop();
      folded = ch;
    } else {
      const lower = ch.toLowerCase();
      folded = lower.length === 1 ? lower : ch;
    }
    for (const part of folded) {
      out.push(part);
      map.push(i);
    }
  }
  return { text: out.join(""), map };
}

// "Mr. [PII:PERSON:0006|NOM]" quotes "Mr. [PII:PERSON:0006]": the grammatical case the model adds is for the
// restored name, not a change of the source's words (live replica 2026-12-22: a verbatim quote was marked).
const SYMBOL_CASE = /(\[(?:LMPII:D\d{2}|PII):[A-Z_]+:\d{4})\\?\|[A-Z]{2,4}\]/gu;

// „지금까지의 침묵은 선택이었습니다.” [[LEXDOC…]] („Dotychczasowe milczenie było wyborem”).
const FOREIGN_PASSAGE = "„[^„”\\n]*[\\p{Script=Hangul}\\p{Script=Cyrillic}\\p{Script=Han}\\p{Script=Arabic}\\p{Script=Hebrew}][^„”\\n]*”\\s*(?:\\[\\[LEXDOC:[^\\]\\n]*\\]\\])?\\s*";
// Also "…” [[LEXDOC…]], czyli „prosimy poważnie rozważyć…”" (live replica 2026-12-22).
const FOREIGN_SCRIPT_BEFORE = new RegExp(`${FOREIGN_PASSAGE}(?:\\(|[,;:–—-]?\\s*(?:czyli|tj\\.|to\\s+(?:jest|znaczy)|co\\s+(?:znaczy|oznacza))[,:]?\\s*(?:że\\s*)?)[*_]*$`, "u");
const TRANSLATION_BEFORE = /(?:tłum(?:\.|acz\p{L}*)|przekład\p{L}*|w\s+przekładzie|dosłownie)[^.„”"\n]{0,40}(?:\.[^.„”"\n]{0,30})?[„"*_\s]*$/iu;

const ELISION = /\s*(?:\[\s*(?:\.{3}|…)\s*\]|\(\s*(?:\.{3}|…)\s*\)|\.{3}|…)\s*/u;

function quoteSegments(quote: string): string[] {
  return quote
    .split(ELISION)
    .map((segment) => fold(segment).text.trim().replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/gu, ""))
    .filter((segment) => segment.length >= 3);
}

// An editorial ending in brackets ("Członk[ów] Zarządu", "poczt[y] tradycyjn[ej]", a live case):
// that word may differ in its ending from the source; its stem and every other word may not.
const ADAPTED_WORD = /(\p{L}*)\[(\p{L}{1,6})\](\p{L}*)/gu;

function locateAdaptedQuote(contextText: string, quote: string): { start: number; end: number } | undefined {
  const words = fold(quote.replace(new RegExp(ELISION.source, "gu"), " ")).text.trim().split(" ").filter(Boolean);
  let adapted = 0;
  const pattern = words.map((word) => {
    ADAPTED_WORD.lastIndex = 0;
    const match = ADAPTED_WORD.exec(word);
    if (!match) return word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    adapted += 1;
    const stem = match[1]!.slice(0, Math.max(3, match[1]!.length - 2));
    const escape = (part: string) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    return `${escape(word.slice(0, match.index))}${escape(stem)}\\p{L}*${escape(word.slice(match.index + match[0].length))}`;
  });
  // Only an adapted quote, and never one made mostly of adapted words.
  if (adapted === 0 || words.length - adapted < 2) return undefined;
  const source = prepare(contextText, "folded", fold);
  const found = new RegExp(pattern.join(" "), "u").exec(source.text);
  return found ? { start: source.map[found.index]!, end: source.map[found.index + found[0].length - 1]! + 1 } : undefined;
}

// Every segment of the quote ("a [...] b" is two) in the document, in order.
function locateQuote(
  contextText: string,
  quote: string | undefined
): { start: number; end: number } | undefined {
  if (!quote) return undefined;
  // An editor's "[sic]" / "[sic!]" marks the source's own error: not part of the quoted words.
  quote = quote.replace(/\s*\[sic!?\]/giu, "").replace(SYMBOL_CASE, "$1]");
  if (/\[\p{L}{1,6}\]/u.test(quote)) {
    const adapted = locateAdaptedQuote(contextText, quote);
    if (adapted) return adapted;
  }
  const segments = quoteSegments(quote);
  if (segments.length === 0) return undefined;
  return locateSegments(contextText, segments) ?? locateWithPersonSymbols(contextText, quote) ?? locateAcrossLines(contextText, segments);
}

// A heading or an address quoted in one line: "Wydział I Cywilny, ul. Ogrodowa 51A" for two lines of the document
// (live pleading 2026-12-22). The added comma may stand only where the document breaks the line.
function locateAcrossLines(contextText: string, segments: readonly string[]): { start: number; end: number } | undefined {
  const wanted = segments.length === 1 ? fold(segments[0]!).text.trim() : "";
  if (!wanted.includes(", ") || !contextText.includes("\n")) return undefined;
  const source = prepare(contextText, "folded", fold);
  const pattern = new RegExp(wanted.split(", ").map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("(, | )"), "gu");
  for (const match of source.text.matchAll(pattern)) {
    let at = match.index;
    const lineBreaks = wanted.split(", ").slice(0, -1).every((part, index) => {
      at += part.length;
      const joint = match[index + 1]!;
      const from = source.map[at]!;
      at += joint.length;
      return joint === ", " || contextText.slice(from, source.map[at] ?? contextText.length).includes("\n");
    });
    if (lineBreaks) return { start: source.map[match.index]!, end: source.map[match.index + match[0].length - 1]! + 1 };
  }
  return undefined;
}

// A quote with a person's name where the document holds the person's symbol (live case: „uniewinnia
// obwinionego Michała Kowalczyka” against „uniewinnia obwinionego [PII:PERSON:0008]”): each symbol
// stands for one run of capitalised words of the quote; every other word must still be verbatim.
const PERSON_SYMBOL = /\[(?:LMPII:D\d{2}|PII):PERSON:\d{4}\]/gu;
const NAME_RUN = /\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*){0,3}/gu;
const SYMBOL_MARK = "\u24E7";

function maskPersonSymbols(contextText: string): { masked: string; origin: number[]; originEnd: number[] } {
  let masked = "";
  const origin: number[] = [];
  const originEnd: number[] = [];
  let last = 0;
  for (const match of contextText.matchAll(PERSON_SYMBOL)) {
    for (let i = last; i < match.index; i += 1) {
      masked += contextText[i];
      origin.push(i);
      originEnd.push(i + 1);
    }
    masked += SYMBOL_MARK;
    origin.push(match.index);
    originEnd.push(match.index + match[0].length);
    last = match.index + match[0].length;
  }
  for (let i = last; i < contextText.length; i += 1) {
    masked += contextText[i];
    origin.push(i);
    originEnd.push(i + 1);
  }
  return { masked, origin, originEnd };
}

function locateWithPersonSymbols(contextText: string, quote: string): { start: number; end: number } | undefined {
  if (!PERSON_SYMBOL.test(contextText)) return undefined;
  PERSON_SYMBOL.lastIndex = 0;
  const { masked, origin, originEnd } = prepare(contextText, "masked", maskPersonSymbols);
  const runs = [...quote.matchAll(NAME_RUN)].slice(0, 4);
  // Every choice of which capitalised runs are names (a sentence's first word may not be one).
  for (let choice = (1 << runs.length) - 1; choice > 0; choice -= 1) {
    let variant = "";
    let cursor = 0;
    runs.forEach((run, index) => {
      if (!(choice & (1 << index))) return;
      variant += quote.slice(cursor, run.index) + SYMBOL_MARK;
      cursor = run.index! + run[0].length;
    });
    variant += quote.slice(cursor);
    const found = locateSegments(masked, quoteSegments(variant));
    if (found) return { start: origin[found.start]!, end: originEnd[found.end - 1]! };
  }
  return undefined;
}

function locateSegments(contextText: string, segments: readonly string[]): { start: number; end: number } | undefined {
  if (segments.length === 0) return undefined;
  const source = prepare(contextText, "folded", fold);
  let from = 0;
  let start = -1;
  let end = -1;
  for (const segment of segments) {
    const at = source.text.indexOf(segment, from);
    if (at < 0) return undefined;
    if (start < 0) start = at;
    end = at + segment.length;
    from = end;
  }
  return { start: source.map[start]!, end: source.map[end - 1]! + 1 };
}

function textContainsQuote(text: string, quote: string): boolean {
  return locateQuote(text, quote) !== undefined;
}

// Where a quote comes from, not whether it is verbatim: a passage put into the sentence's case
// ("o pozwie „spełniającym przesłanki…”" from "od pozwu spełniającego przesłanki…", live C13-039)
// is still that source's text. Each word keeps its stem; only the ending may differ.
function words(text: string): string[] {
  return text.replace(SYMBOL_CASE, "$1]").toLocaleLowerCase("pl").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function sameStem(left: string, right: string): boolean {
  if (left === right) return true;
  const shorter = Math.min(left.length, right.length);
  if (shorter < 4 || Math.abs(left.length - right.length) > 3) return false;
  let common = 0;
  while (common < shorter && left[common] === right[common]) common += 1;
  return common >= Math.max(3, Math.max(left.length, right.length) - 3);
}

function textContainsInflectedQuote(text: string, quote: string): boolean {
  if (textContainsQuote(text, quote)) return true;
  return quoteSegments(quote).every((segment) => {
    const wanted = words(segment);
    if (wanted.length < 4) return false;
    const source = prepare(text, "words", words);
    for (let at = 0; at + wanted.length <= source.length; at += 1) {
      if (wanted.every((word, index) => sameStem(word, source[at + index]!))) return true;
    }
    return false;
  });
}

// The quote's first word in another case, up to two letters of its ending; every other word as in the source.
function containsWithFirstWordRecast(text: string, quote: string): boolean {
  const segments = quoteSegments(quote);
  const [first, ...rest] = words(segments[0] ?? "");
  if (segments.length !== 1 || !first || rest.length < 3) return false;
  const source = prepare(text, "words", words);
  return source.some((word, at) =>
    word !== first && word.length >= 5 && word.slice(0, -2) === first.slice(0, word.length - 2) && Math.abs(word.length - first.length) <= 1 &&
    rest.every((next, index) => source[at + index + 1] === next)
  );
}

type ChunkEntry = {
  attachment: SessionDocumentAttachment;
  chunk: SessionDocumentAttachment["chunks"][number];
};

function findQuoteChunk(
  entries: ChunkEntry[],
  quote: string,
  preferDocumentId?: string
): { entry: ChunkEntry; location: { start: number; end: number } } | undefined {
  const ordered = preferDocumentId
    ? [
        ...entries.filter((entry) => entry.attachment.documentId === preferDocumentId),
        ...entries.filter((entry) => entry.attachment.documentId !== preferDocumentId)
      ]
    : entries;
  for (const entry of ordered) {
    const location = locateQuote(entry.chunk.text, quote);
    if (location) return { entry, location };
  }
  return undefined;
}

// A quote the answer attributes to a pleading, a letter or another case document.
const DOCUMENT_ATTRIBUTION =
  /(?:pozw\p{L}*|pism\p{L}*|apelacj\p{L}*|zażaleni\p{L}*|sprzeciw\p{L}*|skarg\p{L}*|wnios\p{L}*|umow\p{L}*|aneks\p{L}*|zaskarżon\p{L}*|protok\p{L}*|wezwani\p{L}*|notatk\p{L}*|e-?mail\p{L}*|korespondencj\p{L}*|regulamin\p{L}*|dokument\p{L}*|załącznik\p{L}*|przeciwn\p{L}*|powod\p{L}*|powód|pełnomocnik\p{L}*|oskarżon\p{L}*|uczestnik\p{L}*|wierzyciel\p{L}*|dłużni\p{L}*|kontrahent\p{L}*|klient\p{L}*)/giu;
// The wording of a statute or a judgment's thesis: checked by the provision and case-law gates.
const NON_DOCUMENT_SOURCE =
  /(?:\bart\.|§|\bstanowi\p{L}*|\bbrzmi\p{L}*|\bprzepis\p{L}*|\bustaw\p{L}*|\bkodeks\p{L}*|\bDz\.\s?U|\bteza\p{L}*|\bSN\b|\bNSA\b|\bTK\b|\bTSUE\b|\bSąd Najwyższy)/giu;
// Typographic quotes only: straight "…" are JSON strings and code as often as quotations.
const UNMARKED_QUOTE = /„([^„”\r\n]{20,1500})”|“([^“”\r\n]{20,1500})”/gu;

function lastMatchEnd(pattern: RegExp, text: string): number {
  let last = -1;
  pattern.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) last = match.index + match[0].length;
  return last;
}

// Right after a quote, its source: "„wyraźnie w niej wymienione”, art. 41 ust. 2 pr. aut." is the
// statute's wording although "Umowa" stands before it (contract test 2026-11-08).
// "… tylko pola „wyraźnie w niej wymienione”: art. 41 ust. 2 PrAut" as well (LawBenchmark run, 2026-12-31).
const STATUTE_RIGHT_AFTER = /^[\s)]*(?:⚠️\s*\[[^\]]*\]\s*)?[,:;(–—-]?\s*(?:\(?\s*)?(?:art\.|§)\s*\d/u;

// Right before a quote: a verb of saying or writing, or a colon, with at most a few words between.
const SAID_BY_DOCUMENT = /(?:(?<![\p{L}])(?:twierdz|napisa|pisze|pisał|stwierdz|oświadcz|podał|podaje|podaną?|przyzna|zezna|wskaza|wskazuje|zapisa|zapisan|przewiduj|stanowi|brzmi|mówi|głosi|zawiera|cytuj|cytat|czytamy|żąda|wnosi|wnosił|zarzuc|odpowiedzia|odpisa)\p{L}*|:)(?:[\s,*_:]+\p{L}+){0,4}[\s,*_:]*$/iu;

// "Najbardziej prawdopodobna obrona: „…”", and in a plan of a witness's examination "Zagrożenie: „Nie byłam upoważniona
// do odbioru”": an answer foreseen, not one the files hold (own runs 2026-12-31).
const ANTICIPATED_ARGUMENT =
  /(?:(?:(?<![\p{L}])atak\p{L}*|(?<![\p{L}])kontrargument\p{L}*|(?<![\p{L}])zarzut\p{L}*\s+(?:możliw\p{L}*|spodziewan\p{L}*))(?:\s+(?:ze\s+strony\s+)?(?:pozwan\p{L}*|powod\p{L}*|powód|stron\p{L}*(?:\s+przeciwn\p{L}*)?|przeciwnik\p{L}*))?|(?<![\p{L}])moż\p{L}+\s+(?:podnieść|twierdzić|zarzucić|argumentować|odpowiedzieć)|(?<![\p{L}])spodziewan\p{L}*|(?<![\p{L}])antycyp\p{L}*|(?<![\p{L}])(?:przewidywan|prawdopodobn|możliw|oczekiwan|hipotetyczn|potencjaln)\p{L}*\s+(?:zarzut|argument|obron|odpowied|reakcj|lini|wersj|wyjaśnieni|twierdzeni|tłumaczeni)\p{L}*|(?<![\p{L}])(?:zagrożeni[ea]|ryzyko)[*_]*\s*:)/giu;

// A table's column of expected attacks or of the defence's own lines ("| Najmocniejszy atak |", "| Ścieżka |"):
// its quotation marks hold the answer's own words, not the files' (live pleading 2026-12-22).
const OWN_WORDS_COLUMN = /(?<![\p{L}])(?:atak\p{L}*|kontratak\p{L}*|kontrargument\p{L}*|ścieżk\p{L}*|lini\p{L}*\s+obrony|odpowied\p{L}*\s+na\s+atak)(?![\p{L}])/iu;
// "| Atakowany fragment | Odpowiedź przeciwnika | Obrona |": what the other side may answer to the letter, foreseen by its
// author. In a table with no attacked fragment the same heading may stand over a real answer.
const EXPECTED_ANSWER_COLUMN = /(?<![\p{L}])(?:odpowied\p{L}*|reakcj\p{L}*|replik\p{L}*|zarzut\p{L}*)\s+(?:przeciwnik\p{L}*|(?:drugiej\s+)?stron\p{L}*|pozwan\p{L}*|powod\p{L}*|powód\p{L}*)/iu;
function inOwnWordsColumn(text: string, quoteStart: number): boolean {
  const lineStart = text.lastIndexOf("\n", quoteStart - 1) + 1;
  if (!/^\s*\|/u.test(text.slice(lineStart, lineStart + 5))) return false;
  const column = text.slice(lineStart, quoteStart).split("|").length - 1;
  let top = lineStart;
  while (top > 0) {
    const previous = text.lastIndexOf("\n", top - 2) + 1;
    if (!/^\s*\|/u.test(text.slice(previous, previous + 5))) break;
    top = previous;
  }
  const row = text.slice(top, text.indexOf("\n", top));
  const header = row.split("|")[column] ?? "";
  return top < lineStart && (OWN_WORDS_COLUMN.test(header) || (EXPECTED_ANSWER_COLUMN.test(header) && /(?<![\p{L}])atakowan\p{L}*/iu.test(row)));
}

function attributedToDocument(text: string, quoteStart: number, quoteEnd = quoteStart): boolean {
  if (STATUTE_RIGHT_AFTER.test(text.slice(quoteEnd, quoteEnd + 120)) || inOwnWordsColumn(text, quoteStart)) return false;
  // "W piśmie: „jak odnotowano w protokole”": wording proposed for the pleading, not the files' words.
  if (/(?<![\p{L}])w\s+(?:projekcie\s+)?(?:piśmie|pisma|odpowiedzi na pozew|petitum|uzasadnieniu pisma)\s*:\s*$|(?<![\p{L}])(?:dopisać|dopisuję|wpisać|proponowan\p{L}*\s+(?:brzmienie|zapis|teza|treść))\s*:?\s*$/iu.test(text.slice(Math.max(0, quoteStart - 60), quoteStart))) return false;
  // A hypothesis or presumption named in quotation marks, and an attack answered right after it
  // ("ŁA-3 na T1: „wyciek w lokalu pozwanego, więc z jego instalacji”. Riposta: …").
  if (/(?<![\p{L}])(?:hipotez|domnieman|scenariusz|kontrhipotez)\p{L}*\s*(?:\([^)]*\))?\s*:?\s*$/iu.test(text.slice(Math.max(0, quoteStart - 60), quoteStart))) return false;
  if (/^[^\n]{0,60}?(?<![\p{L}])(?:Riposta|Kontra|Tarcza|Odpowiedź na atak)\s*:/u.test(text.slice(quoteEnd, quoteEnd + 80))) return false;
  const paragraphStart = Math.max(text.lastIndexOf("\n\n", quoteStart), quoteStart - 300, 0);
  const before = text.slice(paragraphStart, quoteStart);
  const attribution = lastMatchEnd(DOCUMENT_ATTRIBUTION, before);
  if (attribution < 0) return false;
  // An argument the answer expects from the other side ("Atak pozwanej: „to w istocie pismo
  // przygotowawcze”"), not a quote from the files (real11, 2026-11-25).
  if (lastMatchEnd(ANTICIPATED_ARGUMENT, before) >= attribution) return false;
  // "pozwany powołuje art. 6 k.c., który stanowi: „…”": the nearer cue decides.
  return lastMatchEnd(NON_DOCUMENT_SOURCE, before) < attribution;
}

// "II W 101/25 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy]": the signature is in the case's
// documents, so the marker gets the passage that names it, shown and highlighted like a quote
// (live case: the user saw "z materiałów sprawy" without which document or where).
const SIGNATURE_BEFORE = /((?:sygn\.?\s*(?:akt\s*)?:?\s*)?(?:[A-ZĄĆĘŁŃÓŚŹŻ]{1,8}\s+){1,4}\d+\/\d{2,4})\s*$/u;

function linkCaseMaterialSignatures(text: string, entries: ChunkEntry[]): string {
  if (!entries.length || !text.includes(CASE_MATERIAL_MARKER_TEXT)) return text;
  let output = "";
  let cursor = 0;
  for (let at = text.indexOf(CASE_MATERIAL_MARKER_TEXT); at >= 0; at = text.indexOf(CASE_MATERIAL_MARKER_TEXT, at + 1)) {
    const end = at + CASE_MATERIAL_MARKER_TEXT.length;
    if (/^\s*\[\[LEXDOC:/u.test(text.slice(end, end + 12))) continue;
    const signature = SIGNATURE_BEFORE.exec(text.slice(Math.max(0, at - 60), at))?.[1]?.replace(/^sygn\.?\s*(?:akt\s*)?:?\s*/iu, "");
    if (!signature) continue;
    const pattern = new RegExp(`(?<![\\p{L}\\d])${signature.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "\\s*")}(?![\\d])`, "iu");
    const found = entries.find((entry) => pattern.test(entry.chunk.text));
    if (!found) continue;
    output += text.slice(cursor, end) + ` [[LEXDOC:${found.attachment.documentId}:${found.chunk.index}]]`;
    cursor = end;
  }
  return output + text.slice(cursor);
}

// A numbered unit of a case document: "5. Za każde nieuprawnione naruszenie…" up to the next
// unit or a blank line. Only units at the start of a line count ("12.W sytuacji" included).
function unitLocation(text: string, unit: number): { start: number; end: number } | undefined {
  const number = String(unit);
  // "5.000,00 zł" at the start of a line is an amount, not unit 5.
  const head = new RegExp(`(?:^|\\n)[ \\t]*${number}[ \\t]*[.)](?!\\d)[ \\t]*(?=\\S)`, "u").exec(text);
  if (!head) return undefined;
  const begin = head.index + head[0].indexOf(number);
  const rest = text.slice(begin + number.length);
  const next = /\n[ \t]*\d{1,3}[ \t]*[.)](?!\d)[ \t]*\S|\n\s*\n/u.exec(rest);
  return { start: begin, end: Math.min(begin + number.length + (next ? next.index : rest.length), begin + 900) };
}

// "pkt 5", "punkt 10", "pkt 2, 5 i 10", "pkt. 6": a numbered unit of a case document, not of a
// statute ("art. 187 § 1 pkt 3 KPC", "ust. 2 pkt 4" stay with the provision gates).
const UNIT_REFERENCE = /(?<![\p{L}])(pkt\.?|punkt(?:u|em|cie|y|ów|ach|ami)?|Punkt(?:u|em|cie|y)?)\s*(\d{1,3})((?:\s*(?:,|i|oraz|lub|albo|–|-)\s*\d{1,3}(?![\d.,]\d))*)/gu;
const STATUTE_CONTEXT = /(?:\bart\.|§|\bust\.|\bDz\.\s?U|\bpoz\.)[^.;\n]{0,40}$/u;

// The user report of 2026-11-06: Bielik wrote "Punkt 5 nakłada karę" with no quote and no
// marker, so nothing showed where pkt 5 is or what it says. Each such reference gets a link
// to its document and page, the unit highlighted, when exactly one case document has it.
function linkDocumentUnits(text: string, entries: ChunkEntry[]): { text: string; linked: number } {
  if (!entries.length || /^\s*[{[]/u.test(text)) return { text, linked: 0 };
  const cache = new Map<number, ChunkEntry | null>();
  const owner = (unit: number): ChunkEntry | null => {
    if (cache.has(unit)) return cache.get(unit)!;
    const found = entries.filter((entry) => unitLocation(entry.chunk.text, unit));
    const documents = new Set(found.map((entry) => entry.attachment.documentId));
    const result = documents.size === 1 ? found[0]! : null;
    cache.set(unit, result);
    return result;
  };
  let output = "";
  let cursor = 0;
  let linked = 0;
  // One link per unit and paragraph: a list of five mentions of pkt 10 is not five links.
  let paragraphStart = 0;
  const seen = new Set<number>();
  const drafted = draftedAgreementSpans(text);
  UNIT_REFERENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = UNIT_REFERENCE.exec(text)) !== null) {
    const paragraph = text.lastIndexOf("\n\n", match.index);
    if (paragraph !== paragraphStart) {
      paragraphStart = paragraph;
      seen.clear();
    }
    if (insideSpan(drafted, match.index) || STATUTE_CONTEXT.test(text.slice(Math.max(0, match.index - 60), match.index))) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 30);
    // "pkt 3 KPC", "pkt 2 ustawy": a statute's unit after all.
    if (/^\s*(?:K[A-Z]{1,3}\b|k\.[a-z]|ustaw|rozporządz|Kodeks|u\.[a-z])/u.test(after)) continue;
    if (/^\s*\[\[LEXDOC/u.test(after)) continue;
    const head = match[1]!.length + match[0].slice(match[1]!.length).search(/\d/u);
    const numbers = [...match[0].slice(head).matchAll(/\d{1,3}/gu)].map((item) => ({ value: Number(item[0]), end: head + item.index! + item[0].length }));
    let local = "";
    let localCursor = 0;
    for (const number of numbers) {
      if (seen.has(number.value)) continue;
      const entry = owner(number.value);
      if (!entry) continue;
      seen.add(number.value);
      local += match[0].slice(localCursor, number.end) + ` [[LEXDOC:${entry.attachment.documentId}:${entry.chunk.index}:u${number.value}]]`;
      localCursor = number.end;
      linked += 1;
    }
    if (!local) continue;
    output += text.slice(cursor, match.index) + local + match[0].slice(localCursor);
    cursor = match.index + match[0].length;
  }
  return { text: output + text.slice(cursor), linked };
}

type Anchor = { label: string; key: string; money?: string; date?: true; locate: (text: string) => { start: number; end: number } | undefined };

const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
const MONEY = /(?<![\p{L}\d,.])\d{1,3}(?:[ .  ]\d{3})*(?:,\d{1,2})?\s*(?:zł|złotych|PLN)(?![\p{L}])/gu;
// A signature or a ruling's name right before a date: the ruling's date ("SDI 9/12 z", "wyrokiem z dnia").
// Also an act's number ("uchwały Prezydium NRA nr 174/2026 z 23 czerwca 2026 r.", a live case: the
// date was linked to the rzecznik's decision that quotes the same resolution).
const RULING_BEFORE_DATE = /(?:\b[A-Z][A-Za-z]{0,4}\s+\d{1,5}\/\d{2,4}|\bnr\.?\s*[\dIVXLC]{1,6}(?:\/[\dIVXLC]{1,6}){1,2}|\b(?:wyrok\p{L}*|postanowieni\p{L}*|orzeczeni\p{L}*|uchwał\p{L}*|decyzj\p{L}*|obwieszczeni\p{L}*|ustaw\p{L}*|rozporządzeni\p{L}*))\s*(?:\([^)]{0,40}\)\s*)?(?:z\s+dnia|z|dnia|of)?\s*$/u;
const DATE = new RegExp(`(?<![\\d.])(\\d{1,2})(?:\\.(\\d{1,2})\\.|\\s+(${MONTHS.join("|")})\\s+)(\\d{4})(?!\\d)`, "giu");

function dateKey(match: RegExpExecArray): string {
  const month = match[2] ? Number(match[2]) : MONTHS.indexOf(match[3]!.toLocaleLowerCase("pl")) + 1;
  return `${match[4]}-${String(month).padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
}
function firstMatching(pattern: RegExp, key: (match: RegExpExecArray) => string, wanted: string) {
  return (text: string) => {
    const regex = new RegExp(pattern.source, pattern.flags);
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) if (key(match) === wanted) return { start: match.index, end: match.index + match[0].length };
    return undefined;
  };
}
// The place where the sum stands in its function ("Razem: 6361,20"), else its first one.
function locateMoney(value: string) {
  return (text: string) => {
    const places = writtenMoney(text).filter((item) => item.value === value);
    return places.find((item) => inFunction(text, item.start)) ?? places[0];
  };
}
function phrase(pattern: RegExp) {
  return (text: string) => {
    const match = pattern.exec(text);
    if (!match) return undefined;
    // The line that holds it: "Załącznik nr 3 – umowa najmu z 1.02.2024 r."
    const start = text.lastIndexOf("\n", match.index) + 1;
    const lineEnd = text.indexOf("\n", match.index + match[0].length);
    return { start, end: Math.min(lineEnd < 0 ? text.length : lineEnd, start + 400) };
  };
}

// What the answer takes from the case documents besides quotes and points (user report
// 2026-11-06: "powołanie się na dowód, pismo przeciwnika czy inne dokumenty" showed no place):
// "§ 4" of a contract or rules, "załącznik nr 3", "dowód nr 2", an amount ("60 000 zł") and a
// date ("3 grudnia 2024 r."). Linked when exactly one case document has it; a statute's "§"
// and values no document holds stay as they are.
// A pleading's title: one bold line written mostly in capitals ("**ODWOŁANIE (z ostrożności — ZAŻALENIE) OD …**").
function capitalTitle(line: string): boolean {
  const bold = /^\s*\*\*(.{12,})\*\*\s*$/u.exec(line)?.[1];
  if (!bold) return false;
  const letters = bold.replace(/[^\p{L}]/gu, "");
  const upper = letters.replace(/[^\p{Lu}]/gu, "").length;
  return letters.length >= 12 && upper / letters.length >= 0.8;
}

function linkDocumentAnchors(text: string, entries: ChunkEntry[]): { text: string; list: Anchor[] } {
  const list: Anchor[] = [];
  if (!entries.length || /^\s*[{[]/u.test(text)) return { text, list };
  const candidates: Array<{ end: number; anchor: Anchor }> = [];
  const add = (end: number, anchor: Anchor) => candidates.push({ end, anchor });
  for (const match of text.matchAll(/(?<![\p{L}])§\s*(\d{1,3})(?!\s*(?:ust|pkt)\.?\s*\d)(?![\d])/gu)) {
    const before = text.slice(Math.max(0, match.index! - 40), match.index!);
    if (/\bart\.\s*\d+[\p{L}\d^¹²³⁴⁵⁶⁷⁸⁹⁰]*\s*$/u.test(before)) continue;
    const after = text.slice(match.index! + match[0].length, match.index! + match[0].length + 25);
    if (/^\s*(?:ust\.|pkt|K[A-Z]{1,3}\b|k\.[a-z]|ustaw|rozporządz|regulaminu\s+(?:urzędowania|sądów))/u.test(after)) continue;
    const unit = match[1]!;
    add(match.index! + match[0].length, { label: `§ ${unit}`, key: `§${unit}`, locate: phrase(new RegExp(`(?:^|\\n)[ \\t]*§[ \\t]*${unit}(?!\\d)`, "u")) });
  }
  for (const match of text.matchAll(/(?<![\p{L}])(załącznik\p{L}*|dowod\p{L}*|dowód)\s+(?:nr|numer)\s*(\d{1,3})(?!\d)/giu)) {
    const kind = /^za/iu.test(match[1]!) ? "Załącznik" : "Dowód";
    add(match.index! + match[0].length, { label: `${kind.toLowerCase()} nr ${match[2]}`, key: `${kind}${match[2]}`, locate: phrase(new RegExp(`(?<![\\p{L}])${kind === "Załącznik" ? "załącznik\\p{L}*" : "dow[óo]d\\p{L}*"}\\s+(?:nr|numer)\\s*${match[2]}(?!\\d)`, "iu")) });
  }
  for (const match of text.matchAll(MONEY)) {
    const key = moneyValue(match[0]);
    add(match.index! + match[0].length, { label: match[0].replace(/\s+/gu, " "), key: `zł${key}`, money: key, locate: locateMoney(key) });
  }
  const dates = new RegExp(DATE.source, DATE.flags);
  let date: RegExpExecArray | null;
  while ((date = dates.exec(text)) !== null) {
    // The date of a ruling ("WSD 77/22 z 21 września 2022 r.", "wyrokiem z 13 lutego 2026 r., sygn.")
    // is the ruling's, not a fact of a case document (2026-11-12).
    const before = text.slice(Math.max(0, date.index - 60), date.index);
    const after = text.slice(date.index + date[0].length, date.index + date[0].length + 30);
    if (RULING_BEFORE_DATE.test(before) || /^\s*r\.?,?\s*(?:sygn|[A-Z]{1,5}\s+\d+\/\d{2})/u.test(after)) continue;
    const key = dateKey(date);
    // After the year's "r." ("4 maja 2026 r. [dokument]"), never between them.
    const year = /^\s*[rR]\.(?!\p{L})/u.exec(after);
    add(date.index + date[0].length + (year ? year[0].length : 0), { label: date[0], key: `d${key}`, date: true, locate: firstMatching(DATE, dateKey, key) });
  }
  // A quote is linked as a quote (linkUnmarkedQuotes, the model's marker): nothing inside it twice.
  const quotes = [...text.matchAll(/„[^„”]*”|“[^“”]*”/gu)].map((quote) => ({ start: quote.index!, end: quote.index! + quote[0].length }));
  const inQuote = (end: number) => quotes.some((quote) => end > quote.start && end <= quote.end);
  candidates.sort((left, right) => left.end - right.end);
  const owners = new Map<string, ChunkEntry | null>();
  const owner = (anchor: Anchor): ChunkEntry | null => {
    if (!owners.has(anchor.key)) {
      let found = entries.filter((entry) => anchor.locate(entry.chunk.text));
      const documents = () => new Set(found.map((entry) => entry.attachment.documentId)).size;
      // A sum or a date in several documents: the one that sets it before the letters repeating it
      // (report 2026-12-29: the sum of an invoice was linked to the client's own complaint).
      if ((anchor.money || anchor.date) && documents() > 1) {
        const best = Math.min(...found.map((entry) => sourceRank(documentKind(entry.attachment))));
        found = found.filter((entry) => sourceRank(documentKind(entry.attachment)) === best);
        if (anchor.money && documents() > 1) {
          const own = found.filter((entry) => inFunction(entry.chunk.text, anchor.locate(entry.chunk.text)!.start));
          if (own.length) found = own;
        }
      }
      owners.set(anchor.key, documents() === 1 ? found[0]! : null);
    }
    return owners.get(anchor.key)!;
  };
  let output = "";
  let cursor = 0;
  let paragraphStart = -2;
  const seen = new Set<string>();
  const drafted = draftedAgreementSpans(text);
  for (const { end, anchor } of candidates) {
    if (end < cursor || inQuote(end)) continue;
    const paragraph = text.lastIndexOf("\n\n", end);
    if (paragraph !== paragraphStart) {
      paragraphStart = paragraph;
      seen.clear();
    }
    if (insideSpan(drafted, end) || seen.has(anchor.key) || /^\s*\[\[LEXDOC/u.test(text.slice(end, end + 12))) continue;
    // Inside a verification marker or a link ("[VER: …, 2026-10-25]") a date is no anchor.
    const lineStart = text.lastIndexOf("\n", end) + 1;
    const line = text.slice(lineStart, end);
    if (/\[(?:VER|NIEWERYFIKOWANE)[^\]]*$|\]\([^)]*$/u.test(line)) continue;
    // A heading, or a sentence the model already linked to its source, needs no link at each date
    // (V P 3/26: "17 marca 2026 r. [link]" next to the quote's own link, in every paragraph).
    if (/^\s*#/u.test(line)) continue;
    // A pleading's title in capitals ("**ODWOŁANIE OD POSTANOWIENIA Z 14 PAŹDZIERNIKA 2026 R. …**"): no link inside.
    const fullLine = text.slice(lineStart, (text.indexOf("\n", end) + 1 || text.length + 1) - 1);
    if (capitalTitle(fullLine)) continue;
    // Sentence bounds: a full stop not after an abbreviation ("r.", "ust.", "art."), a semicolon, a line end.
    const STOP = /(?<!(?:\br|\bust|\bart|\bpkt|\bnr|\bpoz|\bsygn|\bzm|\btj|\bm\.in))[.!?;](?=\s)|\n/gu;
    let sentenceStart = lineStart;
    for (const stop of text.slice(lineStart, end).matchAll(STOP)) sentenceStart = lineStart + stop.index! + 1;
    STOP.lastIndex = 0;
    const tail = new RegExp(STOP.source, "u").exec(text.slice(end));
    const sentenceEnd = tail ? end + tail.index : text.length;
    if (/\[\[LEXDOC:/u.test(text.slice(sentenceStart, sentenceEnd))) continue;
    const entry = owner(anchor);
    if (!entry) continue;
    // The answer's own sum of the figures beside it is a calculation, not a letter's evidence.
    if (anchor.money && sourceRank(documentKind(entry.attachment)) > 1) {
      const next = text.indexOf("\n\n", end);
      const beside = writtenMoney(text.slice(Math.max(0, paragraph), next < 0 ? text.length : next)).map((item) => item.value);
      if (isSumOf(anchor.money, beside)) continue;
    }
    seen.add(anchor.key);
    output += text.slice(cursor, end) + ` [[LEXDOC:${entry.attachment.documentId}:${entry.chunk.index}:a${list.length}]]`;
    list.push(anchor);
    cursor = end;
  }
  return { text: output + text.slice(cursor), list };
}

/**
 * A row of a table of statements the letter must not make ("Twierdzenia, których pozew nie może zawierać |
 * Dlaczego odpada"): its first cell is wording the answer rejects, not a quote from the files (live 2026-12-25).
 */
function rejectedStatement(text: string, start: number, end: number): boolean {
  const lineStart = text.lastIndexOf("\n", start) + 1;
  if (!/^\s*\|\s*(?:\d+\s*\|)?[\s*_]*$/u.test(text.slice(lineStart, start)) || !/^[\s*_]*(?:\([^|\n]*\)\s*)?\|/u.test(text.slice(end, end + 200))) return false;
  const above = text.slice(0, lineStart).split("\n");
  let at = above.length - 2;
  while (at >= 0 && /^\s*\|/u.test(above[at]!)) at -= 1;
  const header = above[at + 1] ?? "";
  const title = above.slice(Math.max(0, at - 2), at + 1).join(" ");
  return /(?<![\p{L}])(?:odpada|odrzucon\p{L}*|niedopuszczaln\p{L}*|nie\s+(?:może|mogą|wolno|należy)\s+(?:zawiera|pisa|twierdzi|używ|podnosi)\p{L}*)/iu.test(`${title} ${header}`);
}

const RELIEF_LABEL = /(?:^|\n)[\s>#*_-]*(?:Żądanie|Petitum)(?:\s+(?:w|do)\s+(?:pozwie|pozwu|piśmie|pisma))?[\s*_:>]*$/u;
const RELIEF_TEMPLATE = /(?:^|\n)[\s>#*_-]*(?:Wzór|Proponowan\p{L}+|Jak\s+(?:sformułować|zapisać))\s+(?:treś\p{L}+\s+)?(?:żądani\p{L}+|petitum)[^\n„”]{0,40}[\s*_:>]*$/iu;
const RELIEF_WORDS = /^(?:wnoszę\s+)?o\s+(?:zasądz|ustaleni|nakazani|zobowiązani|uchyleni|oddaleni|zmian)/iu;

// Quotes without a marker: linked when found in a case document; flagged when attributed to
// a document yet found neither there nor in the thread or the case law read in this turn.
function linkUnmarkedQuotes(
  text: string,
  entries: ChunkEntry[],
  otherTexts: string[],
  draftText = ""
): { text: string; autoLinked: number; unsourced: number } {
  // A structured result (the document AST) is not prose: quotes in it are not touched.
  if (/^\s*[{[]/u.test(text)) return { text, autoLinked: 0, unsourced: 0 };
  let output = "";
  let cursor = 0;
  let autoLinked = 0;
  let unsourced = 0;
  UNMARKED_QUOTE.lastIndex = 0;
  let match: RegExpExecArray | null;
  const fences = [...text.matchAll(/^```[^\n]*\n[\s\S]*?^```/gmu)]
    .map((fence) => ({ start: fence.index, end: fence.index + fence[0].length }));
  const pleadings = [...text.matchAll(/^=== PISMO ===[^\n]*\n[\s\S]*?(?:^=== (?:KONIEC PISMA|CIĄG DALSZY) ===|(?![\s\S]))/gmu)]
    .map((block) => ({ start: block.index, end: block.index + block[0].length, text: block[0] }));
  const drafted = draftedAgreementSpans(text);
  while ((match = UNMARKED_QUOTE.exec(text)) !== null) {
    if (insideSpan(drafted, match.index + 1)) continue;
    const quote = (match[1] ?? match[2] ?? "").trim();
    const end = match.index + match[0].length;
    if (fences.some((fence) => match!.index >= fence.start && match!.index < fence.end)) continue;
    if (/^[*_]*\s*\[\[LEXDOC:/u.test(text.slice(end, end + 16))) continue;
    if (quote.split(/\s+/u).length < 4) continue;
    const found = entries.length ? findQuoteChunk(entries, quote) : undefined;
    if (found) {
      output += text.slice(cursor, end) + `[[LEXDOC:${found.entry.attachment.documentId}:${found.entry.chunk.index}]]`;
      cursor = end;
      autoLinked += 1;
      continue;
    }
    // "warunkiem jest „zapłata całej faktury w terminie”" of "pod warunkiem zapłaty całej faktury w terminie": the
    // sentence took the first word in its own case. Linked, and no longer shown as verbatim (live demand 2026-12-27:
    // the letter's file said "CYTAT NIEODNALEZIONY W AKTACH").
    const recast = entries.find((entry) => containsWithFirstWordRecast(entry.chunk.text, quote));
    if (recast) {
      output += text.slice(cursor, match.index) + quote + `[[LEXDOC:${recast.attachment.documentId}:${recast.chunk.index}]]`;
      cursor = end;
      autoLinked += 1;
      continue;
    }
    if (isFormula(quote) || !attributedToDocument(text, match.index, match.index + match[0].length)) continue;
    // Without any case file only words said to be a document's own are its quote ("Pozwana w piśmie … twierdzi: „…”",
    // "w umowie zapisano „…”"); a relief, a hypothetical clause or a term in quotation marks is the answer's
    // ("Zakaz „wszelkich wypowiedzi o deweloperze” byłby nieproporcjonalny"; benchmark cases, 2026-12-31).
    if (!entries.length && !SAID_BY_DOCUMENT.test(text.slice(Math.max(0, match.index - 60), match.index))) continue;
    // "przelewem na rachunek nr …, z tytułem „Zwrot pożyczki z 12.03.2026”": the title the payer is to write.
    if (/(?:\bz\s+tytułem|\btytu[łl]\p{L}*\s+(?:przelewu|wpłaty|płatności)|\bz\s+dopiskiem)\s*:?\s*[*_]*$/iu.test(text.slice(Math.max(0, match.index - 40), match.index))) continue;
    // "**Proponowane brzmienie tezy we wniosku dowodowym:** „na okoliczność…”": the answer's own proposal.
    // "Propozycja zapisu do pozwu:\n> „Powód kwestionuje karę…”" (live analysis 2026-12-31): the same, said with a noun.
    if (/(?<![\p{L}])(?:proponowan\p{L}*|propozycj\p{L}*|projekt\p{L}*|sugerowan\p{L}*)\s+(?:brzmieni\p{L}*|treś\p{L}*|tez\p{L}*|zapis\p{L}*|zdani\p{L}*|formuł\p{L}*|sformułowani\p{L}*|żądani\p{L}*|wniosk\p{L}*|klauzul\p{L}*)(?!\p{L})(?!\s+(?:z|ze|we?)\s+(?:e-?mail|pi[sś]m|umow|protok|korespond|aneks|wezwani|not))[^\n„”.]{0,80}:[*_\s>]*$/iu.test(text.slice(Math.max(0, match.index - 160), match.index))) continue;
    // "zmień żądanie albo dopisz: „Wnoszę o wstrzymanie wykonania wyroku”": words the answer tells the user to write;
    // asked to give their source, the model spent a whole round on them (live letter 2026-12-27).
    if (/(?<![\p{L}])(?:dopisz|wpisz|dodaj|wstaw|napisz)(?:\s+(?:zdanie|punkt|wiersz|słowa|w\s+piśmie|w\s+pkt\s+\S+))?\s*:\s*[*_]*$/iu.test(text.slice(Math.max(0, match.index - 60), match.index))) continue;
    // "**Wezwanie listem poleconym.** Przykład: „Wzywam do zapłaty 4 500 zł…”": a sample of the letter (live guide 2026-12-29).
    if (/(?<![\p{L}])(?:przykład(?:ow\p{L}+\s+(?:treść|brzmienie|zdanie))?|wzór|szablon|proponuję|treść\s+wezwania)\s*:\s*[*_]*$/iu.test(text.slice(Math.max(0, match.index - 60), match.index))) continue;
    // "**Do wezwania lub pozwu:** „12 000 zł wraz z odsetkami…”", "**Formuła do pozwu:** „…”": wording for the user's
    // own letter (both live cases of 2026-12-30).
    if (/(?:^|\n)[\s>#*_-]*(?:(?:Gotow\p{L}+\s+)?(?:formuła|zapis|zdanie|treść|sformułowanie)\s+)?do\s+(?:wezwania|pozwu|pisma|wniosku|umowy|sprzeciwu)(?:\s+(?:lub|albo|i|oraz)\s+(?:do\s+)?\p{L}+)?[*_\s]*:[*_\s>]*$/iu.test(text.slice(Math.max(0, match.index - 120), match.index))) continue;
    // "**Żądanie w pozwie**\n> „o zasądzenie od pozwanego kwoty 12 000 zł…”": the relief the answer proposes (live
    // AUTO 2026-12-29). A bare label counts only without case documents: with them it may head the opponent's claim.
    const heading = text.slice(Math.max(0, match.index - 160), match.index);
    if (RELIEF_WORDS.test(quote) && (RELIEF_TEMPLATE.test(heading) || (!entries.length && RELIEF_LABEL.test(heading)))) continue;
    // "Czy dostała Pani też decyzję, że „nie podlega Pani ubezpieczeniom”?": a question to the
    // user about a document's wording, not a quote from it (live C12-027). A quote given after
    // a colon ("pozwany napisał: „…”, prawda?") is still presented as the document's text.
    if (/^[^.!\n]*\?/u.test(text.slice(end, end + 200)) && !/:\s*[*_]*$/u.test(text.slice(Math.max(0, match.index - 4), match.index))) continue;
    // "[[LEXDOC…]] (tłum. robocze: „…”)": the answer's own translation of the foreign passage it quotes.
    if (TRANSLATION_BEFORE.test(text.slice(Math.max(0, match.index - 60), match.index)) || FOREIGN_SCRIPT_BEFORE.test(text.slice(Math.max(0, match.index - 500), match.index))) continue;
    if (rejectedStatement(text, match.index, end)) continue;
    // The application's own note under the answer quotes the ruling it has just checked (live 2026-12-29).
    if (/^⚠️ Kontrola aplikacji: [^\n]*Tekst dokumentu: $/u.test(text.slice(text.lastIndexOf("\n", match.index) + 1, match.index))) continue;
    if (otherTexts.some((other) => textContainsInflectedQuote(other, quote))) continue;
    // A report's table quotes the pleading itself ("zmieniam powództwo wobec pozwanej 1", the old wording and
    // the new one; live replica 2026-12-22): its own words, no case document's. A quote inside the pleading
    // is checked as before, also when the previous version already had it.
    if (!pleadings.some((block) => match!.index >= block.start && match!.index < block.end)) {
      if ([...pleadings.map((block) => block.text), draftText].some((own) => own && textContainsInflectedQuote(own, quote))) continue;
      // The file's own label („DRAFT — NIEZWERYFIKOWANY — NIE SKŁADAĆ DO SĄDU”).
      if (/^(?:DRAFT|PROJEKT)(?!\p{L})[^\p{Ll}]*$/u.test(quote)) continue;
    }
    // A digest shows the passage shortened: the quote may be in the full text.
    if (entries.some((entry) => entry.chunk.representation === "EXTRACTIVE_DIGEST")) continue;
    output += text.slice(cursor, end) + ` ${QUOTE_UNSOURCED_MARKER}`;
    cursor = end;
    unsourced += 1;
  }
  return { text: output + text.slice(cursor), autoLinked, unsourced };
}

export function documentCitationSystemPrompt(
  attachments: SessionDocumentAttachment[]
): string {
  if (attachments.length === 0) return "";
  return [
    "# LOCAL DOCUMENT CITATION PROTOCOL",
    "When you quote or closely rely on an attached local document, cite the exact chunk immediately after the relevant sentence or quotation using this internal marker:",
    "[[LEXDOC:<documentId>:<chunkIndex>]]",
    "Use only documentId and chunkIndex values present in LOCAL_DOCUMENT_CONTEXT.",
    "Never invent a document id, page, chunk, quote, or marker.",
    "A document only mentioned in the attached files (an annex listed in a letter, a pleading named by its date) but not itself attached: never state what it says or decides. Write that it is mentioned in the document that names it and that its content is not in the case file (live case: an opponent's letter not in the file was described as refusing payment).",
    "For a verbatim quotation, place the marker immediately after the closing quotation mark so the application can validate and highlight the exact passage.",
    "Quote a pleading, a letter or any case document word for word; mark omissions with [...]. A quotation not found in the document is shown to the user as not matching it.",
    "Markers are machine-readable metadata and will be replaced by clickable in-chat citations before presentation."
  ].join("\n");
}

// Which document a point or an amount is in, by its recognised kind ("porozumienie",
// "wezwanie"): a file name may carry personal data and is not sent.
const documentKinds = new WeakMap<SessionDocumentAttachment, DocumentKind>();
function documentKind(attachment: SessionDocumentAttachment): DocumentKind {
  let kind = documentKinds.get(attachment);
  if (!kind) {
    kind = classifyDocument({ text: attachment.chunks.map((chunk) => chunk.text).join("\n").slice(0, 6_000) });
    documentKinds.set(attachment, kind);
  }
  return kind;
}
const documentNames = new WeakMap<SessionDocumentAttachment, string>();
function documentName(attachment: SessionDocumentAttachment): string {
  let name = documentNames.get(attachment);
  if (!name) {
    const kind = documentKind(attachment);
    name = kind.category === "INNE" ? "dokument" : kind.label.split(/\s*[/(]/u)[0]!.trim();
    documentNames.set(attachment, name);
  }
  return name;
}

// One label per document across the answer ("pismo 2", not "Dokument 17" for the 17th link to
// the same file, a live case): its kind, numbered when several documents share it. No file name
// (it may carry personal data).
const documentLabels = new WeakMap<SessionDocumentAttachment, string>();
let labelAttachments: SessionDocumentAttachment[] = [];
function documentLabel(attachment: SessionDocumentAttachment): string {
  const known = documentLabels.get(attachment);
  if (known) return known;
  const name = documentName(attachment);
  const same = labelAttachments.filter((other) => documentName(other) === name);
  const label = same.length > 1 ? `${name} ${same.indexOf(attachment) + 1}` : name;
  documentLabels.set(attachment, label);
  return label;
}

// Some models write the marker with single brackets ("[LEXDOC:doc_x:1]") or put it alone on the
// line after the quote; left so, the raw token stood in the letter (a live case, 2026-11-20).
const SINGLE_MARKER = /(?<!\[)\[LEXDOC:((?:message:)?[^:\[\]\r\n]{1,180}):(\d{1,7})((?::(?:u|a)\d{1,4})?)\](?!\])/g;
const ORPHAN_MARKER_LINE = /[ \t]*\n[ \t]*(?:>[ \t]*)?(\[\[LEXDOC:[^\]\r\n]{1,200}\]\])[ \t]*(\.?)[ \t]*(?=\n|$)/g;

/** Single-bracket and stand-alone markers as the canonical marker after the quote they source. */
export function normalizeCitationMarkers(text: string): string {
  return text
    // ChatGPT's own mark for the same thing, in private-use characters ("citedoc_…chunk=1" in the answer, live test 2026-12-23).
    .replace(/[ \t]*\ue200([^\ue200\ue201]{0,600})\ue201/gu, (_mark, inner: string) => {
      const [, id, chunk] = /(doc_[a-f0-9]{24})(?:\ue202chunk=(\d{1,7}))?/u.exec(inner) ?? [];
      return id && chunk ? ` [[LEXDOC:${id}:${chunk}]]` : "";
    })
    .replace(/[\ue200-\ue20f]/gu, "")
    .replace(SINGLE_MARKER, "[[LEXDOC:$1:$2$3]]").replace(ORPHAN_MARKER_LINE, " $1$2");
}

export function processDocumentCitationMarkers(
  rawModelText: string,
  attachments: SessionDocumentAttachment[],
  options: {
    // Texts a quote may legitimately come from without a case document link: the thread
    // (the user's own words, earlier answers), case law and statute wording read in this turn.
    otherTexts?: string[];
    // The pleading's previous version: a report may quote it, the pleading's own quotes are still checked.
    draftText?: string | undefined;
  } = {}
): ProcessedDocumentCitations {
  preparing = true;
  try {
    return processMarkers(rawModelText, attachments, options);
  } finally {
    preparing = false;
    prepared.clear();
  }
}

function processMarkers(
  rawModelText: string,
  attachments: SessionDocumentAttachment[],
  options: { otherTexts?: string[]; draftText?: string | undefined }
): ProcessedDocumentCitations {
  const modelText = normalizeCitationMarkers(rawModelText);
  labelAttachments = attachments;
  const chunks = new Map<string, ChunkEntry>();
  for (const attachment of attachments) {
    for (const chunk of attachment.chunks) {
      chunks.set(`${attachment.documentId}:${chunk.index}`, {
        attachment,
        chunk
      });
    }
  }
  const entries = [...chunks.values()];
  const linked = linkUnmarkedQuotes(linkCaseMaterialSignatures(modelText, entries), entries, options.otherTexts ?? [], options.draftText);
  const units = linkDocumentUnits(linked.text, entries);
  const anchors = linkDocumentAnchors(units.text, entries);
  const text = anchors.text;
  let mismatched = 0;

  const citations: PublicDocumentCitation[] = [];
  let rejectedMarkers = 0;
  let output = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  MARKER.lastIndex = 0;

  while ((match = MARKER.exec(text)) !== null) {
    output += text.slice(cursor, match.index);
    const documentId = match[1] ?? "";
    const chunkIndex = Number(match[2]);
    const cited = chunks.get(`${documentId}:${chunkIndex}`);
    if (!cited || !Number.isInteger(chunkIndex)) {
      rejectedMarkers += 1;
      cursor = match.index + match[0].length;
      continue;
    }

    const citationId = `docref_${citations.length + 1}`;
    const marker = `[[LEXDOCREF:${citationId}]]`;
    const unit = match[3] === "u" ? Number(match[4]) : undefined;
    const anchor = match[3] === "a" ? anchors.list[Number(match[4])] : undefined;
    const quoted = unit === undefined && !anchor ? quoteBefore(text, match.index) : undefined;
    // The answer's own calculation in quotation marks is linked, not checked as the document's words.
    const quote = quoted && isFormula(quoted) && !locateQuote(cited.chunk.text, quoted) ? undefined : quoted;
    let resolved = cited;
    let location = unit !== undefined
      ? unitLocation(cited.chunk.text, unit)
      : anchor
        ? anchor.locate(cited.chunk.text)
        : locateQuote(cited.chunk.text, quote);
    if (quote && !location) {
      // Cited the wrong chunk: the link goes where the words actually are.
      const elsewhere = findQuoteChunk(entries, quote, documentId);
      if (elsewhere) {
        resolved = elsewhere.entry;
        location = elsewhere.location;
      }
    }
    // A case-material signature's link highlights the signature itself in the passage.
    const before = text.slice(Math.max(0, match.index - 80), match.index).trimEnd();
    const signature = !quote && before.endsWith(CASE_MATERIAL_MARKER_TEXT)
      ? SIGNATURE_BEFORE.exec(before.slice(0, -CASE_MATERIAL_MARKER_TEXT.length).trimEnd())?.[1]?.replace(/^sygn\.?\s*(?:akt\s*)?:?\s*/iu, "")
      : undefined;
    if (signature && !location) location = locateQuote(resolved.chunk.text, signature);
    const inflected = quote && !location ? locateInflected(resolved.chunk.text, quote) : undefined;
    if (inflected) location = inflected;
    const quoteFidelity = !quote || inflected
      ? undefined
      : location
        ? "EXACT" as const
        : cited.chunk.representation === "EXTRACTIVE_DIGEST"
          ? "DIGEST_UNCHECKED" as const
          : "NOT_FOUND" as const;
    if (quoteFidelity === "NOT_FOUND") mismatched += 1;
    const pageLabel = resolved.chunk.pageStart === resolved.chunk.pageEnd
      ? `s. ${resolved.chunk.pageStart}`
      : `s. ${resolved.chunk.pageStart}–${resolved.chunk.pageEnd}`;
    const citation: PublicDocumentCitation = {
      citationId,
      marker,
      label: unit !== undefined
        ? `${documentName(resolved.attachment)}, pkt ${unit}, ${pageLabel}`
        : anchor
          ? `${documentName(resolved.attachment)}, ${anchor.label}${anchor.money && sourceRank(documentKind(resolved.attachment)) === 3 ? " (podana w piśmie)" : ""}, ${pageLabel}`
          : `${documentLabel(resolved.attachment)}, ${pageLabel}`,
      ...(resolved.attachment.caseId
        ? { caseId: resolved.attachment.caseId }
        : {}),
      documentId: resolved.attachment.documentId,
      chunkIndex: resolved.chunk.index,
      pageStart: resolved.chunk.pageStart,
      pageEnd: resolved.chunk.pageEnd,
      contextText: resolved.chunk.text,
      ...(quote ? { quote } : {}),
      ...(quoteFidelity ? { quoteFidelity } : {}),
      ...(location
        ? {
            highlightStart: location.start,
            highlightEnd: location.end
          }
        : {})
    };
    citations.push(citation);
    output += quoteFidelity === "NOT_FOUND" ? `${marker} ${QUOTE_MISMATCH_MARKER}` : marker;
    cursor = match.index + match[0].length;
  }

  output += text.slice(cursor);
  return {
    text: output,
    citations,
    rejectedMarkers,
    quoteFindings: {
      autoLinked: linked.autoLinked + units.linked + anchors.list.length,
      mismatched,
      unsourced: linked.unsourced
    }
  };
}

/**
 * AUTO steps joined into one answer: each step numbers its links from docref_1, so the joined
 * text gets one numbering and all the steps' citations (real11, 2026-11-25: the first step's
 * links 1-33 opened the last step's passages and 34 on stayed raw markers).
 */
export function joinStepCitations(
  steps: Array<{ text: string; citations: PublicDocumentCitation[] }>
): { texts: string[]; citations: PublicDocumentCitation[] } {
  const citations: PublicDocumentCitation[] = [];
  const texts = steps.map((step) => {
    const renamed = new Map<string, string>();
    for (const citation of step.citations) {
      const citationId = `docref_${citations.length + 1}`;
      const marker = `[[LEXDOCREF:${citationId}]]`;
      renamed.set(citation.citationId, citationId);
      citations.push({ ...citation, citationId, marker });
    }
    // A marker with no citation in its own step cannot open anything: dropped.
    return step.text.replace(/\[\[LEXDOCREF:([^\]\r\n]{1,96})\]\]/gu, (_whole, id: string) => {
      const next = renamed.get(id);
      return next ? `[[LEXDOCREF:${next}]]` : "";
    });
  });
  return { texts, citations };
}

// The application's register and the disclaimers close each step's answer; joined, they repeated
// after every step (real11: four registers and eight disclaimers in one answer).
const STEP_FOOTER_START = /\n(?:-{3,}\s*\n+)?(?=(?:REJESTR DOKUMENTÓW \(prowadzony przez aplikację\)|REJESTR KROKÓW \(ST-FINAL|⚖️ \*\*Zastrzeżenie:\*\*|⚖️ Zastrzeżenie:))/u;

/** Each step's body, and the last register and disclaimers once, after all the steps. */
export function withSingleStepFooter(texts: string[]): { bodies: string[]; footer: string } {
  let footer = "";
  let registerFooter = "";
  const bodies = texts.map((text) => {
    const match = STEP_FOOTER_START.exec(text);
    if (!match) return text;
    const tail = text.slice(match.index).replace(/^\n(?:-{3,}\s*\n+)?/u, "").trim();
    footer = tail;
    if (tail.includes("REJESTR DOKUMENTÓW (prowadzony przez aplikację)")) registerFooter = tail;
    return text.slice(0, match.index).replace(/\n-{3,}\s*$/u, "").trimEnd();
  });
  // The register is the application's own record of the turn: kept even when a later step has
  // only the disclaimers.
  const chosen = registerFooter && !footer.includes("REJESTR DOKUMENTÓW") ? `${registerFooter.split(/\n(?=⚖️)/u)[0]!.trimEnd()}\n\n${footer}` : footer;
  return { bodies, footer: chosen };
}
