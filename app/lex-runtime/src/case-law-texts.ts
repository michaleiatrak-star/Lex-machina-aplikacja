import { signatureKey } from "./signature-key.js";
import { sharedCaseLawDatabase, type CaseLawCard, type CaseLawSource } from "./case-law-db.js";
import { COPY_NOTE } from "./case-law-copies.js";
import { interpretationSubject } from "./interpretation-subject.js";
import { actKey, DEPARTS, rulingOutcome, type RulingOutcome, outgoingReferences, decisionScope, INTERPRETATION_NOTE, INTERPRETATION_SECTIONS, interpretationSectionName, interpretationSections, provisionKey, provisionPattern, provisionReferences, rulingSections, RULING_SECTIONS, select, SELECTION_MAX, SELECTION_NOTE, type ReferenceChange, type ReferenceKind, type RulingSection } from "./case-law-selection.js";
// Long rulings for the model, as the chat reads them: the beginning (court, composition,
// operative part) and the passages around what the case file quotes from that ruling, with the
// rest read in portions by read_case_law_text (user, 2026-11-12: fragments instead of higher
// limits; a higher limit lengthens every model round, and the chat reads a long text in parts).

export const CASE_TEXT_BUDGET = 15_000;
// A local model (Bielik, Mistral: a small context window) gets shorter excerpts.
export const LOCAL_CASE_TEXT_BUDGET = 5_000;
export const CASE_TEXT_PORTION = 15_000;
const HEAD = 3_000;
const WINDOW = 1_500;

type Held = { signature: string; source: string; text: string; court?: string; copy?: boolean; document?: string };

/** The mark of a text read from an open copy, not yet from the official source (case-law-copies.ts). */
const copyMark = (entry: Held): Record<string, string> => ({
  ...(entry.document ? { document: entry.document } : {}),
  ...(entry.copy ? { origin: "COPY", copyNote: COPY_NOTE } : {})
});
const held = new Map<string, Held>();
const key = signatureKey;

/** A ruling's full text read in this run (SN, SAOS, WSD portal), for read_case_law_text. */
export function holdCaseLawText(signature: string, source: string, text: string, origin: { document?: string | undefined; court?: string | undefined } = {}): void {
  if (text) held.set(key(signature), { signature, source, text, ...(origin.document ? { document: origin.document } : {}), ...(origin.court ? { court: origin.court } : {}) });
}

/** Which document is held under a signature in this run, and how long it is. */
export function heldDocument(signature: string): { document: string | undefined; chars: number } | null {
  const entry = held.get(key(signature));
  return entry ? { document: entry.document, chars: entry.text.length } : null;
}

/** Words of a court's name without their endings ("Sądu Apelacyjnego w Poznaniu" and "Sąd Apelacyjny w Poznaniu"). */
const courtWords = (court: string): string[] => flat(court).replace(/[^\p{L}\s]/gu, " ").split(/\s+/u).filter((word) => word.length > 3 && !/^sąd(?:u|owi|em|zie)?$/u.test(word)).map((word) => word.slice(0, 5));
const sameCourt = (asked: string, court: string | undefined): boolean => {
  const has = new Set(courtWords(court ?? ""));
  const words = courtWords(asked);
  return words.length > 0 && words.every((word) => has.has(word));
};
// A record of the portal with the header alone is no ruling to read when another court's text stands under the same number.
const SHORTEST_RULING = 1_500;

function storedRulings(signature: string) {
  return (sharedCaseLawDatabase()?.bySignature(signature) ?? [])
    .filter((row) => row.text && row.card.source !== "SAOS")
    .sort((a, b) => Number(Boolean(a.card.origin)) - Number(Boolean(b.card.origin)) || Number(b.text!.length >= SHORTEST_RULING) - Number(a.text!.length >= SHORTEST_RULING));
}

