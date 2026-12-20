import type {
  LegalBlockNode,
  LegalDocumentAst,
  LegalDocumentType,
  LegalInlineNode,
  LegalStyleProfile
} from "./legal-document-ast.js";
import type { PersonCase } from "./privacy/person-morphology.js";

// A letter in the model's markup, made into the document AST by the application: the model
// writes the text and names its parts, the layout is the application's (the office's
// templates), and nothing of the text changes on the way. Easier for a model than JSON and
// without its failures (a cut object, a block shape, the wrong field).
//
// @MIEJSCE_DATA: Warszawa, 23 września 2026 r.
// @NADAWCA:            (or @ADRESAT:, @STRONA: Wnioskodawca (klient):) the lines of the block below
// @DOTYCZY: Umowy pożyczki nr 1 z dnia 16 sierpnia 2024 r.
// @TYTUL: OŚWIADCZENIE O SPEŁNIANIU ŚWIADCZEŃ Z ZASTRZEŻENIEM ZWROTU
// @PODSTAWA: (art. 35 ustawy o rozpatrywaniu reklamacji)
// @SEKCJA: I. Żądanie
// @PODSEKCJA: 1. Zawarcie umowy   (a subsection of a long pleading or contract)
// a paragraph per line; "1." / "-" lines are a list; **Etykieta:** is bold
// @PODPIS:             the signer's lines below (none: a field to fill in)
// @ZALACZNIKI:         a list below

export const LETTER_MARKUP_MARKERS = [
  "MIEJSCE_DATA",
  "NADAWCA",
  "ADRESAT",
  "STRONA",
  "DOTYCZY",
  "TYTUL",
  "PODSTAWA",
  "SEKCJA",
  "PODSEKCJA",
  "PODPIS",
  "ZALACZNIKI"
] as const;

const MARKER = /^\s*@([A-ZŁ_]+)\s*:?\s*(.*)$/u;
const TABLE_ROW = /^\|.*\|$/u;
const TABLE_RULE = /^\|(?:\s*:?-{3,}:?\s*\|)+$/u;
const SUB_LETTER = /^\s*([a-z])\)\s+(\S.*)$/u;
const LIST_ITEM = /^\s*(?:(\d{1,3}[.)])|([-•–]|\*(?!\*)))\s+(\S.*)$/u;
// "Załączniki", "IV. Załączniki:", "**Załączniki:**" (a heading or a line before the list).
const ATTACHMENTS_HEADING = /^(?:\*\*)?(?:[IVXL]+\.\s*)?(?:(?:wykaz|spis|lista)\s+)?za[łl][aą]cznik(?:i|ów)(?:\s+do\s+\p{L}+)?\s*:?\s*(?:\*\*)?\s*:?$/iu;
const ALIAS = /\[(LMPII:D\d{2}:[A-Z_]+:\d{4})(?:\|(NOM|GEN|DAT|ACC|INS|LOC|VOC))?\]/gu;
const SIGNATURE_LINE = "……………………………………";

/** True when the answer is a letter in the markup (its title is marked). */
export function isLetterMarkup(answer: string): boolean {
  return /^\s*@TYTUL\s*:/mu.test(answer);
}

/** Text with **bold** spans and generation aliases ([LMPII:D01:PERSON:0001|GEN]) as AST nodes. */
export function markupInlines(text: string, bold = false): LegalInlineNode[] {
  const nodes: LegalInlineNode[] = [];
  const pushText = (value: string, strong: boolean) => {
    if (!value) return;
    const last = nodes[nodes.length - 1];
    if (last?.type === "text" && Boolean(last.bold) === strong) {
      last.text += value;
      return;
    }
    nodes.push({ type: "text", text: value, ...(strong ? { bold: true as const } : {}) });
  };
  const parts = text.split(/(\*\*[^*\n]+\*\*)/u);
  for (const part of parts) {
    const strong = bold || /^\*\*[^*\n]+\*\*$/u.test(part);
    const body = /^\*\*[^*\n]+\*\*$/u.test(part) ? part.slice(2, -2) : part;
    let at = 0;
    for (const match of body.matchAll(ALIAS)) {
      pushText(body.slice(at, match.index), strong);
      nodes.push({
        type: "pii_ref",
        alias: `[${match[1]}]`,
        ...(match[2] ? { case: match[2] as PersonCase } : {})
      });
      at = match.index! + match[0].length;
    }
    pushText(body.slice(at), strong);
  }
  return nodes;
}

