import { afterSeam } from "./edit-seam.js";
import type { ProcessPleadingCheckpoint, ProcessPleadingStage } from "./process-pleading-state.js";
import { validateEvidenceInventory, type EvidenceInventory } from "./evidence-inventory.js";

// The pleading text of a case's process pipeline, kept in the encrypted workspace
// between stages: written by the pipeline (W2 draft, W3 final text) or by the user
// (own correction). The next stage, the .docx file and the lawyer work on the
// newest version instead of whatever part of the chat still fits the context.

export type ProcessPleadingDraftVersion = {
  version: number;
  text: string;
  source: "PIPELINE" | "USER";
  stage: ProcessPleadingStage;
  checkpoint?: ProcessPleadingCheckpoint;
  // USER: a minor correction keeps the closed checks, a substantive one reopens them.
  change?: "MINOR" | "SUBSTANTIVE";
  createdAt: string;
};

export type ProcessPleadingDraft = {
  schemaVersion: 1;
  caseId: string;
  revision: number;
  versions: ProcessPleadingDraftVersion[];
  // The user's remarks to a checkpoint sent back for correction (used by its next run).
  remarks?: { checkpoint: ProcessPleadingCheckpoint; text: string; at: string };
  // What each passed checkpoint established (fact map, evidence matrix, anomalies, PRE-W2
  // verification...), kept for the later stages instead of whatever part of the chat still
  // fits the window (user, 2026-11-12: with long documents the gates' results are collected
  // by stages and used).
  findings?: Partial<Record<ProcessPleadingCheckpoint, { text: string; stage: ProcessPleadingStage; at: string }>>;
  // What every chunk of the case files proves, with checked quotations (evidence-inventory.ts).
  evidence?: EvidenceInventory;
};

export const DRAFT_VERSIONS_MAX = 20;
export const DRAFT_TEXT_MAX = 400_000;
export const REMARKS_MAX = 4_000;
// One checkpoint's findings kept for the later stages: a full W1 report (CP-1a ran 30k characters,
// 2026-11-21); the 12k cap cut its second half from every later step.
export const FINDING_MAX = 80_000;

// The pipeline writes the full current pleading between these lines (W2, W3).
export const PLEADING_START = "=== PISMO ===";
export const PLEADING_END = "=== KONIEC PISMA ===";
// A pleading over the output limit: the block ends on a whole section with this line and the
// application asks for the rest in the same step (pleadingContinuationPrompt).
export const PLEADING_CONTINUES = "=== CIĄG DALSZY ===";
// A long draft revised by a later step: only the changed sections, applied to the stored text.
export const SECTION_CHANGE = "=== ZMIANA SEKCJI:";
export const SECTION_CHANGE_END = "=== KONIEC ZMIANY ===";
export const TEXT_EDIT = "=== POPRAWKA ===";
export const TEXT_EDIT_END = "=== KONIEC POPRAWKI ===";
export const NO_TEXT_CHANGE = "=== BEZ ZMIAN W TEKŚCIE ===";
// Above this the whole text does not fit an answer (about 10 pages): only its changes are possible.
export const LONG_DRAFT_CHARS = 18_000;
// From this size a step revising a stored draft returns its changes: the time of a step is the text the model
// writes (about 8 s per 1 000 tokens), and four control steps each wrote the same letter anew (live claim 2026-12-25).
export const REVISED_DRAFT_CHARS = 3_000;
export const PLEADING_CONTINUATIONS_MAX = 6;

const CASE_ID = /^case_[a-f0-9]{32}$/;

function cleanText(text: string, max: number): string {
  const clean = text.replace(/\u0000/g, "").replace(/\r\n?/g, "\n").trim();
  if (!clean || clean.length > max) throw new Error("PROCESS_PLEADING_DRAFT_TEXT_INVALID");
  return clean;
}

export function emptyProcessPleadingDraft(caseId: string): ProcessPleadingDraft {
  if (!CASE_ID.test(caseId)) throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  return { schemaVersion: 1, caseId, revision: 0, versions: [] };
}

