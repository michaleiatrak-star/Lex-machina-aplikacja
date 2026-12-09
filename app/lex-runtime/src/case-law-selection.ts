// Reading a ruling by parts, after Leksio read_document_text (section, paragraphs, find, findMode,
// decisionScope; 2026-12-09) and the plugin's wspolne/wybor-tekstu.mjs: the operative part, the
// reasoning split by author at an explicit boundary ("Sąd Najwyższy zważył", "Skarga kasacyjna nie
// zasługuje na uwzględnienie"), phrases with neighbouring paragraphs, and the limits of review the
// court states. A selection is not a summary: the result says which phrases matched and where the
// gaps are. Without a boundary nothing is attributed to the court. Who says what is one mechanism
// for the semantic judge and this reader: court-roles.ts.

import { boundaryLine, reasoningRoles, rulingLevel } from "./court-roles.js";
import { actIdentity, actQueryKey, actResolver, settledAct, type ActSource } from "./act-identity.js";
import { signaturesIn } from "./court-of-signature.js";
import { signatureKey } from "./signature-key.js";

export { reasoningRoles, type ReasoningRoles } from "./court-roles.js";

export const SELECTION_MAX = 15_000;

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

export type RulingSection =
  | "operative" | "reasoning" | "dissent" | "own_reasoning" | "lower_court" | "party_arguments" | "unattributed" | "recalled" | "whole";
export const RULING_SECTIONS: readonly RulingSection[] = ["operative", "reasoning", "dissent", "own_reasoning", "lower_court", "party_arguments", "unattributed", "recalled", "whole"];

/** Paragraphs numbered from 1: non-empty lines; a long text held on one line is split at sentence ends. */
export function paragraphs(text: string): string[] {
  const lines = String(text ?? "").replace(/\r/gu, "").split(/\n+/u).map((line) => line.trim()).filter(Boolean);
  if (lines.length >= 3 || String(text).length < 3_000) return lines;
  return lines.flatMap((line) => line.split(/(?<=[.;:])\s+(?=(?:\d+\.\s+)?\p{Lu})/u)).map((part) => part.trim()).filter(Boolean);
}

/** "48-60,84-92,7" to sorted numbers; a malformed range is null. */
export function paragraphRanges(spec: string, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of spec.split(",").map((item) => item.trim()).filter(Boolean)) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/u.exec(part);
    if (!match) return null;
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    if (from < 1 || to < from) return null;
    for (let index = from; index <= Math.min(to, max); index += 1) out.add(index);
  }
  return [...out].sort((a, b) => a - b);
}

/** findMode normalized: no case, whitespace, quotes, hyphens, line-end hyphenation or punctuation. */
export const normalizeForFind = (value: string): string =>
  String(value ?? "").toLocaleLowerCase("pl").replace(/(\p{L})-\s+(\p{L})/gu, "$1$2").replace(/[\s\p{P}\p{S}]+/gu, "");

export type Excerpt = { from: number; to: number; gapBefore: boolean; text: string };
export type Selection = {
  paragraphsTotal: number;
  error?: string;
  phrases?: Array<{ phrase: string; paragraphs: number[]; matchedAs: "exact" | "normalized" | null }>;
  excerpts: Excerpt[];
  hasMore: boolean;
};

export function select(
  text: string,
  options: { paragraphs?: string; find?: readonly string[]; context?: number; findMode?: "exact" | "normalized"; max?: number }
): Selection {
  const all = paragraphs(text);
  const chosen = new Set<number>();
  const context = Math.max(0, Math.min(5, options.context ?? 1));
  let error: string | undefined;
  if (options.paragraphs) {
    const numbers = paragraphRanges(options.paragraphs, all.length);
    if (!numbers) error = `Malformed paragraphs: ${options.paragraphs} (e.g. 12-20,35)`;
    else numbers.forEach((number) => chosen.add(number));
  }
  const find = options.find ?? [];
  const phrases = find.map((phrase) => {
    const hits: number[] = [];
    let matchedAs: "exact" | "normalized" | null = null;
    const exact = phrase.toLocaleLowerCase("pl");
    all.forEach((paragraph, index) => { if (paragraph.toLocaleLowerCase("pl").includes(exact)) hits.push(index + 1); });
    if (hits.length) matchedAs = "exact";
    else if (options.findMode === "normalized") {
      const wanted = normalizeForFind(phrase);
      // A phrase may cross a paragraph boundary: adjacent pairs are checked too.
      all.forEach((paragraph, index) => {
        if (normalizeForFind(paragraph).includes(wanted)) hits.push(index + 1);
        else if (index + 1 < all.length && normalizeForFind(`${paragraph} ${all[index + 1]}`).includes(wanted)) hits.push(index + 1, index + 2);
      });
      if (hits.length) matchedAs = "normalized";
    }
    for (const hit of hits) for (let near = hit - context; near <= hit + context; near += 1) if (near >= 1 && near <= all.length) chosen.add(near);
    return { phrase, paragraphs: [...new Set(hits)], matchedAs };
  });
  const max = options.max ?? SELECTION_MAX;
  const excerpts: Excerpt[] = [];
  let length = 0;
  let hasMore = false;
  for (const number of [...chosen].sort((a, b) => a - b)) {
    const paragraph = all[number - 1]!;
    if (length + paragraph.length > max) { hasMore = true; break; }
    length += paragraph.length;
    const last = excerpts.at(-1);
    if (last && last.to === number - 1) { last.to = number; last.text += `\n${paragraph}`; }
    else excerpts.push({ from: number, to: number, gapBefore: number > 1 && (!last || last.to < number - 1), text: paragraph });
  }
  return { paragraphsTotal: all.length, ...(error ? { error } : {}), ...(find.length ? { phrases } : {}), excerpts, hasMore };
}