/**
 * A letter the model's answer cut short: the provider's own note ("[ODPOWIEDŹ UCIĘTA …]"), or a
 * letter or pleading with no signature whose text stops mid-sentence. Such a text never becomes
 * a file (before, it was laid out as a shorter letter with the note as its last paragraph).
 */
export function isTruncatedLetter(answer: string, documentType?: LegalDocumentType): boolean {
  if (/\[ODPOWIEDŹ UCIĘTA\b/u.test(answer)) return true;
  if (documentType !== "letter" && documentType !== "pleading") return false;
  if (/^\s*@PODPIS\b/mu.test(answer)) return false;
  const last = answer.trimEnd().split("\n").at(-1)?.trim() ?? "";
  return Boolean(last) && !/^@/u.test(last) && !/[.!?:;)\]»”"…]$/u.test(last);
}

export class LetterMarkupError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "LetterMarkupError";
  }
}

/** The letter in the markup as a document AST; LETTER_MARKUP_* errors for the repair round. */
export function letterMarkupAst(
  answer: string,
  options: { documentType: LegalDocumentType; styleProfile: LegalStyleProfile }
): LegalDocumentAst {
  const lines = answer.replace(/\r\n?/gu, "\n").split("\n");
  const first = lines.findIndex((line) => MARKER.test(line));
  if (first < 0) throw new LetterMarkupError("LETTER_MARKUP_MISSING");
  const blocks: LegalBlockNode[] = [];
  let title = false;
  let body = 0;
  // An ordered list keeps its first number ("23." after a heading or a blank line renders 23,
  // not 1: points run through a whole pleading, also one written in parts).
  // Sub-points ("a)", or "1)" under a point ending with a colon) are level 1 of the same list,
  // a dash under a sub-point ending with a colon level 2: the points' numbering runs on.
  let list: { ordered: boolean; start: number; items: LegalInlineNode[][]; levels: number[]; top: number; subStyle?: "number" } | null = null;
  // The list of attachments has its own numbering from 1, one list to the next section: the
  // numbers the text gave it (points 73, 74 continued, a blank line between items) are not kept.
  let attachments = false;
  const flushList = () => {
    if (list?.items.length) {
      const nested = list.levels.some((level) => level > 0);
      blocks.push({
        type: "list",
        ordered: list.ordered,
        ...(list.ordered && list.start > 1 ? { start: list.start } : {}),
        items: list.items,
        ...(nested ? { levels: list.levels, ...(list.subStyle ? { subStyle: list.subStyle } : {}) } : {})
      });
    }
    list = null;
  };
  // The lines of a block (a party, a signature) up to the next marker or a blank line.
  const blockLines = (from: number): { lines: string[]; next: number } => {
    const out: string[] = [];
    let index = from;
    while (index < lines.length && !MARKER.test(lines[index]!) && lines[index]!.trim()) {
      out.push(lines[index]!.trim());
      index += 1;
    }
    return { lines: out, next: index };
  };
  const party = (label: string, rows: string[], role: "party" | "addressee" = "party") => {
    if (!label && !rows.length) return;
    // A label ("Wnioskodawca (klient):") is bold; without one the name (first line) is.
    const content: LegalInlineNode[] = label
      ? [...markupInlines(label, true), ...(rows.length ? markupInlines(`\n${rows.join("\n")}`) : [])]
      : [...markupInlines(rows[0]!, true), ...(rows.length > 1 ? markupInlines(`\n${rows.slice(1).join("\n")}`) : [])];
    blocks.push({ type: "paragraph", role, content });
  };

  for (let index = first; index < lines.length; index += 1) {
    const line = lines[index]!;
    const marker = MARKER.exec(line);
    if (marker) {
      flushList();
      const name = marker[1]!;
      const rest = marker[2]!.trim();
      attachments = name === "ZALACZNIKI" || ((name === "SEKCJA" || name === "PODSEKCJA") && ATTACHMENTS_HEADING.test(rest));
      switch (name) {
        case "MIEJSCE_DATA":
          if (rest) blocks.push({ type: "paragraph", role: "place_date", content: markupInlines(rest) });
          break;
        case "NADAWCA":
        case "ADRESAT":
        case "STRONA": {
          const rows = blockLines(index + 1);
          party(
            name === "STRONA" ? rest : "",
            name === "STRONA" ? rows.lines : [...(rest ? [rest] : []), ...rows.lines],
            name === "ADRESAT" ? "addressee" : "party"
          );
          index = rows.next - 1;
          break;
        }
        case "DOTYCZY":
          if (rest) blocks.push({ type: "paragraph", role: "subject", content: [{ type: "text", text: "Dotyczy: ", bold: true }, ...markupInlines(rest)] });
          break;
        case "TYTUL":
          if (!rest) throw new LetterMarkupError("LETTER_MARKUP_TITLE_EMPTY");
          blocks.push({ type: "heading", level: 1, content: markupInlines(rest) });
          title = true;
          break;
        case "PODSTAWA":
          if (rest) blocks.push({ type: "paragraph", role: "basis", content: markupInlines(rest) });
          break;
        case "SEKCJA":
          if (rest) blocks.push({ type: "heading", level: 2, content: markupInlines(rest) });
          break;
        case "PODSEKCJA":
          if (rest) blocks.push({ type: "heading", level: 3, content: markupInlines(rest) });
          break;
        case "PODPIS": {
          const rows = blockLines(index + 1);
          const signer = [...(rest ? [rest] : []), ...rows.lines];
          blocks.push({ type: "signature", content: markupInlines([SIGNATURE_LINE, ...(signer.length ? signer : ["[imię i nazwisko]"])].join("\n")) });
          index = rows.next - 1;
          break;
        }
        case "ZALACZNIKI":
          blocks.push({ type: "heading", level: 2, content: [{ type: "text", text: "Załączniki:" }] });
          break;
        default:
          throw new LetterMarkupError(`LETTER_MARKUP_UNKNOWN_MARKER:${name}`);
      }
      continue;
    }
    const text = line.trim();
    if (!text) {
      if (!attachments) flushList();
      continue;
    }
    // A table: consecutive lines "| a | b |"; a "|---|---|" line under the first row marks it
    // as the header (repeated on each page). Without the markup it was a paragraph of bars.
    if (TABLE_ROW.test(text)) {
      flushList();
      const rows: string[][] = [];
      let header = false;
      let next = index;
      while (next < lines.length && TABLE_ROW.test(lines[next]!.trim())) {
        const row = lines[next]!.trim();
        if (TABLE_RULE.test(row)) {
          if (rows.length === 1) header = true;
        } else {
          rows.push(row.replace(/^\|/u, "").replace(/\|$/u, "").split(/(?<!\\)\|/u).map((cell) => cell.replace(/\\\|/gu, "|").trim()));
        }
        next += 1;
      }
      index = next - 1;
      if (rows.length) {
        const columns = Math.min(30, Math.max(...rows.map((row) => row.length)));
        blocks.push({
          type: "table",
          ...(header && rows.length > 1 ? { headerRows: 1 } : {}),
          rows: rows.slice(0, 300).map((row) =>
            Array.from({ length: columns }, (_, column) => {
              const value = row[column] ?? "";
              return { blocks: value ? [{ type: "paragraph" as const, content: markupInlines(value, header && row === rows[0]) }] : [] };
            })
          )
        });
        body += 1;
      }
      continue;
    }
    // "Załączniki:" as a plain line opens the attachments too.
    if (ATTACHMENTS_HEADING.test(text) && !LIST_ITEM.test(line)) {
      flushList();
      attachments = true;
      blocks.push({ type: "paragraph", content: markupInlines(text) });
      body += 1;
      continue;
    }
    // A sub-point of the list being read: "a)" (letters), "1)" right under a point that ends with
    // a colon or after another such sub-point, a dash under a sub-point that ends with a colon.
    const last = list?.items[list.items.length - 1];
    const lastText = last ? last.map((node) => ("text" in node ? node.text : "")).join("").trim() : "";
    const lastLevel = list?.levels[list.levels.length - 1] ?? 0;
    const letter = SUB_LETTER.exec(line);
    const listed = LIST_ITEM.exec(line);
    const opensSub = lastText.endsWith(":");
    if (list && !attachments && list.ordered) {
      const digitSub = listed?.[1]?.endsWith(")") && (lastLevel === 1 ? list.subStyle === "number" : opensSub && lastLevel === 0);
      const dashSub = listed && !listed[1] && lastLevel >= 1 && (opensSub || lastLevel === 2);
      if ((letter && (lastLevel >= 1 || opensSub)) || digitSub || dashSub) {
        if (digitSub && lastLevel === 0) list.subStyle = "number";
        list.items.push(markupInlines((letter ? letter[2]! : listed![3]!).trim()));
        list.levels.push(dashSub ? 2 : 1);
        body += 1;
        continue;
      }
    }
    const item = listed;
    if (item) {
      const ordered = Boolean(item[1]);
      const number: number = attachments ? (list ? list.start + list.items.length : 1) : ordered ? Number.parseInt(item[1]!, 10) : 0;
      // A number out of sequence ("1." after "7.") starts a new list from that number.
      if (list && (list.ordered !== ordered || (ordered && number !== list.start + list.top))) flushList();
      list ??= { ordered, start: ordered && number >= 1 && number <= 9_999 ? number : 1, items: [], levels: [], top: 0 };
      list.items.push(markupInlines(item[3]!.trim()));
      list.levels.push(0);
      list.top += 1;
      body += 1;
      continue;
    }
    flushList();
    blocks.push({ type: "paragraph", content: markupInlines(text) });
    body += 1;
  }
  flushList();
  if (!title) throw new LetterMarkupError("LETTER_MARKUP_TITLE_MISSING");
  if (!body) throw new LetterMarkupError("LETTER_MARKUP_BODY_MISSING");
  if (isTruncatedLetter(answer, options.documentType)) throw new LetterMarkupError("LETTER_MARKUP_TRUNCATED");
  return {
    schemaVersion: "1",
    documentType: options.documentType,
    locale: "pl-PL",
    styleProfile: options.styleProfile,
    blocks
  };
}