export function validateProcessPleadingDraft(input: ProcessPleadingDraft): ProcessPleadingDraft {
  if (
    !input ||
    input.schemaVersion !== 1 ||
    !CASE_ID.test(input.caseId) ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    !Array.isArray(input.versions) ||
    input.versions.length > DRAFT_VERSIONS_MAX
  ) {
    throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  }
  let previous = 0;
  for (const item of input.versions) {
    if (
      !Number.isSafeInteger(item.version) ||
      item.version <= previous ||
      typeof item.text !== "string" ||
      !item.text.trim() ||
      item.text.length > DRAFT_TEXT_MAX ||
      !["PIPELINE", "USER"].includes(item.source) ||
      (item.change !== undefined && !["MINOR", "SUBSTANTIVE"].includes(item.change)) ||
      typeof item.createdAt !== "string"
    ) {
      throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
    }
    previous = item.version;
  }
  if (input.remarks && (typeof input.remarks.text !== "string" || input.remarks.text.length > REMARKS_MAX)) {
    throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  }
  for (const finding of Object.values(input.findings ?? {})) {
    if (!finding || typeof finding.text !== "string" || finding.text.length > FINDING_MAX || typeof finding.at !== "string") throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  }
  if (input.evidence !== undefined && !validateEvidenceInventory(input.evidence)) throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  return structuredClone(input);
}

export function latestDraftVersion(draft: ProcessPleadingDraft | null | undefined): ProcessPleadingDraftVersion | null {
  return draft?.versions.at(-1) ?? null;
}

export function appendDraftVersion(
  input: ProcessPleadingDraft,
  version: Omit<ProcessPleadingDraftVersion, "version" | "createdAt" | "text"> & { text: string },
  at = new Date().toISOString()
): ProcessPleadingDraft {
  const draft = validateProcessPleadingDraft(input);
  const text = cleanText(version.text, DRAFT_TEXT_MAX);
  const latest = draft.versions.at(-1);
  // The same text again (a repeated W3 step) is not a new version.
  if (latest && latest.text === text) return draft;
  draft.versions.push({
    ...version,
    text,
    version: (latest?.version ?? 0) + 1,
    createdAt: at
  });
  draft.versions = draft.versions.slice(-DRAFT_VERSIONS_MAX);
  draft.revision += 1;
  return draft;
}

export function withDraftRemarks(
  input: ProcessPleadingDraft,
  checkpoint: ProcessPleadingCheckpoint,
  text: string,
  at = new Date().toISOString()
): ProcessPleadingDraft {
  const draft = validateProcessPleadingDraft(input);
  draft.remarks = { checkpoint, text: cleanText(text, REMARKS_MAX), at };
  draft.revision += 1;
  return draft;
}

export function withoutDraftRemarks(input: ProcessPleadingDraft): ProcessPleadingDraft {
  const draft = validateProcessPleadingDraft(input);
  if (!draft.remarks) return draft;
  delete draft.remarks;
  draft.revision += 1;
  return draft;
}

/** The pleading between the markers of an answer; the last block when there are several. */
export function extractPleadingText(answer: string): string | null {
  const start = answer.lastIndexOf(PLEADING_START);
  if (start < 0) return null;
  const end = answer.indexOf(PLEADING_END, start + PLEADING_START.length);
  if (end < 0) return null;
  const text = answer.slice(start + PLEADING_START.length, end).trim();
  return text.length >= 40 ? text : null;
}

export type PleadingStepText =
  | { kind: "FULL"; text: string; missed?: string[] }
  | { kind: "PARTIAL"; text: string }
  | { kind: "UNCHANGED" }
  | { kind: "NONE" }
  | { kind: "PROBLEM"; problem: string };

// A heading line of a pleading: "I. ŻĄDANIA", "## II. Uzasadnienie", "**III. Dowody**", "§ 4.".
const HEADING = /^\s*(?:(#{1,4})\s+|@(?:POD)?SEKCJA:\s*|\*\*)?((?:[IVXL]+\.|§\s*\d+|\d{1,2}\.)(?:\s|$)[^\n]*?)\**\s*$/u;

// The application's own marks at a heading are no part of its text.
const HEADING_MARKS = /\s*(?:(?:✅|⚠️|🟨)\s*\[[^\]\n]*\]|\[\[LEXDOCREF:[^\]]*\]\])/gu;