// The reasoning heading, also spaced out ("U Z A S A D N I E N I E") or with a suffix ("Uzasadnienie faktyczne").
const REASONING = /^(?:U\s*Z\s*A\s*S\s*A\s*D\s*N\s*I\s*E\s*N\s*I\s*E|Uzasadnienie)(?![\p{L}\d]).{0,40}$/u;
const DISSENT = /^Zdanie\s+odrębne(?![\p{L}\d])/iu;

/** The operative part, the reasoning and a dissenting opinion, split at line headings. */
export function rulingParts(text: string): { operative: string | null; reasoning: string | null; dissent: string | null } {
  const lines = String(text ?? "").replace(/\r/gu, "").split("\n");
  let reasoningAt = lines.findIndex((line) => REASONING.test(line.trim()));
  // A text held on one line: the heading inside it.
  if (reasoningAt < 0 && lines.length < 3) {
    const flat = String(text ?? "");
    const at = flat.search(/(?<=[.)\]]\s+)U\s?Z\s?A\s?S\s?A\s?D\s?N\s?I\s?E\s?N\s?I\s?E(?![\p{L}\d])/u);
    if (at > 0) {
      const dissentAt = flat.slice(at).search(/Zdanie\s+odrębne(?![\p{L}\d])/iu);
      const end = dissentAt >= 0 ? at + dissentAt : flat.length;
      return { operative: flat.slice(0, at).trim() || null, reasoning: flat.slice(at, end).trim() || null, dissent: dissentAt >= 0 ? flat.slice(end).trim() : null };
    }
  }
  const dissentAt = lines.findIndex((line, index) => index > reasoningAt && DISSENT.test(line.trim()));
  const end = dissentAt >= 0 ? dissentAt : lines.length;
  const cut = (from: number, to: number): string | null => lines.slice(from, to).join("\n").trim() || null;
  if (reasoningAt < 0) reasoningAt = -1;
  return {
    operative: cut(0, reasoningAt >= 0 ? reasoningAt : end),
    reasoning: reasoningAt >= 0 ? cut(reasoningAt, end) : null,
    dissent: dissentAt >= 0 ? cut(dissentAt, lines.length) : null
  };
}

/** All sections of a ruling's text, the reasoning's roles included. */
export function rulingSections(text: string, court = ""): Record<RulingSection, string | null> & { boundaryParagraph: number | null } {
  const parts = rulingParts(text);
  const roles = parts.reasoning ? reasoningRoles(paragraphs(parts.reasoning), court) : null;
  return {
    whole: text || null,
    operative: parts.operative,
    reasoning: parts.reasoning,
    dissent: parts.dissent,
    own_reasoning: roles?.own_reasoning ?? null,
    lower_court: roles?.lower_court ?? null,
    party_arguments: roles?.party_arguments ?? null,
    unattributed: roles?.unattributed ?? null,
    recalled: roles?.recalled ?? null,
    boundaryParagraph: roles?.boundaryParagraph ?? null
  };
}

/** The operative part and the reasoning split at the boundary of the court's own considerations
 * only (no sentence roles): the provision index reads every document with it. */
function ownSplit(text: string, court: string): { operative: string | null; reasoning: string | null; own: string | null; rest: string | null; boundaryParagraph: number | null } {
  const parts = rulingParts(text);
  if (!parts.reasoning) return { operative: parts.operative, reasoning: null, own: null, rest: null, boundaryParagraph: null };
  const all = paragraphs(parts.reasoning);
  const at = boundaryLine(all, court, rulingLevel(court, text));
  return {
    operative: parts.operative,
    reasoning: parts.reasoning,
    own: at >= 0 ? all.slice(at).join("\n") : null,
    rest: at >= 0 ? all.slice(0, at).join("\n") || null : null,
    boundaryParagraph: at >= 0 ? at + 1 : null
  };
}

const LIMITS = /w\s+granicach\s+(?:skargi|zaskarżenia|podstaw|kasacji|zażalenia|apelacji|wniosku|odwołania)|granic\p{L}*\s+(?:skargi kasacyjnej|zaskarżenia|rozpoznania)|związan\p{L}*\s+(?:podstawami|granicami|zarzutami)|z\s+urzędu\s+bierze\s+pod\s+uwagę|poza\s+(?:zakresem|granicami)\s+(?:rozpoznania|zaskarżenia|kontroli|sprawy|niniejszego)|nie\s+(?:był|jest|było|była)\s+(?:przedmiotem|uprawnion\p{L}*\s+do)|nie\s+(?:podlega|podlegał\p{L}*)\s+(?:ocenie|kontroli|badaniu)|pozostaj\p{L}*\s+poza|nie\s+(?:rozpoznawał|badał|oceniał|odniósł\s+się)|art\.\s*183\s*§\s*1\s*(?:p\.p\.s\.a|ustawy)|art\.\s*398\^?\s*13|art\.\s*536\s*k\.p\.k|art\.\s*378\s*§\s*1\s*k\.p\.c|art\.\s*433\s*§\s*1\s*k\.p\.k|art\.\s*555\s*(?:ust\.\s*1\s*)?(?:p\.z\.p|ustawy)/iu;