/** Rulings of other courts under the same number: each court numbers its own ("I ACa 1163/17" of Kraków and of Poznań). */
function otherCourts(signature: string, chosen: string | undefined): { sameSignatureElsewhere?: Array<{ court: string; date: string | null; url: string | null }>; sameSignatureNote?: string } {
  const seen = new Set([flat(chosen ?? "")]);
  const others = storedRulings(signature).filter((row) => !seen.has(flat(row.card.court)) && seen.add(flat(row.card.court)));
  if (!others.length) return {};
  return {
    sameSignatureElsewhere: others.slice(0, 5).map((row) => ({ court: row.card.court, date: row.card.date, url: row.card.url })),
    sameSignatureNote: "Inny sąd ma orzeczenie pod tą samą sygnaturą. Jeśli chodzi o nie, wywołaj read_case_law_text z court; w odpowiedzi podaj sąd i datę."
  };
}

export function heldCaseLawText(signature: string, court?: string): Held | null {
  const entry = held.get(key(signature));
  if (entry && (!court || !entry.court || sameCourt(court, entry.court))) return entry;
  // Rulings downloaded into the server's database of official sources (case-law-sync.ts).
  // A document read from the official source comes before one held from an open copy.
  const rows = storedRulings(signature);
  const stored = court ? rows.find((row) => sameCourt(court, row.card.court)) : rows[0];
  return stored?.text ? { signature, source: stored.card.source, text: stored.text, court: stored.card.court, ...(stored.card.origin ? { copy: true } : {}) } : null;
}

const flat = (value: string): string => value.normalize("NFKC").replace(/\s+/gu, " ").toLocaleLowerCase("pl");

/** Quotations the case file attributes to this ruling: „…” within 600 characters after its signature. */
export function quotesForSignature(fileText: string, signature: string): string[] {
  const quotes: string[] = [];
  const at = (from: number) => fileText.indexOf(signature, from);
  for (let index = at(0); index >= 0; index = at(index + signature.length)) {
    const window = fileText.slice(index, index + 600);
    for (const match of window.matchAll(/„([^„”]{20,600})”/gu)) quotes.push(match[1]!);
  }
  return [...new Set(quotes)].slice(0, 8);
}

/**
 * The text whole when it fits the budget; otherwise its beginning and a window around each quote
 * found in it (by its first words), in their order, with the omitted parts named.
 */
export function caseTextExcerpt(text: string, quotes: readonly string[], budget = CASE_TEXT_BUDGET): { text: string; truncated: boolean; chars: number } {
  if (text.length <= budget) return { text, truncated: false, chars: text.length };
  const lower = flat(text);
  // flat() keeps the length only when the text has no runs of whitespace: positions are found
  // in the flattened text and the excerpt is cut from it.
  const ranges: Array<[number, number]> = [[0, HEAD]];
  for (const quote of quotes) {
    const probe = flat(quote).split(" ").slice(0, 8).join(" ");
    const found = probe.length > 15 ? lower.indexOf(probe) : -1;
    if (found >= 0) ranges.push([Math.max(0, found - WINDOW / 2), Math.min(lower.length, found + probe.length + WINDOW)]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1] + 200) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  const source = text.normalize("NFKC").replace(/\s+/gu, " ");
  let out = "";
  let cursor = 0;
  for (const [from, to] of merged) {
    if (out.length >= budget) break;
    if (from > cursor) out += `\n[… pominięto znaki ${cursor}–${from}; doczytaj read_case_law_text z offset=${from} …]\n`;
    out += source.slice(from, Math.min(to, from + budget - out.length));
    cursor = to;
  }
  if (cursor < source.length) out += `\n[… dalej od znaku ${cursor} z ${source.length}; doczytaj read_case_law_text z offset=${cursor} …]`;
  return { text: out, truncated: true, chars: source.length };
}

/** A portion of a held ruling for read_case_law_text. */
export function caseTextPortion(signature: string, offset: number, court?: string): string {
  const entry = heldCaseLawText(signature, court);
  if (!entry) return JSON.stringify({ status: "NOT_HELD", signature, ...(court ? { court, ...otherCourts(signature, court) } : {}), instruction: "Ten tekst nie był pobrany w tej sesji ani nie ma go w bazie orzeczeń serwera; zweryfikuj sygnaturę narzędziem właściwego sądu." });
  const source = entry.text.normalize("NFKC").replace(/\s+/gu, " ");
  const from = Math.max(0, Math.min(Math.trunc(offset) || 0, source.length));
  const to = Math.min(source.length, from + CASE_TEXT_PORTION);
  return JSON.stringify({ status: "OK", signature: entry.signature, source: entry.source, ...(entry.court ? { court: entry.court } : {}), ...otherCourts(signature, entry.court), ...copyMark(entry), offset: from, nextOffset: to < source.length ? to : null, total: source.length, text: source.slice(from, to) });
}