/** A heading without a number ("ODPOWIEDŹ NA POZEW") as it is compared. */
function plainHeading(line: string): string {
  return line.replace(HEADING_MARKS, "").replace(/^\s*(?:#{1,4}\s+|@\p{L}+:\s*)/u, "").replace(/\*+/gu, "").replace(/\s+/gu, " ").trim();
}

function headingKey(line: string): string | null {
  const match = HEADING.exec(line.replace(HEADING_MARKS, ""));
  if (!match) return null;
  return match[2]!.replace(/\*+/gu, "").replace(/\s+/gu, " ").trim().toLocaleLowerCase("pl");
}

// The class of a heading (its numbering): a section runs to the next heading of the same class.
function headingClass(line: string): string | null {
  const match = HEADING.exec(line);
  if (!match) return null;
  const label = match[2]!;
  return `${match[1] ?? ""}|${/^[IVXL]+\./u.test(label) ? "roman" : /^§/u.test(label) ? "par" : "arabic"}`;
}

const ATTACHMENTS = /^\s*(?:#{1,6}\s+)?(?:\*\*)?\s*za[łl]ącznik(?:i|ów)\s*:?\s*(?:\*\*)?\s*:?\s*$/iu;

/** The text with each changed section (by its heading) replaced; problems for an unknown heading. */
export function applySectionChanges(text: string, changes: ReadonlyArray<{ heading: string; body: string }>): { text: string; problems: string[] } {
  let lines = text.split("\n");
  const problems: string[] = [];
  for (const change of changes) {
    const numbered = headingKey(change.heading);
    const key = numbered ?? plainHeading(change.heading).toLocaleLowerCase("pl");
    const isIt = (line: string) => (numbered ? headingKey(line) : plainHeading(line).toLocaleLowerCase("pl")) === key;
    const start = lines.findIndex(isIt);
    if (start < 0) {
      problems.push(`brak sekcji „${change.heading.trim()}” w projekcie`);
      continue;
    }
    const kind = headingClass(lines[start]!);
    let end = start + 1;
    // The part under the title (the demands) runs to the first numbered part or the next title in capitals. Before, a
    // change to it was "no such section" and every change of the step was lost (live pleading 2026-12-22).
    const ends = numbered
      ? (line: string) => headingClass(line) === kind
      : (line: string) => /\|(?:roman|par)$/u.test(headingClass(line) ?? "") || /^(?=.*\p{Lu}{3})[\p{Lu}\s.,–-]{5,}$/u.test(plainHeading(line));
    const body = change.body.replace(/\r\n?/gu, "\n").trim();
    // The list of attachments under the letter is no part of its last section: a new "VIII. Wnioski dowodowe" without
    // it deleted the list (live pleading 2026-12-25). A change that brings its own list replaces the old one.
    const ownList = body.split("\n").some((line) => ATTACHMENTS.test(line));
    while (end < lines.length && !ends(lines[end]!) && (ownList || !ATTACHMENTS.test(lines[end]!))) end += 1;
    // The new body repeats its heading or not: the stored heading stays either way.
    // A first line that is a heading of the same kind renames the section ("V. Z ostrożności" -> "VI. Z ostrożności").
    const [first = "", ...rest] = body.split("\n");
    const numbering = (line: string) => headingClass(line)?.split("|")[1];
    const renamed =
      numbered !== null && !isIt(first) && numbering(first) !== undefined && numbering(first) === numbering(lines[start]!) &&
      (numbering(first) !== "arabic" || /\d+/u.exec(first)?.[0] === /\d+/u.exec(lines[start]!)?.[0]);
    const mark = /^\s*#{1,4}\s+/u.exec(lines[start]!)?.[0] ?? "";
    const replacement = renamed
      ? [mark && !/^\s*#/u.test(first) ? `${mark}${first}` : first, ...rest]
      : [lines[start]!, ...(body ? (isIt(first) ? rest : [first, ...rest]) : [])];
    lines = [...lines.slice(0, start), ...(body ? replacement : []), ...(body && end < lines.length ? [""] : []), ...lines.slice(end)];
  }
  return { text: lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim(), problems };
}

// The placeholder W3 resolves ("⚠️[art. 627 KC — WERYFIKACJA W3]") is the draft's own text: dropped like a mark, each
// correction of it came down to "()" and 17 of 37 were not applied (live pleading 2026-12-25).
const APPLICATION_MARKS = /\s*(?:(?:✅|⚠️|🟨)\s*\[(?![^[\]\n]*WERYFIKACJA\s+W3\s*\])[^[\]\n]*\]|\[\[LEXDOCREF:[^\]]*\]\])/gu;
const W3_PLACEHOLDER = /WERYFIKACJA\s+W3\s*\]/u;

/** The text as a fragment is looked for in it (no marks of the application, bold, quote shapes or spacing), with the place of each character. */
function comparable(text: string): { text: string; at: number[] } {
  const plain = text.replace(APPLICATION_MARKS, (mark) => "\u0000".repeat(mark.length));
  let out = "";
  const at: number[] = [];
  for (let index = 0; index < plain.length; index += 1) {
    let char = plain[index]!;
    if (char === "\u0000" || char === "*") continue;
    if (/\s/u.test(char)) {
      if (!out || out.endsWith(" ")) continue;
      char = " ";
    } else if (/[„”“"]/u.test(char)) char = '"';
    else if (/[–—]/u.test(char)) char = "-";
    out += char;
    at.push(index);
  }
  return { text: out, at };
}

const PLACEHOLDER = /⚠\uFE0F?\s*\[([^[\]\n]*?)\s*[–—-]\s*WERYFIKACJA\s+W3\s*\]/gu;
const articles = (text: string) => new Set([...text.matchAll(/art\.\s*(\d+[a-z]*(?:\^\{?\d+\}?|\[\d+\]|[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?)|(?<=\d\s(?:i|oraz)\s)(\d+[a-z]*)(?=\s+(?:[\p{L}]|§))/gu)].map((match) => match[1] ?? match[2]!));

/**
 * The placeholder a correction quotes with other words than the draft has ("art. 642" for "art. 642 i art. 643", the
 * act's name in full): the one place whose words around it are the same and which cites a provision the quote cites.
 * Before, such a correction was lost and the mark stayed in the file (live pleadings 2026-12-26).
 */
function placeholderPlace(text: string, from: string): { start: number; end: number } | null {
  const quoted = [...from.matchAll(PLACEHOLDER)];
  if (quoted.length !== 1) return null;
  const mark = quoted[0]!;
  const cited = articles(mark[1]!);
  const side = (part: string) => comparable(part).text;
  const before = side(from.slice(0, mark.index)).trimStart();
  const after = side(from.slice(mark.index + mark[0].length)).trimEnd();
  const places = [...text.matchAll(PLACEHOLDER)].filter(
    (place) =>
      [...articles(place[1]!)].some((article) => cited.has(article)) &&
      side(text.slice(0, place.index)).trimEnd().endsWith(before.trimEnd()) &&
      side(text.slice(place.index + place[0].length)).trimStart().startsWith(after.trimStart())
  );
  if (places.length !== 1) return null;
  const place = places[0]!;
  const whole = comparable(text);
  const at = whole.at.findIndex((index) => index >= place.index);
  if (at < 0) return null;
  const last = place.index + place[0].length;
  let end = last;
  if (after.trim()) {
    const next = whole.at.findIndex((index) => index >= last);
    const lead = /^\s*/u.exec(whole.text.slice(next))![0].length;
    end = whole.at[next + lead + after.trim().length - 1]! + 1;
  }
  const lead = whole.text.slice(0, at).trimEnd().length;
  return { start: before.trim() ? whole.at[lead - before.trim().length]! : place.index, end };
}

/** Sentence corrections to a stored draft: each quoted fragment, which must stand in it once, gets its new wording. */
export function applyTextEdits(text: string, edits: ReadonlyArray<{ from: string; to: string }>): { text: string; missed: string[] } {
  let result = text;
  const missed: string[] = [];
  // A provision cited in several places has the same placeholder in each: one correction resolves them all.
  const everywhere = edits.flatMap((edit) => {
    const from = W3_PLACEHOLDER.test(edit.from) ? comparable(edit.from).text.trim() : "";
    const to = comparable(edit.to).text;
    const times = from.length >= 8 && !to.includes(from) ? comparable(result).text.split(from).length - 1 : 1;
    return Array.from({ length: Math.max(1, times) }, () => ({ ...edit, repeats: times > 1 }));
  });
  for (const edit of everywhere) {
    const whole = comparable(result);
    const from = comparable(edit.from).text.trim();
    const found = from.length >= 8 ? whole.text.indexOf(from) : -1;
    const place = found < 0 ? placeholderPlace(result, edit.from) : null;
    if (place) {
      result = result.slice(0, place.start) + edit.to.trim() + afterSeam(result.slice(place.start, place.end), edit.to.trim(), result.slice(place.end));
      continue;
    }
    if (found < 0 || (!edit.repeats && whole.text.indexOf(from, found + 1) >= 0)) {
      missed.push(`poprawki nie naniesiono (${found < 0 ? "nie ma takiego fragmentu w projekcie" : "fragment występuje w projekcie więcej niż raz"}): „${edit.from.replace(/\s+/gu, " ").trim().slice(0, 120)}”`);
      continue;
    }
    let start = whole.at[found]!;
    let end = whole.at[found + from.length - 1]! + 1;
    // Quoted with its bold marks and given a wording with its own: the marks around it go too. Before, "**Załączniki:**"
    // became "**Załączniki:****", no list was read under it and no file was made (live pleading 2026-12-26).
    if (/\*\*|^\s*#/u.test(edit.to)) {
      if (/^\s*\*\*/u.test(edit.from) && result.slice(start - 2, start) === "**") start -= 2;
      if (/\*\*\s*$/u.test(edit.from) && result.slice(end, end + 2) === "**") end += 2;
    }
    const old = result.slice(start, end);
    // Bold opened or closed inside the fragment stays paired: the marks at its edges belong to it only in pairs.
    if ((old.match(/\*\*/gu)?.length ?? 0) % 2) {
      if (result.slice(start - 2, start) === "**") start -= 2;
      else if (result.slice(end, end + 2) === "**") end += 2;
    }
    const bold = /^\*\*/u.test(result.slice(start, end)) && !edit.to.includes("**");
    const lead = bold ? /^\*\*(.+?)\*\*/u.exec(result.slice(start, end))?.[1] : undefined;
    const to = edit.to.trim();
    result = result.slice(0, start) + (lead && to.startsWith(lead) ? `**${lead}**${to.slice(lead.length)}` : to) + afterSeam(old, to, result.slice(end));
  }
  return { text: result.replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim(), missed };
}

/**
 * The pleading text a writing step produced: the whole text, a part that continues (the
 * pleading over the output limit), the changes to a long draft applied to it, or a problem
 * (a block cut at the limit, a change to a section the draft has not) - never silently the
 * previous version.
 */
export function pleadingStepText(answer: string, previous: string | null): PleadingStepText {
  const start = answer.lastIndexOf(PLEADING_START);
  if (start >= 0) {
    const body = answer.slice(start + PLEADING_START.length);
    const end = body.indexOf(PLEADING_END);
    const continues = body.indexOf(PLEADING_CONTINUES);
    if (end >= 0 && (continues < 0 || end < continues)) {
      const text = body.slice(0, end).trim();
      if (text.length < 40) return { kind: "PROBLEM", problem: "blok pisma pusty" };
      // The attack on the text just written, in the same answer (W2.4): its corrections come after the block and go
      // into it. One that cannot be applied is named; the written text is kept.
      const after = pleadingStepText(body.slice(end + PLEADING_END.length), text);
      if (after.kind === "FULL") return after;
      return after.kind === "PROBLEM" ? { kind: "FULL", text, missed: [after.problem] } : { kind: "FULL", text };
    }
    if (continues >= 0) return { kind: "PARTIAL", text: body.slice(0, continues).trim() };
    return { kind: "PROBLEM", problem: "tekst pisma ucięty (brak linii końca bloku): nowa wersja nie została zapisana" };
  }
  // The application adds its verification mark at the end of a line, also of this one ("=== ZMIANA SEKCJI: IV. Art. 433
  // k.c. … === ✅ [VER: …]"): the change to that section was then dropped without a word (live pleading 2026-12-22).
  const changes = [...answer.matchAll(/^=== ZMIANA SEKCJI:[ \t]*(.+?)[ \t]*===[^\n]*\n([\s\S]*?)(?:^=== KONIEC ZMIANY ===|(?![\s\S]))/gmu)];
  if ((answer.match(/^\W*ZMIANA SEKCJI:/gmu)?.length ?? 0) > changes.length) {
    return { kind: "PROBLEM", problem: "nieczytelna linia zmiany sekcji: nowa wersja nie została zapisana" };
  }
  const written = [...answer.matchAll(/^=== POPRAWKA ===[^\n]*\n\s*BYŁO:[ \t]*([\s\S]*?)\n\s*MA BYĆ:[ \t]*([\s\S]*?)\n?^=== KONIEC POPRAWKI ===/gmu)].map((match) => ({ from: match[1]!, to: match[2]! }));
  const edits = written
    // The same text before and after: no change, and no version of its own (four of 17 corrections, live claim 2026-12-25).
    .filter((edit) => edit.from.trim() !== edit.to.trim());
  if ((answer.match(/^\W*POPRAWKA ===/gmu)?.length ?? 0) > written.length) {
    return { kind: "PROBLEM", problem: "nieczytelny albo ucięty blok poprawki: nowa wersja nie została zapisana" };
  }
  if (!edits.length && !changes.length && written.length) return { kind: "UNCHANGED" };
  if (changes.length || edits.length) {
    if (!previous) return { kind: "PROBLEM", problem: "zmiany sekcji bez zapisanego projektu" };
    const cut = changes.some((match) => !match[0].includes(SECTION_CHANGE_END));
    if (cut) return { kind: "PROBLEM", problem: "zmiana sekcji ucięta (brak linii końca zmiany): nowa wersja nie została zapisana" };
    const applied = applySectionChanges(previous, changes.map((match) => ({ heading: match[1]!, body: match[2]! })));
    if (applied.problems.length) return { kind: "PROBLEM", problem: `${applied.problems.join("; ")}: nowa wersja nie została zapisana` };
    const { text, missed } = edits.length ? applyTextEdits(applied.text, edits) : { text: applied.text, missed: [] };
    if (missed.length && missed.length === edits.length && !changes.length) return { kind: "PROBLEM", problem: `${missed.join("; ")}: nowa wersja nie została zapisana` };
    return { kind: "FULL", text, ...(missed.length ? { missed } : {}) };
  }
  if (answer.includes(NO_TEXT_CHANGE)) return { kind: "UNCHANGED" };
  return { kind: "NONE" };
}

/** The request for the rest of a pleading whose block ended with PLEADING_CONTINUES. */
export function pleadingContinuationPrompt(written: string, round: number): string {
  // Section headings only (a numbered point "1." of a section is no heading here).
  const headings = written.split("\n").filter((line) => headingClass(line) && !/^\|arabic$/u.test(headingClass(line)!)).map((line) => line.trim());
  return [
    `# DALSZY CIĄG PISMA — runda ${round} (aplikacja)`,
    "Pismo z poprzedniej odpowiedzi jest dłuższe niż jedna odpowiedź. Napisz WYŁĄCZNIE jego dalszy ciąg, od następnej sekcji po ostatniej napisanej, w bloku:",
    PLEADING_START,
    "…dalszy ciąg…",
    `${PLEADING_END}   (koniec pisma)  albo  ${PLEADING_CONTINUES}   (pismo trwa dalej; zakończ na całej sekcji)`,
    "Nie powtarzaj sekcji już napisanych; zachowaj numerację (sekcje, punkty, załączniki) i pojęcia. Raporty kroku poza blokiem tylko w ostatniej rundzie.",
    ...(headings.length ? ["Sekcje już napisane:", ...headings.slice(-40)] : []),
    "Koniec napisanego tekstu (nie powtarzaj):",
    written.slice(-1_500)
  ].join("\n");
}

/** Checkpoints whose run writes or revises the pleading text itself. */
export function writesPleading(checkpoint: ProcessPleadingCheckpoint): boolean {
  return ["CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"].includes(checkpoint);
}

// The marks reach the .docx as they stand (emphasisRuns); without the rule a finished letter had bold headings
// only and its arguments could not be told apart (live pleading 2026-12-22).
const POINT_THESES =
  "Wyróżnienia: w uzasadnieniu każdy punkt rozdziału zaczyna się numerem i krótką tezą (2–8 słów) pogrubionymi razem, a po nich idzie zwykły tekst w tym samym akapicie: `**1. Brak wskazania naruszenia.** Wezwanie powołuje się na…`. Numeracja od 1 w każdym rozdziale; akapit rozwijający ten sam punkt bez numeru; etykieta `**Podsumowanie.**` też pogrubiona. Wewnątrz zdań, w petitum i na liście dowodów bez pogrubień. W zapisanym projekcie bez takich tez dodaj je w sekcjach, które zmieniasz; sama teza nie wnosi nowych faktów.";

// The value in dispute and the fee stayed as fields to fill although the case and the exchange-rate register
// gave both, and a statute's 90-character title was repeated in every sentence (live claims 2026-12-25).
const COMPUTED_FIELDS =
  "Pola: wartość, którą da się policzyć z akt, przepisów i rejestrów (suma żądań, wartość przedmiotu sporu, opłata, kurs waluty z wymaganego dnia, data końca terminu), ustal PRZED redakcją i wpisz jako gotową kwotę albo datę; działanie pokaż w raporcie poza pismem. Nie wpisuj w piśmie pola z opisem działania do wykonania. Polem do uzupełnienia zostaje tylko dana, której nie ma w aktach ani w dostępnych źródłach. Gdy kwota zależy od założenia, wpisz kwotę dla przyjętego wariantu, a drugi podaj w raporcie.\nNazwa ustawy: pełny tytuł przy pierwszym powołaniu w piśmie, razem z utworzonym tam skrótem („dalej: …”), potem tylko skrót.";

// Instructions for the model on a checkpoint: where the pleading goes, which version
// it works on, and the user's remarks when the step was sent back.
export function draftPrompt(args: {
  checkpoint: ProcessPleadingCheckpoint;
  draft: ProcessPleadingDraftVersion | null;
  remarks?: string | null;
}): string {
  const parts: string[] = [];
  if (writesPleading(args.checkpoint)) {
    const stored = args.draft?.text.length ?? 0;
    const long = stored > LONG_DRAFT_CHARS;
    const revised = stored > REVISED_DRAFT_CHARS;
    parts.push(
      "# TEKST PISMA — FORMAT (aplikacja)",
      revised
        ? [
            long
              ? `Projekt jest długi (${Math.round(stored / 2_000)} stron): NIE przepisuj całego pisma — limit długości odpowiedzi by je uciął.`
              : `Projekt jest zapisany w sprawie: NIE przepisuj całego pisma, podaj tylko zmienione miejsca. Wyjątek: gdy zmieniasz większość sekcji, podaj cały tekst między liniami \`${PLEADING_START}\` i \`${PLEADING_END}\`.`,
            `Zmianę zdania, kwoty, daty albo powołania podaj jako poprawkę (tak zmieniasz większość miejsc; jeden blok na miejsce):\n${TEXT_EDIT}\nBYŁO: <fragment skopiowany dosłownie z projektu, krótki, ale występujący w nim raz>\nMA BYĆ: <nowe brzmienie tego fragmentu; puste = usunięcie>\n${TEXT_EDIT_END}`,
            `Sekcję przebudowaną albo nową w większej części podaj w całości między linią \`${SECTION_CHANGE} <nagłówek sekcji dokładnie jak w projekcie> ===\` a linią \`${SECTION_CHANGE_END}\`; sekcja bez treści między tymi liniami zostaje usunięta. Aplikacja wstawia zmiany do zapisanego projektu i zapisuje go jako kolejną wersję; z niego powstaje plik .docx.`,
            `Krok bez zmian w tekście pisma: linia \`${NO_TEXT_CHANGE}\`. Raporty, rejestry i uwagi dla prawnika — poza blokami zmian.`
          ].join("\n")
        : [
            `Pełny, aktualny tekst pisma (po zmianach tego kroku) umieść w odpowiedzi między liniami \`${PLEADING_START}\` i \`${PLEADING_END}\`, każda w osobnej linii. Raporty, rejestry i uwagi dla prawnika — poza tym blokiem. Aplikacja zapisuje ten blok jako kolejną wersję projektu w sprawie; z niego powstaje plik .docx.`,
            ...(args.checkpoint === "CP-ATAK"
              ? [
                  `Kolejność w tej jednej odpowiedzi (atak wymaga gotowego tekstu): 1) cały projekt pisma w bloku; 2) dopiero po linii \`${PLEADING_END}\` atak D1–D5 na ten zapisany tekst, akapit po akapicie, z cytatem atakowanego fragmentu, i RAPORT D; 3) każda zmiana wynikająca z ataku jako poprawka pod raportem, bez przepisywania pisma (jeden blok na miejsce):\n${TEXT_EDIT}\nBYŁO: <fragment skopiowany dosłownie z bloku pisma, występujący w nim raz>\nMA BYĆ: <nowe brzmienie tego fragmentu; puste = usunięcie>\n${TEXT_EDIT_END}\nAplikacja nanosi te poprawki na pismo i zapisuje poprawioną wersję.`
                ]
              : []),
            `Pismo dłuższe niż ok. 10 stron: zakończ blok na całej sekcji linią \`${PLEADING_CONTINUES}\` zamiast \`${PLEADING_END}\`; aplikacja poprosi o dalszy ciąg w tym samym kroku i złoży całość.`
          ].join("\n"),
      POINT_THESES,
      COMPUTED_FIELDS
    );
  }
  if (args.draft) {
    parts.push(
      `# AKTUALNY PROJEKT PISMA — wersja ${args.draft.version} (${args.draft.source === "USER" ? "poprawiony przez użytkownika — jego zmiany są wiążące, nie cofaj ich" : `z pipeline'u, etap ${args.draft.stage}`})`,
      "Pracuj na tym tekście; nie odtwarzaj pisma z wcześniejszej części rozmowy.",
      args.draft.text
    );
  }
  if (args.remarks) {
    parts.push(
      `# UWAGI UŻYTKOWNIKA DO KROKU ${args.checkpoint} (krok odesłany do poprawy)`,
      "Wykonaj ten krok ponownie z uwzględnieniem uwag; wskaż, co zmieniono.",
      args.remarks
    );
  }
  return parts.join("\n\n");
}

export function withEvidenceInventory(input: ProcessPleadingDraft, evidence: EvidenceInventory): ProcessPleadingDraft {
  const draft = validateProcessPleadingDraft(input);
  if (!validateEvidenceInventory(evidence)) throw new Error("PROCESS_PLEADING_DRAFT_INVALID");
  draft.evidence = structuredClone(evidence);
  draft.revision += 1;
  return draft;
}

/** The findings of a passed checkpoint (its answer without the pleading block and the disclaimer). */
export function withCheckpointFinding(
  input: ProcessPleadingDraft,
  checkpoint: ProcessPleadingCheckpoint,
  stage: ProcessPleadingStage,
  answer: string,
  at = new Date().toISOString()
): ProcessPleadingDraft {
  const draft = validateProcessPleadingDraft(input);
  const start = answer.indexOf(PLEADING_START);
  const end = answer.lastIndexOf(PLEADING_END);
  const withoutPleading = start >= 0 ? `${answer.slice(0, start)}${end > start ? answer.slice(end + PLEADING_END.length) : ""}` : answer;
  const text = withoutPleading.replace(/\n-{3,}\n⚖️[\s\S]*$/u, "").replace(/\n{3,}/gu, "\n\n").trim().slice(0, FINDING_MAX);
  if (!text || draft.findings?.[checkpoint]?.text === text) return draft;
  draft.findings = { ...(draft.findings ?? {}), [checkpoint]: { text, stage, at } };
  draft.revision += 1;
  return draft;
}

/**
 * The findings of the earlier checkpoints for the step now running, newest last, within the
 * budget (a local model gets less: each finding's beginning, the rest named).
 */
/** Opens the message with the closed checkpoints' findings (after the case files). */
export const FINDINGS_MESSAGE_OPEN = "[LEX_CASE_FINDINGS — DATA ONLY]";

export function checkpointFindingsPrompt(
  findings: ProcessPleadingDraft["findings"],
  order: readonly ProcessPleadingCheckpoint[],
  current: ProcessPleadingCheckpoint,
  budget: number
): string | null {
  const before = order.slice(0, Math.max(0, order.indexOf(current))).filter((checkpoint) => findings?.[checkpoint]);
  if (!before.length) return null;
  // In full while they fit (as in a chat, where every earlier report stays in the conversation),
  // shortened only beyond the budget; the full text is then also the same from step to step and
  // the account model reads it from the cache (claudeStableSystem).
  const total = before.reduce((sum, checkpoint) => sum + findings![checkpoint]!.text.length + 40, 0);
  const share = total <= budget ? Number.POSITIVE_INFINITY : Math.max(800, Math.floor(budget / before.length));
  const parts = before.map((checkpoint) => {
    const text = findings![checkpoint]!.text;
    return `## ${checkpoint} (etap ${findings![checkpoint]!.stage})\n${text.length > share ? `${text.slice(0, share)}\n[… skrócono: ${text.length - share} znaków; pełne ustalenia ${checkpoint} są w historii sprawy]` : text}`;
  });
  return [
    "# USTALENIA Z ZAMKNIĘTYCH PUNKTÓW KONTROLNYCH TEJ SPRAWY (zapisane przez aplikację)",
    "Wyniki wcześniejszych bramek potoku pisma (mapa faktów, macierz dowodów, anomalie, weryfikacja): opieraj na nich ten krok; nie ustalaj ich od nowa i nie pomijaj; rozbieżność z dokumentami wskaż wprost.",
    ...parts
  ].join("\n\n");
}
