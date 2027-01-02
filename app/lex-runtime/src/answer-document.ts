import { passageLinks } from "./verification-markers.js";
import type { DocumentGenerationValidationContext } from "./document-generation-validation.js";
import { PLAIN_SECTION } from "./letter-markup.js";
import type { SessionExecutionInternalState, SessionExecutionRequest } from "./session-executor.js";

// A letter the chat answer already wrote (pisma-proste, "przygotuj dokument" after an
// analysis): its file is made from that text mechanically, without a model turn that would
// write it again (AST_INLINE_TYPE_UNSUPPORTED, a shortened letter, a new thread). The answer
// passed its gates in its own session; the file goes through HYBRID-VAL and the export gate
// with that session's trail and verification register.

/** The answer whose letter can become a file: its text and its session's trail. */
export type AnswerDocument = {
  sessionId: string;
  at: string;
  text: string;
  validationContext: DocumentGenerationValidationContext;
};

const MAX_ANSWER_CHARS = 200_000;

/** The answer's session as the file's source: its trail and verification register. */
export function answerValidationContext(
  request: Pick<SessionExecutionRequest, "provider" | "model" | "primarySkill" | "documentAttachments">,
  result: { sessionId: string },
  internal: SessionExecutionInternalState,
  answer?: string
): DocumentGenerationValidationContext {
  return {
    schemaVersion: 1,
    sourceSessionId: result.sessionId,
    primarySkill: request.primarySkill,
    provider: request.provider,
    model: request.model,
    usedDocumentContext: Boolean(request.documentAttachments?.length),
    ...(internal.caseFileNumbers?.length ? { caseFileNumbers: [...internal.caseFileNumbers] } : {}),
    ...(internal.caseReferences?.length ? { caseReferences: [...internal.caseReferences] } : {}),
    ...(internal.caseDates?.length ? { caseDates: [...internal.caseDates] } : {}),
    ...(internal.factAmounts?.length ? { factAmounts: [...internal.factAmounts] } : {}),
    ...(answer === undefined ? {} : { sourceAnswerMarked: answer.includes("\u26a0") }),
    verificationRecords: internal.verificationRecords.map((record) => ({ ...record })),
    auditEvents: internal.auditEvents.map((event) => ({ ...event, ...(event.detail ? { detail: { ...event.detail } } : {}) }))
  };
}

export function validAnswerDocument(value: unknown): AnswerDocument | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const context = raw.validationContext as Record<string, unknown> | undefined;
  if (
    typeof raw.sessionId !== "string" ||
    typeof raw.at !== "string" ||
    typeof raw.text !== "string" ||
    raw.text.length > MAX_ANSWER_CHARS ||
    !context ||
    context.schemaVersion !== 1 ||
    typeof context.sourceSessionId !== "string" ||
    !Array.isArray(context.verificationRecords) ||
    !Array.isArray(context.auditEvents)
  ) {
    return null;
  }
  return {
    sessionId: raw.sessionId,
    at: raw.at,
    text: raw.text,
    validationContext: context as unknown as DocumentGenerationValidationContext
  };
}

// What follows the letter in an answer: the skill's report on it, never part of the file.
const META_HEADING =
  /^(?:status\s+dokumentu|zakres\s+sprawdzenia|uwagi(?:\s+praktyczne|\s+dla\s+\p{L}+)?|co\s+dalej|dane\s+do\s+uzupełnienia|hybrid[-\s]?valid\p{L}*|ślad\s+\p{L}+|weryfikacja(?:\s+\p{L}+)*|raport\s+\p{L}+|informacj\p{L}+\s+dla\s+\p{L}+|notatk\p{L}*(?:\s+\p{L}+)*|przed\s+wysłaniem(?:\s+\p{L}+)*|źródła(?:\s+i\s+weryfikacja)?)\s*:?$/iu;