// A period after an abbreviation ("p.p.s.a.", "u.p.d.o.p.", "art.", "ust.", "Dz. U.") does not end a sentence.
const ABBREVIATION_END = /(?:(?:\p{Ll}{1,4}\.){2,}|(?<![\p{L}\d])(?:art|ust|pkt|lit|poz|nr|r|zm|sygn|tj|Dz|U|tzw|np|ok|godz|al|ul|św|im|par|zd|ww|j)\.)$/u;

/** Sentences of a text: split after "." or ";" before a capital, not after an abbreviation. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/(?<=[.;])\s+(?=\p{Lu})/u)) {
    if (out.length && ABBREVIATION_END.test(out[out.length - 1]!)) out[out.length - 1] += ` ${piece}`;
    else out.push(piece);
  }
  return out;
}

export type DecisionScope = { operative: string | null; limits: Array<{ paragraph: number; text: string }>; note: string };

/** The operative part and the reasoning's sentences on the limits of review (own reasoning only, at most 8). */
export function decisionScope(text: string, court = ""): DecisionScope {
  const parts = rulingParts(text);
  const reasoning = parts.reasoning ?? "";
  const { boundaryParagraph } = reasoningRoles(paragraphs(reasoning), court);
  const all = paragraphs(reasoning);
  // Logical paragraphs: lines broken mid-sentence joined (numbered by the first line).
  const logical: Array<{ paragraph: number; text: string }> = [];
  all.forEach((paragraph, index) => {
    const last = logical.at(-1);
    if (last && !/[.:;]\s*$/u.test(all[index - 1]!) && /^[\p{Ll}\d(„§]/u.test(paragraph)) last.text += ` ${paragraph}`;
    else logical.push({ paragraph: index + 1, text: paragraph });
  });
  const limits: DecisionScope["limits"] = [];
  for (const { paragraph, text: body } of logical) {
    // The lower court's limits of review are its own: only the deciding court's reasoning counts.
    if (boundaryParagraph && paragraph < boundaryParagraph) continue;
    for (const sentence of sentences(body)) if (LIMITS.test(sentence) && limits.length < 8) limits.push({ paragraph, text: sentence.slice(0, 500) });
  }
  return {
    operative: parts.operative ? parts.operative.slice(0, 1_500) : null,
    limits,
    note: limits.length
      ? "Limits of review stated in the reasoning: the ruling's holding does not reach beyond them. Do not cite it on an issue the court did not examine."
      : "The reasoning states no explicit limits of review; this does not mean the court examined every issue of the case (check the operative part and the grounds raised)."
  };
}

export const SELECTION_NOTE =
  "A selection is not a summary or the full reasoning: do not join a quotation across a gap (gapBefore), check phrases without hits, hasMore and the operative part. " +
  "A hit does not tell who wrote the sentence: cite the court's holding only from own_reasoning; lower_court, party_arguments and unattributed are not the deciding court's position.";

// ── Reference kind of a provision in a ruling (after Leksio get_provision_materials referenceKinds).

export type ReferenceKind = "questions" | "interprets" | "applies" | "cites";

const QUESTIONS = /pytani\p{L}*\s+(?:prawn\p{L}*|prejudycjaln\p{L}*)|zagadnieni\p{L}*\s+prawn\p{L}*\s+(?:budząc|wymagając)|przedstawi\p{L}*\s+(?:do\s+rozstrzygnięcia|Trybunałowi|składowi)|zgodnoś\p{L}*\s+z\s+(?:Konstytucj|art\.)/iu;
const INTERPRETS = /wykładni\p{L}*|należy\s+rozumieć|należy\s+interpretować|użyt\p{L}*\s+w\s+(?:tym\s+)?przepisie|pojęci\p{L}*|znaczeni\p{L}*|oznacza\s+(?:to|że)|rozumie\s+się|ratio\s+legis|zakres\p{L}*\s+(?:zastosowania|normy|przepisu)/iu;
const APPLIES = /na\s+podstawie|w\s+zw\.\s+z|w\s+związku\s+z|stosownie\s+do|zgodnie\s+z|w\s+myśl|przesłank\p{L}*|spełni\p{L}*|naruszeni\p{L}*|narusz\p{L}*|zastosow\p{L}*|orzek\p{L}*|uchyli\p{L}*|oddali\p{L}*|zasądz\p{L}*|skaza\p{L}*/iu;

// Whether the sentence says the provision was changed: repealed ("został uchylony", "utracił moc",
// "w brzmieniu sprzed uchylenia") or amended ("w brzmieniu nadanym", "znowelizowany", "po zmianie").
// A court quashing a judgment ("uchylił zaskarżony wyrok") is neither.
export type ReferenceChange = "amended" | "repealed";
const REPEALED = /(?:został\p{L}*|zostaje|zostały|zostanie)\s+uchylon\p{L}*|uchylon\p{L}*\s+z\s+dniem|utraci\p{L}*\s+moc|utrat\p{L}*\s+mocy|sprzed\s+(?:jego\s+|ich\s+)?uchyleni\p{L}*|przed\s+(?:jego\s+|ich\s+)?uchyleniem|po\s+(?:jego\s+|ich\s+)?uchyleniu|uchylon\p{L}*\s+(?:już\s+)?(?:art\.|przepis|ust\.|pkt)|(?:art\.|przepis\p{L}*|ust\.\s*\d+\p{L}*|pkt\s*\d+\p{L}*)\s+(?:\S+\s+){0,3}uchylon\p{L}*\s+(?:przez|ustaw|z\s+dniem)|(?:w\s+)?uchylon\p{L}*\s+(?:obecnie\s+)?brzmieni/iu;
const AMENDED = /w\s+brzmieniu\s+(?:nadanym|obowiązującym\s+(?:do|przed|od|po)|sprzed|przed|po|zmienionym|ustalonym)|znowelizowan\p{L}*|nowelizacj\p{L}*|nowel\p{L}*\s+(?:z\s+dnia|ustaw)|(?:został\p{L}*|zostały|zostanie)\s+zmienion\p{L}*|zmienion\p{L}*\s+(?:z\s+dniem|przez\s+art|ustaw)|po\s+(?:jego\s+|ich\s+)?zmian\p{L}*|przed\s+(?:jego\s+|ich\s+)?zmian\p{L}*|nadan\p{L}*\s+(?:mu|im)\s+(?:nowe\s+)?brzmieni/iu;

/** Whether a sentence says the provision it names was repealed or amended; null otherwise. */
export function referenceChange(sentence: string): ReferenceChange | null {
  // A repeal of a law, not of a decision or enforcement step ("czynności egzekucyjne zostały uchylone",
  // "utrata mocy orzeczenia referendarza"): a law named just before, or "mocy obowiązującej".
  const repeal = REPEALED.exec(sentence);
  if (repeal) {
    const before = sentence.slice(Math.max(0, repeal.index - 90), repeal.index + repeal[0].length);
    const after = sentence.slice(repeal.index + repeal[0].length, repeal.index + repeal[0].length + 30);
    const subject = sentence.slice(Math.max(0, repeal.index - 60), repeal.index);
    if (!/^\s*(?:orzeczeni|postanowieni|decyzj|wyrok|nakaz|zarządzeni)/iu.test(after) && !/(?:czynnoś|decyzj|postanowieni|wyrok|orzeczeni|nakaz|zarządzeni|zabezpieczeni|mandat)\p{L}*\s+(?:\S+\s+){0,2}$/iu.test(subject) && (/(?:art\.|przepis|ustaw|rozporządzeni|§|ust\.|pkt|uchwał|kodeks|planu|plany|planów|regulacj)/iu.test(before) || /^\s*obowiązując/iu.test(after))) return "repealed";
  }
  if (AMENDED.test(sentence)) return "amended";
  return null;
}

/** The kind of a reference from the sentence that holds it: questions, interprets, applies, or merely cites. */
export function referenceKind(sentence: string): ReferenceKind {
  if (QUESTIONS.test(sentence)) return "questions";
  if (INTERPRETS.test(sentence)) return "interprets";
  if (APPLIES.test(sentence)) return "applies";
  return "cites";
}

/** "art. 16 ust. 1 pkt 4" in the text: units exact (pkt 4 is not pkt 40), spaces and "ust."/"ust" free. */
export function provisionPattern(provision: string): RegExp | null {
  const match = /^\s*art\.?\s*(\d+[a-z]*)(?:\s*(?:ust\.?|§)\s*(\d+[a-z]*))?(?:\s*pkt\.?\s*(\d+[a-z]*))?(?:\s*lit\.?\s*([a-z]+))?\s*$/iu.exec(provision);
  if (!match) return null;
  const [, article, paragraph, point, letter] = match;
  const unit = (prefix: string, value: string | undefined): string => (value ? `\\s*${prefix}\\s*${escape(value)}(?![\\p{L}\\d])` : "");
  return new RegExp(
    `(?<![\\p{L}\\d])art\\.?\\s*${escape(article!)}(?![\\p{L}\\d])${unit("(?:ust\\.?|§)", paragraph)}${unit("pkt\\.?", point)}${unit("lit\\.?", letter)}`,
    "giu"
  );
}

export type ProvisionReference = { kind: ReferenceKind; change?: ReferenceChange; role: "own_reasoning" | "operative" | "other"; sentence: string };

/**
 * References to a provision in a ruling, each with its kind and the section that holds it (the
 * court's own reasoning, the operative part, or another author's text), at most `limit`.
 */
export function provisionReferences(text: string, provision: string, court = "", act?: string, limit = 3): ProvisionReference[] {
  const pattern = provisionPattern(provision);
  if (!pattern) return [];
  const sections = ownSplit(text, court);
  const actProbe = act ? act.toLocaleLowerCase("pl").replace(/\s+/gu, " ").trim() : "";
  const actWanted = act ? actQueryKey(act) : null;
  // The act asked: the one named right after the provision in the sentence ("u.p.d.o.p." for
  // "ustawa o podatku dochodowym od osób prawnych"), or its words in the sentence.
  // The act of a reference the text settles elsewhere counts too: "art. 15 ust. 1 i art. 16 u.p.d.o.p.", "(dalej: ustawa)".
  const acts = actWanted ? actResolver(text, REFERENCE) : null;
  const namesAct = (sentence: string): boolean => {
    if (sentence.toLocaleLowerCase("pl").includes(actProbe)) return true;
    if (!actWanted) return false;
    pattern.lastIndex = 0;
    for (const match of sentence.matchAll(pattern)) {
      if (actAfter(sentence.slice(match.index + match[0].length, match.index + match[0].length + 160)) === actWanted) return true;
      REFERENCE.lastIndex = 0;
      const at = [...sentence.matchAll(REFERENCE)].find((reference) => reference.index! <= match.index! && reference.index! + reference[0].length >= match.index! + match[0].length);
      if (at && settledAct(acts!(sentence, at.index!)) === actWanted) return true;
    }
    return false;
  };
  const found: ProvisionReference[] = [];
  const scan = (body: string | null, role: ProvisionReference["role"]): void => {
    if (!body) return;
    for (const sentence of sentences(body.replace(/\s+/gu, " "))) {
      if (found.length >= limit) return;
      pattern.lastIndex = 0;
      if (!pattern.test(sentence)) continue;
      // An act named: the sentence (or the next 200 characters after the provision) has to name it.
      if (actProbe && !namesAct(sentence)) continue;
      const change = referenceChange(sentence);
      found.push({ kind: referenceKind(sentence), ...(change ? { change } : {}), role, sentence: sentence.slice(0, 600) });
    }
  };
  scan(sections.operative, "operative");
  if (sections.boundaryParagraph) {
    scan(sections.own, "own_reasoning");
    scan(sections.rest, "other");
  } else scan(sections.reasoning ?? (sections.operative ? null : text), "other");
  return found;
}

// ── Provision index (held per document in the database: a provision is found by key, not by reading texts).

const KIND_RANK: Record<ReferenceKind, number> = { cites: 0, applies: 1, interprets: 2, questions: 3 };
const REFERENCE = /(?<![\p{L}\d])art\.?\s*(\d+[a-z]{0,3})(?![\p{L}\d])(?:\s*(ust\.?|§)\s*(\d+[a-z]{0,3})(?![\p{L}\d]))?(?:\s*pkt\.?\s*(\d+[a-z]{0,3})(?![\p{L}\d]))?(?:\s*lit\.?\s*([a-z]{1,2})(?![\p{L}\d]))?/giu;

/** The index key of a provision: "art. 16 ust. 1 pkt 4" to "16 ust 1 pkt 4 " (prefix of its sub-units' keys); null when not one. */
export function provisionKey(provision: string): string | null {
  const match = /^\s*art\.?\s*(\d+[a-z]{0,3})(?:\s*(ust\.?|§)\s*(\d+[a-z]{0,3}))?(?:\s*pkt\.?\s*(\d+[a-z]{0,3}))?(?:\s*lit\.?\s*([a-z]{1,2}))?\s*$/iu.exec(provision);
  return match ? keyOf(match) : null;
}

function keyOf(match: RegExpExecArray | RegExpMatchArray): string {
  const [, article, mark, paragraph, point, letter] = match;
  const unit = mark?.startsWith("§") ? "par" : "ust";
  return `${article!.toLowerCase()} ${paragraph ? `${unit} ${paragraph.toLowerCase()} ` : ""}${point ? `pkt ${point.toLowerCase()} ` : ""}${letter ? `lit ${letter.toLowerCase()} ` : ""}`;
}

/** The index key of an act a person names: "u.p.d.o.p." and "ustawa o podatku dochodowym od osób prawnych" to "updop"; null when not one. */
export const actKey = (act: string): string | null => actQueryKey(act);
/** The index key of the act right after a provision in a ruling; null for none or "tej ustawy". */
const actAfter = (rest: string): string | null => {
  const key = actIdentity(rest);
  return key === "inna ustawa" ? null : key;
};

export type ProvisionIndexEntry = { key: string; act: string | null; kind: ReferenceKind; own: boolean; change?: ReferenceChange };

/** Every provision a ruling names, with its act abbreviation, strongest kind of reference and whether the court's own reasoning names it. */
export function provisionIndexEntries(text: string, court = ""): ProvisionIndexEntry[] {
  const sections = ownSplit(text, court);
  const acts = actResolver(text, REFERENCE);
  const entries = new Map<string, ProvisionIndexEntry>();
  const scan = (body: string | null, own: boolean): void => {
    if (!body) return;
    for (const sentence of sentences(body.replace(/\s+/gu, " "))) {
      if (!/art\.?\s*\d/iu.test(sentence)) continue;
      const kind = referenceKind(sentence);
      const change = referenceChange(sentence);
      for (const match of sentence.matchAll(REFERENCE)) {
        const key = keyOf(match);
        const act = settledAct(acts(sentence, match.index ?? 0)) ?? actAfter(sentence.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 160));
        const id = `${key}|${act ?? ""}`;
        const held = entries.get(id);
        if (!held) entries.set(id, { key, act, kind, own, ...(change ? { change } : {}) });
        else {
          if (KIND_RANK[kind] > KIND_RANK[held.kind]) held.kind = kind;
          held.own ||= own;
          if (change && held.change !== "repealed") held.change = change;
        }
        if (entries.size >= 400) return;
      }
    }
  };
  // The operative part is the deciding court's own text when the reasoning is apart from it.
  scan(sections.reasoning ? sections.operative : null, true);
  if (sections.boundaryParagraph) {
    scan(sections.own, true);
    scan(sections.rest, false);
  } else scan(sections.reasoning ?? text, false);
  return [...entries.values()];
}