// ── Reading by parts (after Leksio read_document_text: section, paragraphs, find, decisionScope).

const COURT_OF_SOURCE: Record<string, string> = { SN: "Sąd Najwyższy", CBOSA: "Naczelny Sąd Administracyjny", TK: "Trybunał Konstytucyjny", KIO: "Krajowa Izba Odwoławcza" };

export type CaseTextSelectionInput = {
  section?: string;
  paragraphs?: string;
  find?: readonly string[];
  findMode?: string;
  context?: number;
  scope?: boolean;
  references?: boolean;
  court?: string;
};

/** A section, paragraph ranges or phrases of a held ruling, or its decision scope; null without a selection. */
export function caseTextSelection(signature: string, input: CaseTextSelectionInput): string | null {
  const find = (input.find ?? []).filter((phrase) => typeof phrase === "string" && phrase.trim().length >= 2).map((phrase) => phrase.trim().slice(0, 200)).slice(0, 8);
  if (!input.section && !input.paragraphs && !find.length && !input.scope && !input.references) return null;
  const entry = heldCaseLawText(signature, input.court);
  if (!entry) return caseTextPortion(signature, 0, input.court);
  const court = entry.court ?? COURT_OF_SOURCE[entry.source] ?? "";
  const interpretation = INTERPRETATION_SOURCES.has(entry.source) || (INTERPRETATION_SECTIONS as readonly string[]).includes(input.section ?? "");
  if (input.references) {
    const signatures = sharedCaseLawDatabase()?.bySignature(entry.signature)[0]?.card.signatures ?? [entry.signature];
    const outgoing = outgoingReferences(entry.text, interpretation ? "" : court, signatures);
    return JSON.stringify({
      status: "OK", signature: entry.signature, source: entry.source, ...copyMark(entry), ...outgoing,
      note: "What this text names, each with its sentence. own=true: the deciding court's own text (operative part or own reasoning); own=false: another author's (a party, the lower court, the authority's summary) or no boundary found (attributed=false). " +
        "kind is read from the sentence (questions, interprets, applies, cites); change marks a sentence saying the provision was amended or repealed. stance of a ruling: reviewed (the decision under review), follows (shares or cites in support), departs (disagrees), cites. " +
        "A null act means the sentence names no act right after the provision (often the act named earlier as \"ustawa\"): read the sentence. Verify every ruling and provision before citing it."
    });
  }
  if (input.scope) {
    if (interpretation) {
      const parts = interpretationSections(entry.text);
      return JSON.stringify({ status: "OK", signature: entry.signature, source: entry.source, ...copyMark(entry), interpretationScope: { verdict: parts.verdict, question: parts.question?.slice(0, 1_500) ?? null, factsChars: parts.facts?.length ?? 0, subject: interpretationSubject(entry.text) }, note: INTERPRETATION_NOTE });
    }
    return JSON.stringify({ status: "OK", signature: entry.signature, source: entry.source, ...copyMark(entry), decisionScope: decisionScope(entry.text, court) });
  }
  let body: string | null;
  let name: string;
  let authorship: Record<string, unknown>;
  const interpretationSection = interpretationSectionName(input.section, interpretation);
  if (interpretationSection) {
    const parts = interpretationSections(entry.text);
    name = interpretationSection;
    body = parts[interpretationSection];
    authorship = { verdict: parts.verdict, found: [...INTERPRETATION_SECTIONS, "unattributed" as const].filter((section) => parts[section]), authorityBounded: parts.authority_reasoning !== null };
  } else {
    const sections = rulingSections(entry.text, court);
    name = (RULING_SECTIONS as readonly string[]).includes(input.section ?? "") ? (input.section as RulingSection) : "whole";
    body = sections[name as RulingSection];
    authorship = { boundaryParagraph: sections.boundaryParagraph, attributed: sections.boundaryParagraph !== null };
  }
  if (!body) {
    return JSON.stringify({
      status: "NO_SECTION", signature: entry.signature, section: name, ...authorship,
      instruction: interpretation
        ? (authorship.authorityBounded === false && interpretationSection !== "facts" && interpretationSection !== "question"
          ? "The authority's part has no heading here: the text from the applicant's position on is in section=unattributed (both the applicant's and the authority's); read it and say whose each passage is."
          : "The interpretation has no such heading: read section=whole or by phrases; do not attribute the applicant's text to the authority.")
        : name === "own_reasoning" && authorship.attributed === false
        ? "The reasoning has no explicit boundary of the court's own considerations: everything is in section=unattributed; do not present any of it as the court's holding without reading it."
        : "The text has no such section (no heading); read section=whole or by phrases."
    });
  }
  const mode = input.findMode === "normalized" ? "normalized" : "exact";
  const selection = input.paragraphs || find.length
    ? select(body, { ...(input.paragraphs ? { paragraphs: input.paragraphs } : {}), find, findMode: mode, ...(typeof input.context === "number" ? { context: input.context } : {}) })
    : null;
  const text = selection ? null : body.length > SELECTION_MAX ? body.slice(0, SELECTION_MAX) : body;
  return JSON.stringify({
    status: "OK", signature: entry.signature, source: entry.source, ...copyMark(entry), section: name, ...authorship,
    ...(selection ? { selection } : { text, hasMore: body.length > SELECTION_MAX }),
    note: interpretation ? INTERPRETATION_NOTE : SELECTION_NOTE
  });
}