// The skills' control blocks and the closing notes after a letter ("CN-GATE", "Ślad routingu: tryb …"):
// they went into a demand sent to the debtor (live test 2026-12-23).
const CONTROL_LINE =
  /^[\s*_-]*(?:(?:CN|OŚ|WYJ|REM)-GATE(?![\p{L}])|(?:CN|REM)-\d|Ślad\s+routingu|\[ŚCIEŻKA\s+OBOWIĄZKOWA|⚠️?\uFE0F?\s*Kontrola\s+aplikacji|(?:To|Niniejsz\p{L}+)\s+(?:\p{L}+\s+){0,2}informacj\p{L}+(?:\s+prawn\p{L}+)?(?:,|\s+ma\s+charakter))/iu;
// The part for the lawyer after a letter, by its own words ("CZĘŚĆ ROBOCZA (nie wysyłać)") or by its place: a rule
// and a Markdown heading below the signature. The notes of a demand (its weak points, a claim left out) would have
// gone to the debtor in the file (demand of 2026-12-26). Only for a letter: an analysis may have such headings.
const WORKING_PART = /^[\s*_]*(?:część\s+robocza|(?:materiał|notatki?)\s+robocz\p{L}*|.{0,60}\(?(?:nie\s+wysyłać|nie\s+wysyłaj|tylko\s+dla\s+(?:prawnika|kancelarii)))(?![\p{L}])/iu;
const LETTER_CLOSED = /^[\s*_]*(?:załączniki?\s*:?|z\s+(?:poważaniem|wyrazami)|(?:[….]\s?){4,}|_{4,}|\[?(?:własnoręczny\s+)?podpis)/iu;
const ANNEX = /^[\s*_]*załącznik\s+(?:(?:nr|numer)\s*)?(?:\d|[A-Z](?![\p{L}])|[IVX]+(?![\p{L}]))/iu;
const CHANGES_NOTE = /^[\s*_]*(?:co\s+(?:zmieni|uzupełni|popraw)|(?:lista\s+|wykaz\s+)?zmian[ay]?\s*:|zmienion[oe]|uzupełnion[oe]|do\s+(?:uzupełnienia|sprawdzenia)|przed\s+(?:złożeniem|wysłaniem))/iu;
const RULE_LINE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u;
/** Where the part after the letter begins among the answer's lines, the title at `titleAt`; -1 when none does. */
function workingPartAt(lines: readonly string[], titleAt: number): number {
  let closed = false;
  for (let index = titleAt + 1; index < lines.length; index += 1) {
    const { text, heading } = plainLine(lines[index]!);
    if (text.length <= 100 && (heading || !/[.;]$/u.test(text)) && WORKING_PART.test(text)) return index;
    if (LETTER_CLOSED.test(text)) closed = true;
    if (closed && RULE_LINE.test(lines[index]!)) {
      const next = lines.findIndex((line, at) => at > index && line.trim() !== "");
      // A numbered annex under a rule belongs to the document: a lease lost its annexes 2 to 8 there (2026-12-27).
      const after = next > 0 ? plainLine(lines[next]!) : null;
      // "**Co zmieniono:** …" the same without a heading (live correction 2026-12-29).
      if (after && (after.heading || CHANGES_NOTE.test(after.text)) && !ANNEX.test(after.text)) return index;
    }
  }
  return -1;
}
const earlier = (a: number, b: number): number => (a < 0 ? b : b < 0 ? a : Math.min(a, b));

// The answer's own sentence before the letter ("Poniżej pełna poprawiona wersja ...").
const INTRO = /^(?:poniżej|przygotowa\p{L}*|oto|poprawi\p{L}*|zgodnie\s+z|na\s+podstawie\s+(?:poprzedni|wcześniejsz)\p{L}*|zachowa\p{L}*|wersja)\b/iu;
// The date may stand alone ("26 grudnia 2026 r."): ending in a full stop, it was left out of the file as a sentence of
// the answer's (blind review 2026-12-27).
const PLACE_DATE = /^(?:(?:dnia\s+)?\d{1,2}\s+\p{L}{3,12}\s+\d{4}\s*(?:r\.?|roku)?$|(?:(?:⬛\s*)?\[[^\]\n]{1,40}\]|\p{Lu}[\p{L}-]+(?:[ -]\p{Lu}?[\p{L}-]+){0,2})\s*,\s*(?:dnia\s+)?(?:\[[^\]\n]{1,30}\]|\d{1,2}[.\s]))/u;
const ADDRESSEE = /^(?:do|adresat|odbiorca)\s*:\s*/iu;
const COURT = /^(?:Sąd|Naczelny\s+Sąd|Wojewódzki\s+Sąd|Trybunał|Krajowa\s+Izba\s+Odwoławcza)(?![\p{L}])/u;
const CONCERNS = /^[*_]*dotyczy:[*_]*\s+/iu;
const LETTER_LABEL = /^[\s=─–—-]*(?:(?:TREŚĆ|PROJEKT|TEKST)\s+(?:PISMA|DOKUMENTU|UMOWY|WEZWANIA|WNIOSKU)|PISMO)[\s:=─–—-]*$/u;
const LIST_ITEM = /^(?:\d{1,3}[.)]|[-•–]|\*(?!\*))\s+\S/u;