/** The contract the model follows in the generation turn (replaces the JSON contract). */
export const LETTER_MARKUP_CONTRACT = [
  "Return ONLY the finished letter in the LETTER MARKUP below: plain text, no JSON, no Markdown headings, no code fence, no commentary before or after it. Never output routing keys (legal, primarySkill, domainSkills, executionSkills, workflowExecutionSkill).",
  "Each part starts with its marker at the beginning of a line:",
  "@MIEJSCE_DATA: <place, date> — first line (e.g. \"Kraków, dnia 13 października 2026 r.\"; unknown: \"[Miejscowość], dnia [data]\").",
  "@NADAWCA: then the sender's lines below it (name first, then address, PESEL/NIP, e-mail), one per line.",
  "@ADRESAT: then the addressee's lines below it. For a labelled party use @STRONA: <label> (e.g. \"@STRONA: Wnioskodawca (klient):\", \"@STRONA: Pozwany:\") with its lines below.",
  "@DOTYCZY: <what the letter concerns> — optional, one line.",
  "@TYTUL: <TITLE IN CAPITALS> — required, one line.",
  "@PODSTAWA: <legal basis under the title, in parentheses> — optional.",
  "@SEKCJA: <I. Section title> — for a letter with sections (numbered with Roman numerals).",
  "@PODSEKCJA: <1. Subsection title> — a subsection under the current section (long pleadings, contracts).",
  "Body: one paragraph per line; list items start with \"1.\" (numbered) or \"- \" (bullets); **label:** marks a bold label at the start of a paragraph or item (e.g. \"**Żądanie główne:** …\").",
  "A table: one row per line between bars, \"| Pozycja | Kwota |\", then \"|---|---|\" under a header row; no empty line inside the table.",
  "Sub-points: under a point that ends with a colon write \"a)\", \"b)\" … (or \"1)\", \"2)\"), and under such a sub-point ending with a colon \"- \"; the points' numbers run on after them.",
  "@PODPIS: then the signer's name below it (unknown: leave the line empty).",
  "@ZALACZNIKI: then the attachments as a numbered list below it, its own numbering from 1 (not the numbers of the points before it; only when there are attachments).",
  "Copy the letter's text from the conversation without changing its substance: no shortening, no new claims, no meta-sections (DANE DO UZUPEŁNIENIA, UWAGI, CO DALEJ, HYBRID-VALIDATION, disclaimers, verification markers).",
  "Missing user data go into neutral square-bracket fields such as [Kwota] or [Termin zapłaty]; never [UZUPEŁNIJ].",
  "A person, firm or address of the case is written ONLY as its generation alias from the map below, with the grammatical case of this occurrence after a bar: [LMPII:D01:PERSON:0001|GEN] after \"wobec\", [LMPII:D01:ADDRESS:0001|LOC] after \"przy\" (NOM, GEN, DAT, ACC, INS, LOC, VOC). The value is inflected locally; never write the name or the address yourself."
].join("\n");