// ── Outgoing references (after Leksio's related documents of a ruling): the provisions, acts and
// rulings it names, each with the sentence that names it and whether that is the court's own text.

// actFrom: how the act was found when the words right after the provision do not name it.
export type OutgoingProvision = { provision: string; act: string | null; actFrom?: Exclude<ActSource, "named" | "context">; kind: ReferenceKind; change?: ReferenceChange; own: boolean; sentence: string };
// reviewed: the decision under review ("skarga kasacyjna od wyroku WSA ... sygn. akt ...").
export type RulingStance = "reviewed" | "follows" | "departs" | "cites";
export type OutgoingRuling = { signature: string; court: string; stance: RulingStance; own: boolean; sentence: string };
export type OutgoingReferences = { provisions: OutgoingProvision[]; acts: Array<{ act: string; provisions: number }>; rulings: OutgoingRuling[]; attributed: boolean; truncated: boolean };

// The act after the provision: an abbreviation ("k.c.", "u.p.d.o.p.") or its name ("ustawy z dnia ... o podatku ...", "Konstytucji RP").
const ACT_NAMED = /^\s*(?:(?:ust|pkt|lit|zd|§)\.?\s*[\d\w]{1,4}\s*)*(?:(?:i|oraz|w\s+zw\.\s+z)\s+[^,;]{0,30}?)?(?:((?:\p{Ll}{1,6}\.\s?){2,7})|((?:ustaw\p{L}*|rozporządzeni\p{L}*|Konstytucji|Kodeksu|kodeksu|dyrektyw\p{L}*|Ordynacji)(?:\s+z\s+dnia\s+\d{1,2}\s+\p{L}+\s+\d{4}\s*r\.)?(?:\s+(?:o|w\s+sprawie|[-–]|RP|Rzeczypospolitej\s+Polskiej|cywilnego|karnego|pracy|postępowania\s+\p{L}+|podatkow\p{L}*|rodzinnego\s+i\s+opiekuńczego|spółek\s+handlowych|Rady|Parlamentu|\p{Lu}\p{Ll}+)[^,;()]{0,110})?))/u;
const FOLLOWS = /podziel\p{L}*|(?:zgodnie|w\s+zgodzie)\s+z\s+(?:poglądem|stanowiskiem|wyrok|uchwał|orzecz)|w\s+ślad\s+za|utrwalon\p{L}*|ugruntowan\p{L}*|aprob\p{L}*|trafnie\s+(?:wskazał|przyjął|uznał)|pogląd\p{L}*\s+(?:ten\s+)?(?:przyjęt|wyrażon|prezentowan)\p{L}*\s+(?:w\s+(?:niniejszej\s+)?sprawie|w\s+orzecznictwie|przez\s+(?:Sąd|NSA|SN))|analogiczn\p{L}*|podobnie\s+(?:w|NSA|SN|Sąd)|jak\s+(?:trafnie\s+)?(?:wskazał|przyjął|stwierdził|podkreślił)|(?:por|zob|tak)\.?\s*(?:też|również|:)?\s*(?:wyrok|uchwał|postanowieni)/iu;
const REVIEWED = /(?:skarg\p{L}*\s+kasacyjn\p{L}*|apelacj\p{L}*|zażaleni\p{L}*|kasacj\p{L}*|odwołani\p{L}*)\s+(?:\S+\s+){0,8}?od\s+(?:wyroku|postanowienia|nakazu|decyzji)|zaskarżon\p{L}*\s+(?:wyrok\p{L}*|postanowieni\p{L}*)/iu;
const DEPARTS = /nie\s+podziel\p{L}*|odmienn\p{L}*\s+(?:pogląd|stanowisk)|odstąpi\p{L}*\s+od|nie\s+(?:zasługuje|można\s+zgodzić)|krytycz\p{L}*|nie\s+jest\s+(?:trafn|zasadn)|inaczej\s+niż/iu;