const INTERPRETATION_SOURCES = new Set(["EUREKA", "ZUS"]);

/**
 * Rulings of the server's database that name a provision, each with the kind of reference
 * (questions, interprets, applies, cites) and whether it is in the court's own reasoning (after
 * Leksio get_provision_materials referenceKinds). Candidates come from the full-text index.
 */
export function caseLawForProvision(input: { provision?: unknown; act?: unknown; kinds?: unknown; changes?: unknown; outcomes?: unknown; sources?: unknown; from?: unknown; to?: unknown; limit?: unknown; line?: unknown }): string {
  const provision = typeof input.provision === "string" ? input.provision.trim().slice(0, 80) : "";
  const key = provisionKey(provision);
  if (!key || !provisionPattern(provision)) return JSON.stringify({ status: "INVALID_PROVISION", instruction: "Give the provision as art. N [ust. N | § N] [pkt N] [lit. x], e.g. art. 16 ust. 1 pkt 4." });
  const database = sharedCaseLawDatabase();
  if (!database) return JSON.stringify({ status: "NO_DATABASE", instruction: "The server's case-law database is not set up; use search_case_law." });
  const act = typeof input.act === "string" && input.act.trim().length >= 2 ? input.act.trim().slice(0, 120) : undefined;
  const abbreviation = act ? actKey(act) : null;
  const kinds = Array.isArray(input.kinds) ? input.kinds.filter((kind): kind is ReferenceKind => ["questions", "interprets", "applies", "cites"].includes(String(kind))) : [];
  const changes = Array.isArray(input.changes) ? input.changes.filter((change): change is ReferenceChange => change === "amended" || change === "repealed") : [];
  const wanted = Array.isArray(input.outcomes) ? input.outcomes.filter((outcome): outcome is RulingOutcome => outcome === "granted" || outcome === "dismissed" || outcome === "partly") : [];
  const sources = Array.isArray(input.sources) ? input.sources.map(String).filter((source) => /^[A-Z_]{2,12}$/u.test(source)) as CaseLawSource[] : [];
  const date = (value: unknown): string | undefined => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : undefined);
  const limit = typeof input.limit === "number" ? Math.max(1, Math.min(20, Math.trunc(input.limit))) : 10;
  const from = date(input.from);
  const to = date(input.to);
  const filters = { ...(sources.length ? { sources } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), ...(changes.length ? { changes } : {}) };
  const complete = database.provisionsIndexed();
  // The index first (with the act when it is an abbreviation, then without it); while the index is
  // being built, the full-text search adds the documents not yet indexed.
  const seen = new Set<string>();
  const candidates: Array<{ card: CaseLawCard; text: string | null }> = [];
  const add = (rows: Array<{ card: CaseLawCard; text: string | null }>): void => {
    for (const row of rows) if (!seen.has(row.card.id)) { seen.add(row.card.id); candidates.push(row); }
  };
  if (abbreviation) add(database.byProvision(key, { ...filters, act: abbreviation, limit: 120 }));
  add(database.byProvision(key, { ...filters, limit: 120 }));
  if (!complete) add(database.withProvision(provision, { ...(sources.length ? { sources } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), limit: 120 }));
  const hits = [];
  for (const { card, text } of candidates) {
    if (!text || card.source === "SAOS" || !card.url) continue;
    const references = provisionReferences(text, provision, card.court, act, 4).filter((reference) => (!kinds.length || kinds.includes(reference.kind)) && (!changes.length || (reference.change !== undefined && changes.includes(reference.change))));
    if (!references.length) continue;
    const outcome = INTERPRETATION_SOURCES.has(card.source) ? null : rulingOutcome(text);
    if (wanted.length && (!outcome || !wanted.includes(outcome))) continue;
    // The court's own sentence on the provision says it departs from another view ("nie podziela poglądu").
    const departs = references.some((reference) => reference.role === "own_reasoning" && DEPARTS.test(reference.sentence));
    hits.push({
      signature: card.signatures[0] ?? "", court: card.court, date: card.date, form: card.kind, database: card.source, cardUrl: card.url,
      ...(card.origin ? { origin: "COPY" } : {}),
      kinds: [...new Set(references.map((reference) => reference.kind))],
      ...(references.some((reference) => reference.change) ? { changes: [...new Set(references.flatMap((reference) => (reference.change ? [reference.change] : [])))] } : {}),
      inOwnReasoning: references.some((reference) => reference.role === "own_reasoning" || reference.role === "operative"),
      ...(outcome ? { outcome } : {}),
      ...(departs ? { departs: true } : {}),
      references: references.slice(0, 2)
    });
    if (hits.length >= limit) break;
  }
  const outcomes = { granted: 0, dismissed: 0, partly: 0, unknown: 0 };
  for (const hit of hits) outcomes[(hit as { outcome?: RulingOutcome }).outcome ?? "unknown"] += 1;
  const opposing = outcomes.granted + outcomes.partly > 0 && outcomes.dismissed > 0 || hits.some((hit) => "departs" in hit);
  const line = input.line === true ? database.provisionLine(key, { ...filters, ...(abbreviation ? { act: abbreviation } : {}), ...(kinds.length ? { kinds } : {}) }) : undefined;
  return JSON.stringify({
    status: hits.length || line?.total ? "FOUND" : "NOT_FOUND",
    provision, ...(act ? { act } : {}),
    indexComplete: complete,
    candidatesRead: candidates.length,
    hits,
    ...(hits.length ? { outcomes, opposing } : {}),
    ...(line ? { line } : {}),
    instruction:
      "Rulings of the server's database naming this provision, newest first. kinds is read from the sentence that names it: questions (legal or preliminary question), interprets (meaning of the provision), applies (basis of the decision or its premises), cites (mentioned). " +
      "Only inOwnReasoning=true references (the court's own reasoning or operative part) are the deciding court's position; others may be a party's or lower court's view. Without act, the same article number of another act may match: check the act in the sentence. " +
      (line ? "line counts decisions from the index (act given by its abbreviation or name, e.g. u.p.d.o.p. or ustawa o podatku dochodowym od osób prawnych): use it to say whether a view is settled, not as a citation; mostCited counts citations by other held decisions only. " : "") +
      (complete ? "" : "The database is still being indexed: counts may be incomplete. ") +
      "Read the passage with read_case_law_text (signature, find=[the provision]) before citing; NOT_FOUND means the database holds no such ruling, not that none exists." +
      (hits.some((hit) => hit.references.some((reference) => reference.actFrom))
        ? " A reference with actFrom does not name the act in its sentence: the application settled the act from an alias (alias), a list (list), a pointer word such as 'tej ustawy' (pointer) or the sentences around it (sentence), and is wrong for some of them. " +
          "Treat such a ruling as a candidate: confirm in its text which act the court means before citing it for this act, and drop it when the text points to another act."
        : "") +
      (hits.some((hit) => "origin" in hit) ? ` ${COPY_NOTE}` : "")
  });
}
