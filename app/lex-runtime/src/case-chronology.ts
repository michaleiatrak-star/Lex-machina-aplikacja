// The case's timeline (oś czasu) kept in the case memory: the result of a chronology
// (CHRONOLOGY_V1 report or chronologia-sprawy-v1 in AUTO). A chronology is often one part of a
// larger work (analysis, pleading), so later turns of the case get it, in a new thread too.

import { passageLinks } from "./verification-markers.js";
import { CASE_MEMORY_TURN } from "./conversation-turns.js";
import { splitTrailingDisclaimer } from "./legal-disclaimer.js";

export type CaseChronology = {
  text: string;
  updatedAt: string;
  source: "CHRONOLOGY_V1" | "AUTO";
  sessionId?: string;
};

export const MAX_CHRONOLOGY_CHARS = 30_000;
// What a later turn gets of it (the window serves the documents first).
export const CHRONOLOGY_PROMPT_CHARS = 12_000;

export function validCaseChronology(value: unknown): CaseChronology | null {
  const item = value as Partial<CaseChronology> | null;
  if (
    !item ||
    typeof item !== "object" ||
    typeof item.text !== "string" ||
    !item.text.trim() ||
    item.text.length > MAX_CHRONOLOGY_CHARS ||
    typeof item.updatedAt !== "string" ||
    Number.isNaN(Date.parse(item.updatedAt)) ||
    (item.source !== "CHRONOLOGY_V1" && item.source !== "AUTO") ||
    (item.sessionId !== undefined && (typeof item.sessionId !== "string" || item.sessionId.length > 200))
  ) {
    return null;
  }
  return { text: item.text, updatedAt: item.updatedAt, source: item.source, ...(item.sessionId ? { sessionId: item.sessionId } : {}) };
}

/**
 * The timeline alone, as the case file shows it and later turns get it: without the closing
 * disclaimer (its "art. 6 ust. 1 ustawy o radcach prawnych" read in a later pleading's message as
 * the user's citation, to be verified in ELI: an unreachable source blocked the pleading), the
 * application's warnings above it and the chat's passage links ("[[LEXDOCREF:docref_2]]"), which
 * mean nothing outside that answer. Also for a timeline kept before this cleaning.
 */
export function chronologyText(text: string): string {
  return splitTrailingDisclaimer(text)
    .body.replace(passageLinks(), "")
    .replace(/^(?:[ \t]*⚠️[^\n]*(?:\n|$)|[ \t]*\n)+/u, "")
    .trim();
}

const DATED = /(?<!\d)(?:\d{1,2}[.\/-]\d{1,2}[.\/-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:stycz|lut|mar|kwie|maj|czerw|lip|sierp|wrze|paźdz|listop|grud)\p{L}*\s+\d{4})/iu;

function isTimeline(text: string): boolean {
  const dated = text.split("\n").filter((line) => /^\s*(?:[|*•\d-]|#{1,4}\s)/u.test(line) && DATED.test(line)).length;
  return dated >= 3 || (dated >= 1 && /^\W*(?:oś\s+czasu|chronologia|kalendarium)/imu.test(text));
}

/** A short timeline written on the side does not take the place of the chronology workflow's report. */
export function keepsEarlierTimeline(before: CaseChronology | null | undefined, next: CaseChronology): boolean {
  return Boolean(before && before.source === "CHRONOLOGY_V1" && next.source === "AUTO" && next.text.length < before.text.length);
}

/** The timeline to keep from an answer, or null when the answer is no chronology result. */
export function chronologyFromAnswer(args: {
  answer: string | undefined;
  status: string;
  taskSkill?: string;
  // The chronology workflow closed its report in this turn.
  reportClosed?: boolean;
  sessionId?: string;
  now?: string;
}): CaseChronology | null {
  const text = args.answer ? chronologyText(args.answer) : "";
  if (!text || args.status !== "DRAFT_PRESENTABLE") return null;
  // Outside the workflow: a timeline, not an answer about one date ("data 5.05 jest sporna"), which took the
  // whole timeline's place in the case.
  const source = args.reportClosed ? "CHRONOLOGY_V1" : args.taskSkill === "chronologia-sprawy-v1" && isTimeline(text) ? "AUTO" : null;
  if (!source) return null;
  return {
    text: text.length > MAX_CHRONOLOGY_CHARS ? `${text.slice(0, MAX_CHRONOLOGY_CHARS - 40)}\n[…oś czasu skrócona przy zapisie]` : text,
    updatedAt: args.now ?? new Date().toISOString(),
    source,
    ...(args.sessionId ? { sessionId: args.sessionId } : {})
  };
}

// The index of contradictions stands after the timelines: a cut from the end took it first, and it is what a
// later step needs most.
function shortenedTimeline(text: string): string {
  const at = text.search(/^[#*\s\d.]*(?:\p{L}+\s+){0,2}sprzeczno\p{L}*/imu);
  const index = at > 0 ? text.slice(at, at + Math.floor(CHRONOLOGY_PROMPT_CHARS / 3)) : "";
  const head = text.slice(0, Math.min(at > 0 ? at : text.length, CHRONOLOGY_PROMPT_CHARS - index.length));
  return `${head}\n[…dalsza część osi czasu w pamięci sprawy]${index ? `\n${index}` : ""}`;
}

/**
 * The block put before the conversation of a later turn (it is pseudonymized with the rest of
 * the query); nothing when the conversation already carries the same timeline.
 */
export function chronologyBlock(chronology: CaseChronology, conversation: string): string | null {
  const kept = chronologyText(chronology.text);
  if (!kept || conversation.includes(kept.slice(0, 200))) return null;
  const date = chronology.updatedAt.slice(0, 10);
  const text =
    kept.length > CHRONOLOGY_PROMPT_CHARS ? shortenedTimeline(kept) : kept;
  return `[Oś czasu sprawy zapisana w sprawie ${date} (wynik chronologii); użyj jej jako materiału sprawy, daty sprawdź z dokumentami:]\n${text}\n[Koniec osi czasu]`;
}

const ENVELOPE_PREFIX = "__LEX_SKILLS_V1__";

/**
 * The query with the case memory (register, overview, timeline) right before the latest user
 * turn, as an earlier result of the assistant (not the user's words: routing reads the user's
 * turns). The earlier conversation stays first and unchanged from turn to turn, so the
 * provider's prompt cache reads it although the memory block changes. A first message
 * without the "Użytkownik:" label gets it, so the latest user turn stays the request alone.
 */
export function queryWithChronology(query: string, block: string): string {
  const headerEnd = query.startsWith(ENVELOPE_PREFIX) ? query.indexOf("\n") + 1 : 0;
  const header = query.slice(0, headerEnd);
  const conversation = query.slice(headerEnd);
  const labelled = /(?:^|\n\n)Użytkownik: /u.test(conversation) ? conversation : `Użytkownik: ${conversation}`;
  const last = labelled.startsWith("Użytkownik: ") && !labelled.includes("\n\nUżytkownik: ") ? 0 : labelled.lastIndexOf("\n\nUżytkownik: ") + 2;
  // A blank line after the envelope header: the memory is a turn of its own.
  return `${header}${header ? "\n" : ""}${labelled.slice(0, last)}Asystent: ${CASE_MEMORY_TURN}\n${block}\n\n${labelled.slice(last)}`;
}