const provisionLabel = (key: string): string => `art. ${key.trim().replace(/\bpar (\S+)/u, "§ $1").replace(/\bust (\S+)/u, "ust. $1").replace(/\blit (\S+)/u, "lit. $1")}`;
const actLabel = (named: RegExpExecArray | null): string | null => {
  if (!named) return null;
  if (named[1]) return named[1].replace(/\s+/gu, "");
  // The name ends where the sentence goes on ("... o podatku dochodowym od osób prawnych tak, jak ...").
  const name = named[2]!.replace(/\s+/gu, " ").replace(/\s*\(?Dz\.\s*U\..*$/u, "")
    .replace(/\s(?:tak|jak|któr\p{L}*|jest|są|ma|mają|należy|nie|w\s+zw\.|w\s+związku|w\s+brzmieniu|stanowi\p{L}*|przewiduj\p{L}*|stosuj\p{L}*|zgodnie|oraz\s+art|i\s+art|dalej|zwan\p{L}*|wskazuj\p{L}*|określ\p{L}*)(?![\p{L}]).*$/u, "")
    .replace(/[\s,.;–-]+$/u, "").trim();
  // A bare "ustawy" is the act the ruling named earlier ("dalej: ustawa"): no name to give.
  return /\s/u.test(name) || /^Konstytucji$/u.test(name) ? name.slice(0, 160) : null;
};

/** The provisions, acts and rulings a ruling names (other than itself), with their sentences; the court's own text first. */
export function outgoingReferences(text: string, court = "", ownSignatures: readonly string[] = [], limit = 80): OutgoingReferences {
  const sections = ownSplit(text, court);
  const resolve = actResolver(text, REFERENCE);
  // An act's name as the ruling writes it, for the provisions whose act the text settles elsewhere.
  const nameOf = new Map<string, string>();
  const settledKeys = new Map<OutgoingProvision, string>();
  const own = new Set(ownSignatures.map(signatureKey));
  const provisions = new Map<string, OutgoingProvision>();
  const rulings = new Map<string, OutgoingRuling>();
  let truncated = false;
  const scan = (body: string | null, isOwn: boolean): void => {
    if (!body) return;
    for (const sentence of sentences(body.replace(/\s+/gu, " "))) {
      const quote = sentence.slice(0, 500);
      if (/art\.?\s*\d/iu.test(sentence)) {
        const kind = referenceKind(sentence);
        const change = referenceChange(sentence);
        for (const match of sentence.matchAll(REFERENCE)) {
          const key = keyOf(match);
          const end = (match.index ?? 0) + match[0].length;
          const resolved = resolve(sentence, match.index ?? 0);
          const settled = settledAct(resolved);
          const named = actLabel(ACT_NAMED.exec(sentence.slice(end, end + 200)));
          // Not named at it: the act the text settles (a list's, an alias's, "tej ustawy"'s), by its key.
          const act = named ?? settled;
          const source = resolved?.source;
          const actFrom = !named && settled && (source === "alias" || source === "list" || source === "pointer") ? source : undefined;
          const id = `${key}|${settled ?? actAfter(sentence.slice(end, end + 160)) ?? named?.toLocaleLowerCase("pl") ?? ""}`;
          // The fullest name the ruling gives the act ("ustawy z dnia ... Prawo o ..." over "p.s.a.").
          if (named && settled && named.length > (nameOf.get(settled)?.length ?? 0)) nameOf.set(settled, named);
          const held = provisions.get(id);
          if (held) {
            if (KIND_RANK[kind] > KIND_RANK[held.kind]) held.kind = kind;
            if (change && held.change !== "repealed") held.change = change;
            continue;
          }
          if (provisions.size >= limit) { truncated = true; continue; }
          const item: OutgoingProvision = { provision: provisionLabel(key), act, ...(actFrom ? { actFrom } : {}), kind, ...(change ? { change } : {}), own: isOwn, sentence: quote };
          if (!named && settled) settledKeys.set(item, settled);
          provisions.set(id, item);
        }
      }
      for (const { signature, court: kind } of signaturesIn(sentence)) {
        const signatureId = signatureKey(signature);
        if (own.has(signatureId) || rulings.has(signatureId)) continue;
        if (rulings.size >= limit) { truncated = true; continue; }
        const stance: RulingStance = REVIEWED.test(sentence) ? "reviewed" : DEPARTS.test(sentence) ? "departs" : FOLLOWS.test(sentence) ? "follows" : "cites";
        rulings.set(signatureId, { signature, court: kind, stance, own: isOwn, sentence: quote });
      }
    }
  };
  // The deciding court's own text first, so a reference it shares with a party keeps the court's sentence.
  if (sections.reasoning) scan(sections.operative, true);
  if (sections.boundaryParagraph) {
    scan(sections.own, true);
    scan(sections.rest, false);
  } else scan(sections.reasoning ?? text, false);
  for (const [item, settled] of settledKeys) item.act = nameOf.get(settled) ?? item.act;
  // One entry per act, under its fullest name, whichever way each provision writes it.
  const acts = new Map<string, number>();
  for (const item of provisions.values()) {
    if (!item.act) continue;
    const settled = actQueryKey(item.act);
    const name = (settled && nameOf.get(settled)) || item.act;
    acts.set(name, (acts.get(name) ?? 0) + 1);
  }
  return {
    provisions: [...provisions.values()],
    acts: [...acts.entries()].sort((a, b) => b[1] - a[1]).map(([act, count]) => ({ act, provisions: count })),
    rulings: [...rulings.values()],
    attributed: sections.boundaryParagraph !== null,
    truncated
  };
}

// ── Interpretations (tax: EUREKA; ZUS), after Leksio read_document_text sections facts,
// applicant_position, authority_reasoning: the applicant's position is not the authority's.

export type InterpretationSection = "facts" | "question" | "applicant_position" | "authority_reasoning";
export const INTERPRETATION_SECTIONS: readonly InterpretationSection[] = ["facts", "question", "applicant_position", "authority_reasoning"];
const INTERPRETATION_READ = [...INTERPRETATION_SECTIONS, "unattributed"] as const;
/** The sections read from an interpretation (unattributed: no boundary of the authority's part). */
export function interpretationSectionName(section: string | undefined, interpretation: boolean): (typeof INTERPRETATION_READ)[number] | null {
  if (!section) return null;
  if ((INTERPRETATION_SECTIONS as readonly string[]).includes(section)) return section as InterpretationSection;
  return interpretation && section === "unattributed" ? "unattributed" : null;
}

const HEAD = "(?:^|(?<=[.:;!?)\\]”\"]\\s{0,3}|\\n\\s{0,3}))";
const FACTS = new RegExp(`${HEAD}(?:Treść wniosku dotycząca\\s+)?(?:Opis\\s+)?(?:stan(?:u|ów)?\\s+faktyczn\\p{L}*|zdarze(?:nia|ń|nie)\\s+przysz\\p{L}*)(?:\\s+(?:oraz|i|lub)\\s+(?:stan(?:u|ów)?\\s+faktyczn\\p{L}*|zdarze(?:nia|ń)\\s+przysz\\p{L}*))?\\s*[:.]?`, "iu");
const FACTS_ALT = new RegExp(`${HEAD}Opis sprawy\\s*[:.]?`, "iu");
const QUESTION = new RegExp(`${HEAD}Pytani(?:e|a)(?:\\s+(?:w zakresie|dotyczące|zgodnie z)[^.:?]{0,120}?)?\\s*(?:\\(?(?:nr\\s*)?\\d+\\)?\\s*)?[:.]?\\s*(?=\\p{Lu}|\\d|„|$)`, "u");
const APPLICANT = new RegExp(`${HEAD}(?:(?:Państwa|Pana|Pani|Wnioskodawc\\p{L}*|Spółki|Strony)\\s+stanowisko(?:\\s+w\\s+sprawie)?|Stanowisko\\s+(?:Wnioskodawc\\p{L}*|Państwa|Pana|Pani|Spółki|Strony|Zainteresowan\\p{L}*)(?:\\s+w\\s+sprawie[^.:]{0,80})?)(?![\\p{L}\\d])\\s*[:.]?`, "iu");
// The authority's part, in this order: "Ocena stanowiska" (KIS and ZUS templates); its other
// headings; never a bare "Uzasadnienie", which in the KIS template is the applicant's own reasons
// under its position (EUREKA 643213, 643013: "Uzasadnienie stanowiska Wnioskodawcy").
const AUTHORITY = new RegExp(`${HEAD}Ocena\\s+stanowiska(?![\\p{L}\\d])`, "iu");
const AUTHORITY_ALT = new RegExp(`${HEAD}(?:Uzasadnienie\\s+interpretacji(?:\\s+indywidualnej)?|Stanowisko\\s+(?:organu|Dyrektora\\s+Krajowej|Zakładu|ZUS)|Uzasadnienie\\s+rozstrzygnięcia)(?![\\p{L}\\d])`, "iu");
const VERDICT_SENTENCE = /stanowisk\p{L}*[^]{0,400}?(?:jest|uznaje się za|należy uznać za)\s+(w\s+części\s+prawidłowe|nieprawidłowe|prawidłowe)/iu;
const INSTRUCTION = new RegExp(`${HEAD}(?:Pouczenie(?:\\s+o\\s+funkcji\\s+ochronnej)?|Dodatkowe\\s+informacje|Informacja\\s+o\\s+zakresie\\s+rozstrzygnięcia|POUCZENIE)(?![\\p{L}\\d])`, "u");

function firstAfter(pattern: RegExp, text: string, from: number): number {
  if (from < 0) return -1;
  const at = text.slice(from).search(pattern);
  return at < 0 ? -1 : from + at;
}

export type InterpretationParts = Record<InterpretationSection, string | null> & {
  verdict: "prawidłowe" | "nieprawidłowe" | "w części prawidłowe" | null;
  /** From the applicant's position on, when the authority's part has no heading (JST, older templates). */
  unattributed: string | null;
};

/**
 * The parts of an interpretation at its headings: the facts (or future event) as the applicant
 * describes them, the question, the applicant's position and the authority's assessment (from
 * "Ocena stanowiska"; without that heading, from the sentence that rates the position). A part
 * without its heading is null: nothing is attributed to the authority by guess.
 */
export function interpretationSections(text: string): InterpretationParts {
  const body = String(text ?? "");
  let facts = firstAfter(FACTS, body, 0);
  if (facts < 0) facts = firstAfter(FACTS_ALT, body, 0);
  const question = firstAfter(QUESTION, body, Math.max(0, facts));
  const applicant = firstAfter(APPLICANT, body, Math.max(0, question, facts));
  let authority = firstAfter(AUTHORITY, body, Math.max(0, applicant));
  if (authority < 0) authority = firstAfter(AUTHORITY_ALT, body, Math.max(0, applicant));
  if (authority < 0 && applicant >= 0) {
    const rated = firstAfter(VERDICT_SENTENCE, body, applicant + 40);
    // The sentence's start: back to the previous sentence end.
    if (rated >= 0) authority = Math.max(applicant + 40, body.lastIndexOf(". ", rated) + 2);
  }
  const end = firstAfter(INSTRUCTION, body, Math.max(0, authority, applicant));
  const starts = [facts, question, applicant, authority, end].map((value) => (value < 0 ? null : value));
  const cut = (index: number): string | null => {
    const from = starts[index];
    if (from === null || from === undefined) return null;
    const next = starts.slice(index + 1).find((value): value is number => value !== null && value > from) ?? body.length;
    return body.slice(from, next).trim() || null;
  };
  // The rating in the heading ("Interpretacja indywidualna – stanowisko prawidłowe"), else in the
  // authority's part only: the applicant's text may rate another position.
  const authorityText = cut(3);
  // The heading's part: before the first section (or "UZASADNIENIE"), at most 1 500 characters.
  const firstPart = [facts, question, applicant, body.search(/(?:^|\s)U\s?Z\s?A\s?S\s?A\s?D\s?N\s?I\s?E\s?N\s?I\s?E(?![\p{L}\d])/u)].filter((value) => value > 0);
  const header = body.slice(0, Math.min(1_500, ...firstPart));
  const verdictMatch = /stanowisko\s+(w\s+części\s+prawidłowe|nieprawidłowe|prawidłowe)/iu.exec(header) ?? VERDICT_SENTENCE.exec(header) ?? (authorityText ? VERDICT_SENTENCE.exec(authorityText.slice(0, 2_000)) : null);
  const verdict = verdictMatch ? (verdictMatch[1]!.toLocaleLowerCase("pl").replace(/\s+/gu, " ") as InterpretationParts["verdict"]) : null;
  // No boundary of the authority's part: the text from the applicant's position on is not the
  // applicant's alone (EUREKA 717125, a municipality's interpretation): it is left unattributed.
  const bounded = authorityText !== null;
  return { facts: cut(0), question: cut(1), applicant_position: bounded ? cut(2) : null, authority_reasoning: authorityText, verdict, unattributed: bounded ? null : cut(2) };
}

export const INTERPRETATION_NOTE =
  "An interpretation answers the applicant's facts and question; applicant_position is the applicant's view, not the authority's (cite it as the authority's only where authority_reasoning adopts it, e.g. verdict prawidłowe). " +
  "It binds only in the applicant's case and covers only the facts described: check facts before relying on it.";