function plainLine(line: string): { text: string; heading: boolean } {
  const heading = /^\s{0,3}#{1,6}\s+/u.test(line);
  let text = line
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?)/u, "")
    // Links of the chat (the provision's anchor in the act): the label stays.
    .replace(/\[([^[\]\n]+)\]\((?:https?:)?[^)\s]+\)/gu, "$1")
    .replace(/[ \t]+$/u, "")
    .trim();
  // A line bold as a whole ("**ODPOWIEDŹ ...**") is a title or a heading, not a bold label.
  const whole = /^(\*\*|__)([^*_\n]+)\1$/u.exec(text);
  if (whole) text = whole[2]!.trim();
  // The skill's frame ("════════ TREŚĆ PISMA ════════"): its rules are no text of the letter. Taken for the title,
  // they carried the working part into the file (demand of 2026-12-26).
  text = text.replace(/^[═─━]{2,}\s*|\s*[═─━]{2,}$/gu, "");
  return { text, heading };
}

// The answer's section labels of the skill's contract ("## TREŚĆ PISMA") stand above the
// letter; they are no title of it ("WEZWANIE DO ZAPŁATY" is).
const CONTRACT_LABEL = /^(?:TREŚĆ|PROJEKT|TEKST)\s+(?:PISMA|DOKUMENTU|UMOWY|WEZWANIA|WNIOSKU)\s*:?$/u;

// A title of one word ("POZEW" over "o zapłatę"): not known, the pleading had no file and the notes for the lawyer
// went into the middle of it (live test 2026-12-29).
const ONE_WORD_TITLE = /^(?:POZEW|APELACJA|ZAŻALENIE|SPRZECIW|WNIOSEK|SKARGA|ZARZUTY|ODWOŁANIE|REPLIKA|DUPLIKA|WEZWANIE|ZAWIADOMIENIE|OŚWIADCZENIE|WYPOWIEDZENIE|REKLAMACJA|INTERWENCJA|PONAGLENIE|PETYCJA)$/u;

function titleLike(text: string): boolean {
  if (ONE_WORD_TITLE.test(text.replace(/[*_]/gu, "").trim())) return true;
  if (LIST_ITEM.test(text) || text.length > 200 || CONTRACT_LABEL.test(text.replace(/[*_]/gu, "").trim())) return false;
  const letters = [...text.replace(/\[[^\]]*\]/gu, "")].filter((char) => /\p{L}/u.test(char));
  if (letters.length < 8) return false;
  const upper = letters.filter((char) => char === char.toLocaleUpperCase("pl") && char !== char.toLocaleLowerCase("pl")).length;
  // "POZEW O ZAPŁATĘ": the one-letter word between is part of the title.
  return upper / letters.length >= 0.85 && /\p{L}{3,}\s+(?:\p{L}\s+)?\p{L}{2,}/u.test(text);
}

// A block of a party or an address: a few short lines, none of them a sentence.
function partyLike(block: string[]): boolean {
  return (
    block.length >= 2 &&
    block.length <= 7 &&
    block.every((line) => line.length <= 90 && !LIST_ITEM.test(line) && (LEGAL_FORM_END.test(line) || !/[.;!?]$/u.test(line.replace(/\b(?:r|ul|al|pl|lok|m|nr|os)\.$/u, ""))))
  );
}

const CLOSING = /^(?:z\s+poważaniem|z\s+wyrazami\s+szacunku|łączę\s+wyrazy\s+szacunku|z\s+up(?:oważnienia)?\.?)$/iu;

// A heading the answer wrote as a plain line ("Uzasadnienie", "Odpowiedź"): short, no sentence.
function headingLike(line: string): boolean {
  return (
    line.length <= 60 &&
    line.split(/\s+/u).length <= 8 &&
    /^\p{Lu}/u.test(line) &&
    !/[.,;:!?\]]$/u.test(line) &&
    !/[[§]/u.test(line) &&
    !LIST_ITEM.test(line) &&
    !CLOSING.test(line)
  );
}

// "Załączniki (kopie):" too: not known, the list stayed the last block and the file was said to have no signature
// (demand for payment, 2026-12-27).
const ATTACHMENTS = /^Załączniki\s*(?:\([^()]{1,40}\))?\s*:?$/iu;

// The line to sign on ("........", "______"): the renderer draws its own, so it is not the signer.
const SIGN_LINE = /^[.\u2026_\s]{5,}$/u;

// "Powód: Zakład Cegła sp. z o.o.": a labelled party of one line, no sentence of the answer's own.
const LABELLED_PARTY = /^[*_]*\p{Lu}[^:.]{1,40}:[*_]*\s+\S/u;

// The application's note on a bill pending in the Sejm: for the reader of the chat, never a line of the letter.
const LEGISLATIVE_NOTE = /^(?:>\s?)?Prace legislacyjne: w Sejmie jest projekt/u;

const SIGNATURE_WORD = /^[*_]*\[\s*(?:własnoręczny\s+|czytelny\s+)?podpis\p{L}*(?:\s+własnoręczny)?\s*\][*_]*$/iu;
// "(podpis)" over the name is the place to sign; under the name it is the signature's own caption and stays.
const SIGNATURE_PLACE = /^[*_]*\(\s*podpis\p{L}*\s*\)[*_]*$/iu;
// "Prezes Zarządu Lumen sp. z o.o.": the full stop of a company's legal form ends no sentence.
const LEGAL_FORM_END = /(?:sp\.\s*(?:z\s*o\.\s?o|k|j|p)|s\.\s?[akc]|p\.\s?s\.\s?a|s\.\s?k\.\s?a)\.$/iu;

function signatureLike(lines: string[]): boolean {
  const block = lines.filter((line) => !SIGN_LINE.test(line));
  return (
    block.length >= 1 &&
    block.length <= 3 &&
    block.every((line) => line.length <= 70 && !LIST_ITEM.test(line) && (!/[.:;!?,]$/u.test(line) || LEGAL_FORM_END.test(line)) && !META_HEADING.test(line))
  );
}

/** Blocks of lines separated by blank lines, with the heading flag of their first line. */
function blocksOf(lines: Array<{ text: string; heading: boolean }>): Array<{ lines: string[]; heading: boolean }> {
  const blocks: Array<{ lines: string[]; heading: boolean }> = [];
  let current: { lines: string[]; heading: boolean } | null = null;
  for (const line of lines) {
    if (!line.text) {
      current = null;
      continue;
    }
    // A Markdown heading is its own block even without a blank line around it.
    if (line.heading || !current || current.heading) {
      current = { lines: [line.text], heading: line.heading };
      blocks.push(current);
    } else {
      current.lines.push(line.text);
    }
  }
  return blocks;
}

const PETITUM = /(?<![\p{L}])(?:wnosz[ęe]|wnosi\s+o|wnoszą|wzywam|wzywamy|żądam|żądamy|domagam\s+się|domagamy\s+się)(?![\p{L}])/iu;
const LETTER_START = /^[#=*_\s-]*TREŚĆ\s+PISMA(?![\p{L}])/iu;
const LETTER_END = /^[-=*_\s]*KONIEC\s+PISMA(?![\p{L}])/iu;

// A heading of a report or of its numbered part: "żądamy obniżenia kary" under "PRZEJŚCIE III: RAPORT ADVERSARIALNY" made
// the rest of the analysis a letter, its sums replaced with fields (live court analysis 2027-01-01).
const REPORT_TITLE = /^[#*_\s]*(?:§|(?:RAPORT|PRZEJŚCIE|ANALIZA|OPINIA|EXECUTIVE|WYNIKI?|WERYFIKACJA|AUTOKOREKTA|MAPA|MACIERZ|STRESZCZENIE|PODSUMOWANIE|OCENA|PREDYKCJA|REKOMENDACJE|NOTATKA)(?![\p{L}]))/u;

/** The lines of the answer its letter takes: from the court or the place and date above the title to the report below it. */
export function answerLetterLines(answer: string): { from: number; to: number } | null {
  const written = (answer.replace(/\r\n?/gu, "\n").split(/⚖️|\bWażna informacja:/u)[0] ?? "").split("\n");
  const lines = written.map((line) => plainLine(line).text);
  // The title with the motions under it, no other title between them: an answer may open with a report under its own
  // capitals and mention motions there, and a letter ends with "wnoszę jak na wstępie".
  let titleAt = lines.findIndex((line, index) => {
    if (!titleLike(line) || REPORT_TITLE.test(line)) return false;
    const next = lines.slice(index + 1, index + 41).findIndex((below) => PETITUM.test(below) || titleLike(below));
    return next >= 0 && PETITUM.test(lines[index + 1 + next]!);
  });
  // A letter that asks in no such words ("Proszę o …", "Oświadczam, że …") but is closed by its end line: the first title
  // under "TREŚĆ PISMA", or of the answer.
  const closedAt = titleAt < 0 ? lines.findIndex((line) => LETTER_END.test(line)) : -1;
  if (closedAt > 0) {
    const opened = lines.findLastIndex((line, index) => index < closedAt && LETTER_START.test(line));
    titleAt = lines.findIndex((line, index) => index > opened && index < closedAt && titleLike(line));
  }
  if (titleAt < 0) return null;
  // The court nearest above the title (a report above the letter names it too), the place and date over it.
  const nearest = (from: number, reach: number, pattern: RegExp) => lines.findLastIndex((line, index) => index < from && index >= from - reach && pattern.test(line));
  const courtAt = nearest(titleAt, 60, COURT);
  const dateAt = nearest(courtAt < 0 ? titleAt : courtAt, courtAt < 0 ? 60 : 6, PLACE_DATE);
  const headerAt = dateAt < 0 ? courtAt : dateAt;
  const endAt = earlier(
    lines.findIndex((line, index) => index > titleAt && (LETTER_END.test(line) || CONTROL_LINE.test(line) || (line.length <= 60 && META_HEADING.test(line.replace(/[*_]/gu, ""))))),
    workingPartAt(written, titleAt)
  );
  return { from: headerAt < 0 ? titleAt : headerAt, to: endAt < 0 ? lines.length : endAt };
}

/** The lines of the answer its contract takes, as answerLetterMarkup() reads it: from the title to the notes below it. */
export function answerContractLines(answer: string): { from: number; to: number } | null {
  const written = (answer.replace(/\r\n?/gu, "\n").split(/⚖️|\bWażna informacja:/u)[0] ?? "").split("\n");
  const lines = written.map(plainLine);
  const titleAt = lines.findIndex((line) => titleLike(line.text));
  if (titleAt < 0) return null;
  const endAt = earlier(
    lines.findIndex((line, index) => index > titleAt && (CONTROL_LINE.test(line.text) || (line.text.length <= 60 && META_HEADING.test(line.text.replace(/[*_]/gu, ""))))),
    workingPartAt(written, titleAt)
  );
  return { from: titleAt, to: endAt < 0 ? lines.length : endAt };
}

/** The wording of the answer's letter when it asks for something (a pleading, a demand); null otherwise. */
export function letterText(answer: string): string | null {
  const range = answerLetterLines(answer);
  if (!range) return null;
  const text = answer.replace(/\r\n?/gu, "\n").split("\n").slice(range.from, range.to).join("\n");
  return PETITUM.test(text) ? text : null;
}

/**
 * The letter of a chat answer in the letter markup (letter-markup.ts), its wording as the
 * answer has it; null when the answer holds no letter (no title in capitals, no body).
 * The verification markers stay: the export gate reads them and the file is without them.
 */
export function answerLetterMarkup(answer: string): string | null {
  const body = answer.replace(/\r\n?/gu, "\n").split(/⚖️|\bWażna informacja:/u)[0] ?? "";
  // A section label of the skill's contract is no line of the letter.
  const lines = body
    .split("\n")
    .map(plainLine)
    .map((line) => {
      const label = line.text.replace(/[*_]/gu, "").trim();
      return LEGISLATIVE_NOTE.test(line.text) || CONTRACT_LABEL.test(label) || (line.heading && CONTRACT_LABEL.test(label.toLocaleUpperCase("pl"))) || /^(?:-{3,}|&nbsp;|<br\s*\/?>)$/iu.test(label) ? { ...line, text: "" } : line;
    });
  const titleAt = lines.findIndex((line) => titleLike(line.text));
  if (titleAt < 0) return null;
  const metaAt = earlier(
    lines.findIndex((line, index) => index > titleAt && (LETTER_END.test(line.text) || CONTROL_LINE.test(line.text) || (line.text.length <= 60 && META_HEADING.test(line.text.replace(/[*_]/gu, ""))))),
    workingPartAt(body.split("\n"), titleAt)
  );
  // The model's own report over a rule ("Po kontroli … poprawiłem", its table of changes, "---") is no header of the
  // letter: a header has no table and no long sentence. Without this it stood above a contract's title (2026-12-27).
  const written = body.split("\n");
  const ruleAt = written.findLastIndex((line, index) => index < titleAt && /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line));
  const report = ruleAt > 0 && written.slice(0, ruleAt).some((line) => /^\s*\|.*\|\s*$/u.test(line) || line.trim().length > 120);
  // "TREŚĆ PISMA", "=== PISMO ===" over the letter: what stands above that label is the answer's own part ("Gdzie: u
  // komornika …"), never the letter's header (2026-12-27).
  const labelAt = written.findLastIndex((line, index) => index < titleAt && LETTER_LABEL.test(line.replace(/[*_#]/gu, "").trim()));
  const labelled = labelAt >= 0 && lines.slice(labelAt + 1, titleAt).some((line) => line.text);
  const before = blocksOf(lines.slice(Math.max(report ? ruleAt + 1 : 0, labelled ? labelAt + 1 : 0), titleAt));
  const after = blocksOf(lines.slice(titleAt + 1, metaAt < 0 ? lines.length : metaAt));
  if (!after.length) return null;

  const out: string[] = [];
  let sender = false;
  const party = (block: string[]) => {
    const [first, ...rest] = block;
    if (ADDRESSEE.test(first!)) {
      const label = first!.replace(ADDRESSEE, "").trim();
      out.push("@ADRESAT:", ...(label ? [label] : []), ...rest, "");
    } else if (COURT.test(first!)) {
      // A pleading's court is its addressee, not its sender; the parties follow as parties.
      out.push("@ADRESAT:", ...block, "");
      sender = true;
    } else {
      out.push(sender ? "@STRONA:" : "@NADAWCA:", ...block, "");
      sender = true;
    }
  };
  for (const block of before) {
    const [first] = block.lines;
    if (block.lines.length === 1 && PLACE_DATE.test(first!)) out.push(`@MIEJSCE_DATA: ${first}`, "");
    else if (block.lines.length === 1 && INTRO.test(first!)) continue;
    // "Dotyczy: reklamacji nr …, faktury z 24 sierpnia 2026 r." ends with a full stop and was left out of the file.
    else if (block.lines.length === 1 && CONCERNS.test(first!) && out.length) out.push(`@DOTYCZY: ${first!.replace(CONCERNS, "").trim()}`, "");
    else if (ADDRESSEE.test(first!) || partyLike(block.lines)) party(block.lines);
    // Without the legal form's exception the claimant "Powód: … sp. z o.o." was missing from the file (2026-12-27).
    else if (block.lines.every((line) => INTRO.test(line) || (/[.:]$/u.test(line) && !(LEGAL_FORM_END.test(line) && (LABELLED_PARTY.test(line) || out.length > 0))))) continue;
    else party(block.lines);
  }
  out.push(`@TYTUL: ${lines[titleAt]!.text}`, "");

  // The attachments close a pleading, below its signature ("(podpis)", the name, "Załączniki:"): with
  // them in the last block the signature was left as body text (live replica 2026-12-22).
  let attachments: string[] = [];
  let attachmentsNote = "";
  const listAt = after.findIndex((block, index) => index > 0 && block.lines.some((line) => ATTACHMENTS.test(line)));
  if (listAt > 0) {
    const block = after[listAt]!;
    const at = block.lines.findIndex((line) => ATTACHMENTS.test(line));
    const listed = [...block.lines.slice(at + 1), ...after.slice(listAt + 1).flatMap((next) => next.lines)];
    // Only a list: a section or a sentence after the heading stays where it is.
    if (listed.length && listed.every((line) => LIST_ITEM.test(line)) && !after.slice(listAt + 1).some((next) => next.heading)) {
      attachments = listed;
      attachmentsNote = /\([^()]+\)/u.exec(block.lines[at]!)?.[0] ?? "";
      after.splice(listAt, after.length - listAt, ...(at > 0 ? [{ lines: block.lines.slice(0, at), heading: block.heading }] : []));
    }
  }

  // The signer: the last block, a name (and a role) without a sentence's end.
  const last = after.at(-1)!;
  const signer = after.length > 1 && !last.heading && signatureLike(last.lines) ? after.pop()!.lines.filter((line) => !SIGN_LINE.test(line)) : null;
  // "[Miejscowość], dnia [data]" above the title and once more above the signature: once in the file
  // (live test 2026-12-23). So with "[podpis]" under a name: the renderer draws the line to sign on.
  const closing = after.length > 1 && after.at(-1)!.lines.length === 1 ? after.at(-1)!.lines[0]! : null;
  const atTop = [...before, ...after.slice(0, 4)].filter((block) => block !== after.at(-1)).some((block) => block.lines.length === 1 && block.lines[0] === closing);
  if (closing && atTop && (PLACE_DATE.test(closing) || /,\s*dnia\s[^.]{3,30}(?:r\.)?$/u.test(closing))) after.pop();
  if (signer && signer.length > 1 && SIGNATURE_PLACE.test(signer[0]!)) signer.shift();
  if (signer && signer.length > 1) signer.splice(0, signer.length, ...signer.filter((line, _index, all) => !SIGNATURE_WORD.test(line) || all.every((other) => SIGNATURE_WORD.test(other))));
  // Joint representation: a second person signs above, on a line of their own ("______", the name, the role), under
  // "Za … sp. z o.o.:". Each keeps their line; without this the first of them stood in the body of the letter.
  if (signer && SIGN_LINE.test(last.lines[0]!)) {
    const others: string[] = [];
    while (after.length > 1 && !after.at(-1)!.heading && SIGN_LINE.test(after.at(-1)!.lines[0]!) && signatureLike(after.at(-1)!.lines)) others.unshift(...after.pop()!.lines);
    const above = after.length > 1 && !after.at(-1)!.heading && after.at(-1)!.lines.length === 1 ? after.at(-1)!.lines[0]! : "";
    const onBehalf = /^(?:za|w\s+imieniu)\s+\S.{2,110}$/iu.test(above) && !PETITUM.test(above) ? [after.pop()!.lines[0]!] : [];
    if (others.length || onBehalf.length) signer.unshift(...onBehalf, ...others, last.lines[0]!);
  }
  let opening = true;
  for (const block of after) {
    const [first] = block.lines;
    // The parties right under the title (as some answers put them), before the body.
    if (opening && !block.heading && (ADDRESSEE.test(first!) || partyLike(block.lines))) {
      party(block.lines);
      continue;
    }
    if (opening && block.lines.length === 1 && PLACE_DATE.test(first!)) {
      out.push(`@MIEJSCE_DATA: ${first}`, "");
      continue;
    }
    opening = false;
    if (block.heading || (block.lines.length === 1 && (headingLike(first!) || PLAIN_SECTION.test(first!)))) {
      out.push(`@SEKCJA: ${block.lines.join(" ")}`, "");
      continue;
    }
    out.push(...block.lines, "");
  }
  if (signer) out.push("@PODPIS:", ...signer);
  if (attachments.length) out.push(`@ZALACZNIKI:${attachmentsNote ? ` ${attachmentsNote}` : ""}`, ...attachments);
  return out.join("\n").trimEnd();
}

const TABLE_RULE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/u;

/**
 * An analysis or report answer (no letter in it) in the same markup: its first heading is the
 * title, its headings are sections, its paragraphs, quotes and lists stay as written. The file
 * comes from the answer's text without a model turn (a local model writing the document's JSON
 * again took minutes and failed: DOCUMENT_AST_JSON_INVALID). null for an answer without a body.
 */
export function answerReportMarkup(answer: string, whole = false): string | null {
  const body = answer.replace(/\r\n?/gu, "\n").split(/⚖️|\bWażna informacja:/u)[0] ?? "";
  // A quotation stays a quotation ("> ") and an indented item a sub-point in the file
  // (audit 2026-12-20: both reached the file as plain paragraphs).
  const lines = body.split("\n").map((raw) => {
    const line = plainLine(raw);
    const indent = (/^[ \t]*/u.exec(raw)![0]).replace(/\t/gu, "    ").length;
    if (/^\s{0,3}>/u.test(raw) && line.text && !line.heading) line.text = `> ${line.text}`;
    else if (indent >= 2 && LIST_ITEM.test(line.text)) line.text = `${" ".repeat(indent)}${line.text}`;
    return line;
  });
  // A contract's own section may be called "Weryfikacja": its text is taken whole.
  const metaAt = whole ? -1 : lines.findIndex((line, index) => index > 0 && line.text.length <= 60 && META_HEADING.test(line.text.replace(/[*_]/gu, "")));
  const blocks = blocksOf(lines.slice(0, metaAt < 0 ? lines.length : metaAt));
  const first = blocks[0];
  if (!first) return null;
  const titled = first.heading || (first.lines.length === 1 && first.lines[0]!.length <= 120 && !LIST_ITEM.test(first.lines[0]!));
  const title = titled ? blocks.shift()!.lines.join(" ").replace(/[*_]{2}/gu, "").trim() : "ANALIZA PRAWNA";
  // A short reply (a question for missing data, a one-line note) is no document.
  if (blocks.reduce((sum, block) => sum + block.lines.join(" ").length, 0) < 200) return null;
  const out = [`@TYTUL: ${title.toLocaleUpperCase("pl")}`, ""];
  for (const block of blocks) {
    const [head] = block.lines;
    if (block.heading || (block.lines.length === 1 && headingLike(head!))) {
      out.push(`@SEKCJA: ${block.lines.join(" ").replace(/[*_]{2}/gu, "").replace(/:$/u, "")}`, "");
      continue;
    }
    for (const line of block.lines) {
      // A Markdown table stays a table (the markup's "| a | b |" rows and "|---|" rule).
      if (TABLE_RULE.test(line)) {
        if (line.includes("|")) out.push(`|${"---|".repeat(Math.max(1, line.replace(/^\||\|$/gu, "").split("|").length))}`);
        continue;
      }
      if (/^\|.*\|$/u.test(line)) {
        out.push(line);
        continue;
      }
      const text = line.replace(/^(\s*)[*•–]\s+/u, "$1- ");
      // A heading inside a block ("**Kwalifikacja:**" alone on its line) opens a section.
      const label = /^(\*\*|__)([^*_\n]{2,60}?):?\1:?$/u.exec(text);
      out.push(label ? `\n@SEKCJA: ${label[2]!.trim()}\n` : text);
    }
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/gu, "\n\n").trimEnd();
}

/**
 * The letter a pipeline step marked ("=== PISMO ===" … "=== KONIEC PISMA ==="), the last one when joined
 * steps wrote several; the answer as it is when none is marked. Without this the file of such an answer
 * took "KONIEC PISMA" for the title, carried the step's report and lost the letter's sentences
 * ("Wnoszę o zasądzenie…"), found 2026-12-25.
 */
export function markedLetter(answer: string): string {
  const block = /(?:^|\n)[ \t]*=== PISMO ===[^\n]*\n([\s\S]*?)(?=\n[ \t]*=== (?:KONIEC PISMA|CIĄG DALSZY) ===|$(?![\s\S]))/gu;
  const last = [...answer.replace(/\r\n?/gu, "\n").matchAll(block)].map((match) => match[1]!.trim()).filter(Boolean).at(-1);
  return last ?? answer;
}

/** The answer's file markup: its letter when it holds one, else the analysis as a report. */
/** The chat's links to the case's passages ("[[LEXDOCREF:docref_2]]"): not part of a file. */
export function withoutDocumentCitationMarkers(text: string): string {
  return text.replace(passageLinks(), "");
}

// A symbol left after the restoration stands for nothing the key knows (a model wrote "[PII:PERSON:0002]" for
// a name the application had not recognised, live test 2026-12-23): in the chat it stays as it is, in the file
// it is a field to fill in, or no file is made (AST_TOKEN_IN_TEXT_NODE).
const GAP_LABEL: Record<string, string> = { PERSON: "imię i nazwisko", ADDRESS: "adres", PESEL: "PESEL" };
const withFieldsForUnknownSymbols = (text: string): string =>
  text.replace(/\[PII:([A-Z_]+):\d{4}(?::[A-Z]+)?\]/gu, (_token, kind: string) => `[⬛ UZUPEŁNIJ: ${GAP_LABEL[kind] ?? "dane"}]`);

/**
 * The contract an answer holds: between the lines the contract steps ask for, else from its title
 * ("# UMOWA WDROŻENIOWA NR 8/2026", with "§ 1" below) to the next heading of the same rank ("# Uwagi do projektu").
 */
export function contractText(answer: string): string | null {
  const text = answer.replace(/\r\n?/gu, "\n");
  const marked = /(?:^|\n)[ \t]*=== TEKST UMOWY ===[^\n]*\n([\s\S]*?)\n[ \t]*=== KONIEC TEKSTU UMOWY ===/u.exec(text)?.[1];
  const titled = /(?:^|\n)(# (?:\*\*)?(?:UMOWA|ANEKS|POROZUMIENIE|REGULAMIN)(?!\p{L})[^\n]*\n[\s\S]*?)(?=\n# |\n[═=]{3,}|$(?![\s\S]))/u.exec(text)?.[1];
  const found = (marked ?? titled)?.trim();
  return found && /(?:^|\n)[#*\s]*§\s*1(?!\d)/u.test(found) ? found : null;
}

export function answerDocumentMarkup(answer: string): { markup: string; letter: boolean; contract?: boolean } | null {
  const contract = contractText(answer);
  if (contract) {
    // "Zamawiający: ______": underscores are read as emphasis and the file had no line to sign on (contract of 2026-12-27).
    const lined = contract.replace(/\n+> Prace legislacyjne: w Sejmie jest projekt[^\n]*/gu, "").replace(/_{4,}/gu, (rule) => "…".repeat(Math.min(39, rule.length)));
    const markup = answerReportMarkup(withFieldsForUnknownSymbols(withoutDocumentCitationMarkers(lined)), true);
    if (markup) return { markup, letter: true, contract: true };
  }
  answer = withFieldsForUnknownSymbols(withoutDocumentCitationMarkers(markedLetter(answer)));
  const letter = answerLetterMarkup(answer);
  if (letter) return { markup: letter, letter: true };
  const report = answerReportMarkup(answer);
  return report ? { markup: report, letter: false } : null;
}
