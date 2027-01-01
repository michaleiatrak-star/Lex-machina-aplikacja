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
  "ZALACZNIKI",
  "SPIS_TRESCI"
] as const;

const MARKER = /^\s*@([A-ZŁ_]+)\s*:?\s*(.*)$/u;
const TABLE_ROW = /^\|.*\|$/u;
const TABLE_RULE = /^\|(?:\s*:?-{3,}:?\s*\|)+$/u;
// "- a) text": the letter is the mark, the bullet before it gave the file two ("• a)", contract 2026-12-27).
const BULLETED_LETTER = /^(\s*)[-•–*]\s+(?=[a-z]\)\s+\S)/u;
const SUB_LETTER = /^\s*([a-z])\)\s+(\S.*)$/u;
const LIST_ITEM = /^\s*(?:(\d{1,3}[.)])|([-•–]|\*(?!\*)))\s+(\S.*)$/u;
// "Załączniki", "IV. Załączniki:", "**Załączniki:**" (a heading or a line before the list).
const ATTACHMENTS_HEADING = /^(?:\*\*)?(?:[IVXL]+\.\s*)?(?:(?:wykaz|spis|lista)\s+)?za[łl][aą]cznik(?:i|ów)(?:\s+do\s+\p{L}+)?\s*:?\s*(?:\*\*)?\s*:?$/iu;
const ALIAS = /\[(LMPII:D\d{2}:[A-Z_]+:\d{4})(?:\\?\|(NOM|GEN|DAT|ACC|INS|LOC|VOC))?\]/gu;
const SIGNATURE_LINE = "……………………………………";
// A footnote: "[^1]" in the text, "[^1]: its content" on a line of its own anywhere in the body.
const FOOTNOTE_REF = /\[\^([^\]\s]{1,12})\]/gu;
const FOOTNOTE_DEF = /^\s*\[\^([^\]\s]{1,12})\]:\s*(\S.*)$/u;
// Proposed edits and comments (CriticMarkup): {++inserted++}, {--deleted--}, {~~old~>new~~},
// {==words==}{>>comment<<} and a comment alone {>>comment<<}; Word shows them as tracked changes
// and margin comments.
const CRITIC = /\{(\+\+|--)(.+?)\1\}|\{~~(.+?)~>(.*?)~~\}|\{==(.+?)==\}[ \t]?\{>>(.+?)<<\}|\{>>(.+?)<<\}/gu;

/** The text as it reads once the proposed edits are accepted, without comments. */
export function acceptCriticMarkup(text: string): string {
  if (!text.includes("{")) return text;
  return text.replace(CRITIC, (_whole, mark?: string, body?: string, _old?: string, replacement?: string, anchored?: string) =>
    mark ? (mark === "++" ? body! : "") : replacement !== undefined ? replacement : anchored !== undefined ? anchored : ""
  );
}

/** True when the answer is a letter in the markup (its title is marked). */
export function isLetterMarkup(answer: string): boolean {
  return /^\s*@TYTUL\s*:/mu.test(answer);
}

export type EmphasisRun = { text: string; bold?: true; italic?: true };

// Markdown emphasis as the model writes it: ***both***, **bold**, __bold__, *italic*, _italic_;
// a backslash keeps the next mark as text ("\\*"), `code` is plain text. A single "*" or "_"
// opens only at a word's start and closes at its end ("5 * 3", "art_1", "Data: ______" stay text).
// A stray "**" with no partner is a formatting mark, never text, and is dropped.
const EMPHASIS_TOKEN = new RegExp(
  [
    String.raw`\\([*_#>\\|\[\]\u0060])`,
    String.raw`\*\*\*(?=\S)([^*\n]*?\S)\*\*\*`,
    String.raw`\*\*(?=\S)((?:[^*\n]|\*(?!\*))+?)(?<=\S)\*\*`,
    String.raw`(?<![\p{L}\p{N}_])__(?=[^\s_])([^_\n]*?[^\s_])__(?![\p{L}\p{N}_])`,
    String.raw`(?<![\p{L}\p{N}*\\])\*(?=[^\s*])([^*\n]*?[^\s*\\])\*(?![\p{L}\p{N}*])`,
    String.raw`(?<![\p{L}\p{N}_\\])_(?=[^\s_])([^_\n]*?[^\s_\\])_(?![\p{L}\p{N}_])`,
    "`([^`\n]+)`"
  ].join("|"),
  "u"
);

/** Text with Markdown emphasis as runs of plain text with their emphasis (the words unchanged). */
export function emphasisRuns(text: string, bold = false, italic = false): EmphasisRun[] {
  const runs: EmphasisRun[] = [];
  const push = (value: string, strong: boolean, slanted: boolean) => {
    if (!value) return;
    const last = runs[runs.length - 1];
    if (last && Boolean(last.bold) === strong && Boolean(last.italic) === slanted) {
      last.text += value;
      return;
    }
    runs.push({ text: value, ...(strong ? { bold: true as const } : {}), ...(slanted ? { italic: true as const } : {}) });
  };
  const plain = (value: string) => push(value.replace(/\*{2,}/gu, ""), bold, italic);
  let rest = text;
  while (rest) {
    const match = EMPHASIS_TOKEN.exec(rest);
    if (!match) {
      plain(rest);
      break;
    }
    plain(rest.slice(0, match.index));
    const [, escaped, both, strong, strongUnder, slanted, slantedUnder, code] = match;
    const inner = (value: string, b: boolean, i: boolean) => {
      for (const run of emphasisRuns(value, b, i)) push(run.text, Boolean(run.bold), Boolean(run.italic));
    };
    if (escaped !== undefined) push(escaped, bold, italic);
    else if (both !== undefined) inner(both, true, true);
    else if (strong !== undefined) inner(strong, true, italic);
    else if (strongUnder !== undefined) inner(strongUnder, true, italic);
    else if (slanted !== undefined) inner(slanted, bold, true);
    else if (slantedUnder !== undefined) inner(slantedUnder, bold, true);
    else push(code ?? "", bold, italic);
    rest = rest.slice(match.index + match[0].length);
  }
  return runs;
}

/** The text without its emphasis marks (a heading: bold by its style). */
export function withoutEmphasis(text: string): string {
  return emphasisRuns(text).map((run) => run.text).join("");
}

/** Text with emphasis (**bold**, *italic*) and generation aliases ([LMPII:D01:PERSON:0001|GEN]) as AST nodes. */
export function markupInlines(text: string, bold = false, notes?: Map<string, string>): LegalInlineNode[] {
  const nodes: LegalInlineNode[] = [];
  const pushText = (value: string, strong: boolean, slanted: boolean) => {
    if (!value) return;
    const last = nodes[nodes.length - 1];
    if (last?.type === "text" && Boolean(last.bold) === strong && Boolean(last.italic) === slanted) {
      last.text += value;
      return;
    }
    nodes.push({ type: "text", text: value, ...(strong ? { bold: true as const } : {}), ...(slanted ? { italic: true as const } : {}) });
  };
  // Proposed edits and comments first: their words are read on their own (aliases, emphasis).
  type CriticSource = { mark: string | undefined; body: string | undefined; old: string | undefined; replacement: string | undefined; anchored: string | undefined; note: string | undefined };
  const criticSources: CriticSource[] = [];
  const inner = (words: string, strong: boolean) =>
    markupInlines(words, strong).filter((node) => node.type === "text" || node.type === "pii_ref" || node.type === "xref");
  const criticMasked = text.includes("{")
    ? text.replace(CRITIC, (_whole, mark?: string, body?: string, old?: string, replacement?: string, anchored?: string, note?: string, alone?: string) => {
        // Built once the emphasis around it is known (below); kept as its source here.
        criticSources.push({ mark, body, old, replacement, anchored, note: note ?? alone });
        return `\u0002${criticSources.length - 1}\u0002`;
      })
    : text;
  // Aliases are protected from the emphasis reading (their "_" and "|" are not marks).
  const aliases: Array<{ id: string; grammar: string | undefined }> = [];
  let masked = criticMasked.replace(ALIAS, (_whole, id: string, grammar: string | undefined) => {
    aliases.push({ id, grammar });
    return `\u0000${aliases.length - 1}\u0000`;
  });
  // Footnote references ("[^1]") with a definition: a footnote node at that place.
  const footnotes: string[] = [];
  if (notes?.size) {
    masked = masked.replace(FOOTNOTE_REF, (whole, id: string) => {
      const note = notes.get(id);
      if (note === undefined) return whole;
      footnotes.push(note);
      return `\u0001${footnotes.length - 1}\u0001`;
    });
  }
  for (const run of emphasisRuns(masked, bold)) {
    const strong = Boolean(run.bold);
    const slanted = Boolean(run.italic);
    let at = 0;
    for (const match of run.text.matchAll(/([\u0000\u0001\u0002])(\d+)\1/gu)) {
      pushText(run.text.slice(at, match.index), strong, slanted);
      if (match[1] === "\u0002") {
        const source = criticSources[Number(match[2])]!;
        const revision = (kind: "insert" | "delete", words: string | undefined) => {
          const content = inner(words ?? "", strong);
          if (content.length) nodes.push({ type: "revision", kind, content });
        };
        if (source.mark) revision(source.mark === "++" ? "insert" : "delete", source.body);
        else if (source.old !== undefined) {
          revision("delete", source.old);
          revision("insert", source.replacement);
        } else {
          const note = inner(source.note ?? "", false);
          if (note.length) nodes.push({ type: "comment", content: inner(source.anchored ?? "", strong), note });
          else pushText(source.anchored ?? "", strong, slanted);
        }
        at = match.index! + match[0].length;
        continue;
      }
      if (match[1] === "\u0001") {
        const content = markupInlines(footnotes[Number(match[2])]!);
        if (content.length) nodes.push({ type: "footnote", content });
        at = match.index! + match[0].length;
        continue;
      }
      const alias = aliases[Number(match[2])]!;
      nodes.push({
        type: "pii_ref",
        alias: `[${alias.id}]`,
        ...(alias.grammar ? { case: alias.grammar as PersonCase } : {}),
        ...(strong ? { bold: true as const } : {}),
        ...(slanted ? { italic: true as const } : {})
      });
      at = match.index! + match[0].length;
    }
    pushText(run.text.slice(at), strong, slanted);
  }
  return nodes;
}

/**
 * A letter the model's answer cut short: the provider's own note ("[ODPOWIEDŹ UCIĘTA …]"), or a
 * letter or pleading with no signature whose text stops mid-sentence. Such a text never becomes
 * a file (before, it was laid out as a shorter letter with the note as its last paragraph).
 */
// Letters and words only: markup, numbering and punctuation do not decide where a text ends.
const endWords = (text: string): string =>
  text.normalize("NFC").toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function isTruncatedLetter(answer: string, documentType?: LegalDocumentType, sourceText?: string): boolean {
  if (/\[ODPOWIEDŹ UCIĘTA\b/u.test(answer)) return true;
  if (documentType !== "letter" && documentType !== "pleading") return false;
  if (/^\s*@PODPIS\b/mu.test(answer)) return false;
  const last = answer.trimEnd().split("\n").at(-1)?.trim() ?? "";
  if (!last || /^@/u.test(last) || /[.!?:;)\]»”"…]$/u.test(last)) return false;
  // A stored text rendered to a file ends where that text ends (X P 19/26: the attachment list
  // "5. Odpisy pisma i załączników — 4 komplety" is the end of the pleading, not a cut answer).
  if (sourceText) {
    const words = endWords(last);
    const tail = endWords(sourceText.trimEnd().split("\n").slice(-3).join(" "));
    if (words.length >= 8 && tail.endsWith(words)) return false;
  }
  return true;
}

export class LetterMarkupError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "LetterMarkupError";
  }
}

/** The letter in the markup as a document AST; LETTER_MARKUP_* errors for the repair round. */
// Markdown shows "&nbsp;" as a space, a Word file as six characters: one stood alone above the signature of a
// pleading (live objection 2026-12-27, seen by all four reviewers).
const HTML_ENTITIES: Record<string, string> = { nbsp: "\u00a0", ensp: " ", emsp: " ", thinsp: " ", amp: "&", lt: "<", gt: ">", quot: "\"", ndash: "–", mdash: "—", sect: "§", hellip: "…", bdquo: "„", rdquo: "”" };
export const withoutHtmlEntities = (text: string): string =>
  text
    .replace(/^[ \t]*(?:&(?:nbsp|ensp|emsp|thinsp|#160);[ \t]*)+$/gimu, "")
    .replace(/&(nbsp|ensp|emsp|thinsp|amp|lt|gt|quot|ndash|mdash|sect|hellip|bdquo|rdquo);/gu, (_whole, name: string) => HTML_ENTITIES[name]!)
    .replace(/&#160;/gu, "\u00a0")
    .replace(/<br\s*\/?>[ \t]*$/gimu, "");

export function letterMarkupAst(
  answer: string,
  options: { documentType: LegalDocumentType; styleProfile: LegalStyleProfile; sourceText?: { text: string } }
): LegalDocumentAst {
  const notes = new Map<string, string>();
  const lines = withoutHtmlEntities(answer)
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .filter((line) => {
      const note = FOOTNOTE_DEF.exec(line);
      if (!note) return true;
      notes.set(note[1]!, note[2]!.trim());
      return false;
    });
  const inl = (text: string, bold = false) => markupInlines(text, bold, notes);
  const first = lines.findIndex((line) => MARKER.test(line));
  if (first < 0) throw new LetterMarkupError("LETTER_MARKUP_MISSING");
  const blocks: LegalBlockNode[] = [];
  let title = false;
  let body = 0;
  // An ordered list keeps its first number ("23." after a heading or a blank line renders 23,
  // not 1: points run through a whole pleading, also one written in parts).
  // Sub-points ("a)", or "1)" under a point ending with a colon) are level 1 of the same list,
  // a dash under a sub-point ending with a colon level 2: the points' numbering runs on.
  let list: { ordered: boolean; start: number; items: LegalInlineNode[][]; levels: number[]; top: number; indent: number; subStyle?: "number" } | null = null;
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
      ? [...inl(label, true), ...(rows.length ? inl(`\n${rows.join("\n")}`) : [])]
      : [...inl(rows[0]!, true), ...(rows.length > 1 ? inl(`\n${rows.slice(1).join("\n")}`) : [])];
    blocks.push({ type: "paragraph", role, content });
  };

  for (let index = first; index < lines.length; index += 1) {
    const line = lines[index]!.replace(BULLETED_LETTER, "$1");
    const marker = MARKER.exec(line);
    if (marker) {
      flushList();
      const name = marker[1]!;
      const rest = marker[2]!.trim();
      attachments = name === "ZALACZNIKI" || ((name === "SEKCJA" || name === "PODSEKCJA") && ATTACHMENTS_HEADING.test(rest));
      switch (name) {
        case "MIEJSCE_DATA":
          if (rest) blocks.push({ type: "paragraph", role: "place_date", content: inl(rest) });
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
          // The case number needs no "Dotyczy:" before it (live pleading 2026-12-22).
          if (/^sygn\.\s*akt/iu.test(rest)) blocks.push({ type: "paragraph", role: "subject", content: markupInlines(rest, true) });
          else if (rest) blocks.push({ type: "paragraph", role: "subject", content: [{ type: "text", text: "Dotyczy: ", bold: true }, ...inl(rest)] });
          break;
        case "TYTUL":
          if (!rest) throw new LetterMarkupError("LETTER_MARKUP_TITLE_EMPTY");
          blocks.push({ type: "heading", level: 1, content: inl(rest) });
          title = true;
          break;
        case "PODSTAWA":
          if (rest) blocks.push({ type: "paragraph", role: "basis", content: inl(rest) });
          break;
        case "SEKCJA":
          if (rest) blocks.push({ type: "heading", level: 2, content: inl(rest) });
          break;
        case "PODSEKCJA":
          if (rest) blocks.push({ type: "heading", level: 3, content: inl(rest) });
          break;
        case "PODPIS": {
          const rows = blockLines(index + 1);
          const signer = [...(rest ? [rest] : []), ...rows.lines];
          // Lines to sign on written among the names (two people sign for a company): each where it stands.
          const drawn = signer.map((line) => (SIGNATURE_DOTS.test(line) ? SIGNATURE_LINE : line));
          blocks.push({ type: "signature", content: inl([...(drawn.includes(SIGNATURE_LINE) ? [] : [SIGNATURE_LINE]), ...(drawn.length ? drawn : ["[imię i nazwisko]"])].join("\n")) });
          index = rows.next - 1;
          break;
        }
        case "SPIS_TRESCI":
          blocks.push({ type: "toc" });
          break;
        case "ZALACZNIKI":
          blocks.push({ type: "heading", level: 2, content: [{ type: "text", text: /^\([^()]{1,40}\)$/u.test(rest) ? `Załączniki ${rest}:` : "Załączniki:" }] });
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
    // Markdown the model wrote in the body: a rule ("---", "***") is no text; a quotation ("> ")
    // is a quote block (indented, italic in the office's style); "## Heading" is a section.
    if (/^(?:-{3,}|\*{3,}|(?:\*\s+){2,}\*)$/u.test(text)) {
      flushList();
      continue;
    }
    const quote = /^>\s?(.*)$/u.exec(text);
    if (quote) {
      flushList();
      const quoted = quote[1]!.replace(/^>\s?/u, "").trim();
      if (quoted) {
        blocks.push({ type: "quote", content: inl(quoted) });
        body += 1;
      }
      continue;
    }
    const heading = /^(#{1,6})\s+(\S.*?)\s*#*$/u.exec(text);
    if (heading) {
      flushList();
      attachments = false;
      blocks.push({ type: "heading", level: heading[1]!.length <= 2 ? 2 : 3, content: inl(heading[2]!) });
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
        // The AST's limits (300 rows, 30 columns) never cut the text: a longer table continues in
        // the next table under the same header row, columns past the 30th join the last cell.
        const columns = Math.min(30, Math.max(...rows.map((row) => row.length)));
        const fitted = rows.map((row) => (row.length > columns ? [...row.slice(0, columns - 1), row.slice(columns - 1).join(" | ")] : row));
        const head = header && fitted.length > 1 ? fitted[0]! : null;
        const data = head ? fitted.slice(1) : fitted;
        const cells = (row: string[], bold: boolean) =>
          Array.from({ length: columns }, (_, column) => {
            const value = row[column] ?? "";
            return { blocks: value ? [{ type: "paragraph" as const, content: inl(value, bold) }] : [] };
          });
        const size = head ? 299 : 300;
        for (let from = 0; from < data.length || (from === 0 && head); from += size) {
          const part = data.slice(from, from + size);
          blocks.push({
            type: "table",
            ...(head && part.length ? { headerRows: 1 } : {}),
            rows: [...(head ? [cells(head, true)] : []), ...part.map((row) => cells(row, false))]
          });
          if (!data.length) break;
        }
        body += 1;
      }
      continue;
    }
    // "Załączniki:" as a plain line opens the attachments too.
    if (ATTACHMENTS_HEADING.test(text) && !LIST_ITEM.test(line)) {
      flushList();
      attachments = true;
      blocks.push({ type: "paragraph", content: inl(text) });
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
        list.items.push(inl((letter ? letter[2]! : listed![3]!).trim()));
        list.levels.push(dashSub ? 2 : 1);
        body += 1;
        continue;
      }
    }
    // An indented item under a list item is its sub-point (Markdown nesting): a number or a letter
    // under a numbered point is level 1, a dash level 2; under a bullet any indented item is level 1.
    const indent = (/^[ \t]*/u.exec(line)![0]).replace(/\t/gu, "    ").length;
    const nestedLevel = list?.ordered ? (listed && !listed[1] ? 2 : 1) : 1;
    // A dash indented right under a numbered point (level 0 → 2) is no sub-point the file can
    // nest (AST_LIST_INVALID, X P 19/26: the stored pleading went to the model): it is read as a
    // bullet list of its own, as the same lines without the indent.
    if (list && !attachments && indent >= list.indent + 2 && (listed || letter) && nestedLevel <= lastLevel + 1) {
      const level = nestedLevel;
      if (list.ordered && listed?.[1] && lastLevel === 0) list.subStyle = "number";
      list.items.push(inl((letter ? letter[2]! : listed![3]!).trim()));
      list.levels.push(level);
      body += 1;
      continue;
    }
    // One line opening with a dash, no list of dashes ("1. …; 2. … – albo wniosła zarzuty"): a sentence that goes on
    // after the list, its dash kept. It was a bullet (live pleading 2026-12-26).
    const beside = (step: 1 | -1) => {
      let at = index + step;
      while (at >= 0 && at < lines.length && !lines[at]!.trim()) at += step;
      return lines[at]?.trim() ?? "";
    };
    const loneDash: boolean = (list as { ordered: boolean } | null)?.ordered !== false && !attachments && DASH_LINE.test(text) &&
      !DASH_LINE.test(beside(1)) && !DASH_LINE.test(beside(-1)) && !beside(-1).endsWith(":");
    const item: RegExpExecArray | null = loneDash ? null : listed;
    if (item) {
      const ordered: boolean = Boolean(item[1]);
      const number: number = attachments ? (list ? list.start + list.items.length : 1) : ordered ? Number.parseInt(item[1]!, 10) : 0;
      // A number out of sequence ("1." after "7.") starts a new list from that number.
      if (list && (list.ordered !== ordered || (ordered && number !== list.start + list.top))) flushList();
      list ??= { ordered, start: ordered && number >= 1 && number <= 9_999 ? number : 1, items: [], levels: [], top: 0, indent };
      list.items.push(inl(item[3]!.trim()));
      list.levels.push(0);
      list.top += 1;
      body += 1;
      continue;
    }
    flushList();
    blocks.push({ type: "paragraph", content: inl(text) });
    body += 1;
  }
  flushList();
  if (!title) throw new LetterMarkupError("LETTER_MARKUP_TITLE_MISSING");
  if (!body) throw new LetterMarkupError("LETTER_MARKUP_BODY_MISSING");
  if (isTruncatedLetter(answer, options.documentType, options.sourceText?.text)) throw new LetterMarkupError("LETTER_MARKUP_TRUNCATED");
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
  "@NADAWCA: then the sender's lines below it (name first, then address, company NIP, e-mail; a PESEL only when a provision or an official form requires it — e.g. the claimant in the first court filing — never in an ordinary letter to an authority, a fund or the other party), one per line.",
  "@ADRESAT: then the addressee's lines below it. For a labelled party use @STRONA: <label> (e.g. \"@STRONA: Wnioskodawca (klient):\", \"@STRONA: Pozwany:\") with its lines below.",
  "@DOTYCZY: <what the letter concerns> — optional, one line.",
  "@TYTUL: <TITLE IN CAPITALS> — required, one line.",
  "@PODSTAWA: <legal basis under the title, in parentheses> — optional.",
  "@SEKCJA: <I. Section title> — for a letter with sections (numbered with Roman numerals).",
  "@PODSEKCJA: <1. Subsection title> — a subsection under the current section (long pleadings, contracts).",
  "@SPIS_TRESCI — optional, on its own line after the title: a table of contents of the sections (only for a long opinion, contract or pleading with many sections).",
  "Body: one paragraph per line; list items start with \"1.\" (numbered) or \"- \" (bullets); **label:** marks a bold label at the start of a paragraph or item (e.g. \"**Żądanie główne:** …\"); in the reasons of a letter with two or more arguments each argument starts with its number and a thesis of 2-8 words, bold together (\"**1. Brak wezwania.** …\"), and nothing is bold inside sentences; copy the bold of a finished draft as it stands; *text* is italic (a quoted phrase, a Latin term, the title of a publication).",
  "A quotation of a ruling or a provision on its own line starts with \"> \" (laid out indented); no other Markdown (no #, no ---).",
  "A footnote (a source, a side remark in an opinion; rarely in a pleading): \"[^1]\" right after the word it belongs to, and \"[^1]: its text\" on a line of its own at the end of the body; numbered from 1 in order.",
  "Proposed edits (only when the user asks for changes to a contract or draft, a redline, or comments): {++added words++}, {--deleted words--}, {~~old words~>new words~~}, and a margin comment {==the words it is about==}{>>comment<<}; each within one paragraph. Word shows them as tracked changes the reader accepts or rejects.",
  "A table: one row per line between bars, \"| Pozycja | Kwota |\", then \"|---|---|\" under a header row; no empty line inside the table.",
  "Sub-points: under a point that ends with a colon write \"a)\", \"b)\" … (or \"1)\", \"2)\"), and under such a sub-point ending with a colon \"- \"; the points' numbers run on after them.",
  "@PODPIS: then the signer's name below it (unknown: leave the line empty).",
  "@ZALACZNIKI: then the attachments as a numbered list below it, its own numbering from 1 (not the numbers of the points before it; only when there are attachments).",
  "Copy the letter's text from the conversation without changing its substance: no shortening, no new claims, no meta-sections (DANE DO UZUPEŁNIENIA, UWAGI, CO DALEJ, HYBRID-VALIDATION, disclaimers, verification markers).",
  "Missing user data go into neutral square-bracket fields such as [Kwota] or [Termin zapłaty]; never [UZUPEŁNIJ].",
  "A person, firm or address of the case is written ONLY as its generation alias from the map below, with the grammatical case of this occurrence after a bar: [LMPII:D01:PERSON:0001|GEN] after \"wobec\", [LMPII:D01:ADDRESS:0001|LOC] after \"przy\" (NOM, GEN, DAT, ACC, INS, LOC, VOC). The value is inflected locally; never write the name or the address yourself."
].join("\n");

// A stored draft's meta-sections (for the author, not the addressee): the file ends before them.
const META_KEYWORDS = String.raw`(?:CZĘŚĆ ROBOCZA|HYBRID[- ]?VALID\w*|DANE DO UZUPEŁNIENIA|UWAGI(?: DLA [\p{L} ]+)?|CO DALEJ|RECENZJA NIEZALEŻNA|WERYFIKACJA (?:POWOŁAŃ|ŹRÓDEŁ)|NOTA(?:TKA)? DLA[\p{L} ]*)`;
// The working part begins at a heading only (a Markdown heading, a bold line or the bare words on
// their own line): "Uwagi strony pozwanej są chybione." in the body is text of the letter.
const META_HEADING = new RegExp(
  String.raw`^\s*(?:#{1,4}\s*(?:[IVX]+\.\s*)?${META_KEYWORDS}\b.*|\*\*\s*(?:[IVX]+\.\s*)?${META_KEYWORDS}\b[^*]*\*\*\s*:?\s*|(?:[IVX]+\.\s*)?${META_KEYWORDS}\s*:?\s*)$`,
  "iu"
);
const PLACE_DATE = /^\S.{0,60}\bdnia\s+(?:\d{1,2}[.\s]|\[)/u;
const ADDRESSEE = /^(?:\*\*)?(?:Sąd|Prokuratura|Komenda|Komisariat|Urząd|Naczelnik|Dyrektor|Zakład Ubezpieczeń|Prezes|Wojewódzki|Samorządowe Kolegium|Krajowa|Rzecznik|Starosta|Wójt|Burmistrz|Prezydent Miasta|Minister|Komornik)\b/u;
const PARTY_LABEL = /^(?:\*\*)?([\p{Lu}][\p{L} ()-]{2,60}):(?:\*\*)?\s*(.*)$/u;
const CASE_LINE = /^(?:\*\*)?(?:sygn\.\s*akt|dotyczy|dot\.|znak sprawy|nr sprawy)\b/iu;
// "POZEW" and "UMOWA" alone have five letters: left out, the whole pleading went to the model to be retold for the file (2027-01-01).
const CAPITAL_TITLE = /^(?:\*\*)?(?:POZEW|UMOWA|[\p{Lu}\d][\p{Lu}\d ,.„”"()§–-]{5,})(?:\*\*)?$/u;
const SECTION_LINE = /^(?:\*\*)?([IVXL]+\.\s+\S.{0,100}?)(?:\*\*)?$/u;
// A section title the draft writes as a plain line ("IV. Odpowiedzialność … jest wyłączona", "UZASADNIENIE"): left
// a paragraph, only the short titles came out bold and one stood alone at a page's end (live pleading 2026-12-22).
// A demand ("I. oddalenie powództwa;") starts in lower case or ends with a mark.
export const PLAIN_SECTION = /^(?:[IVXL]+\.\s+[\p{Lu}„].{0,138}[^\s.;,:]|UZASADNIENIE)$/u;
const SUBTITLE = /^(?:z|ze|w|we|o|od|na|do|wraz|przeciwko)\s+\p{L}/u;
const DASH_LINE = /^[–—]\s+\S/u;
const SIGNATURE_WORD = /^[([]?\s*(?:własnoręczny\s+)?podpis\s*[)\]]?$/iu;
const COMPANY_FORM = /(?:sp\.\s*z\s*o\.\s*o\.|S\.\s*A\.|sp\.\s*[kjp]\.|S\.\s*K\.\s*A\.)$/iu;
const SIGNATURE_DOTS = /^[.…_\s]{6,}$/u;

/**
 * A stored draft (Markdown, as the pipeline writes it) as the letter markup, without the model:
 * place and date, the parties and the addressee before the title, the title, its legal basis,
 * sections, the body as written, the signature and the attachments. Null when the draft has no
 * recognisable title (the model's markup round handles it then). The text is never reworded.
 */
export function draftToLetterMarkup(draft: string): string | null {
  if (isLetterMarkup(draft)) return draft;
  const all = draft.replace(/\r\n?/gu, "\n").split("\n");
  const meta = all.findIndex((line) => META_HEADING.test(line));
  const lines = (meta >= 0 ? all.slice(0, meta) : all).map((line) => line.replace(/\s+$/u, ""));
  while (lines.length && (!lines[lines.length - 1]!.trim() || /^(?:-{3,}|\*{3,})$/u.test(lines[lines.length - 1]!.trim()))) lines.pop();
  const plain = (line: string) => line.replace(/^#{1,6}\s+/u, "").replace(/^\*\*(.*)\*\*$/u, "$1").trim();
  // The title: the first level-1 heading, else the first line in capitals before any section.
  let title = lines.findIndex((line) => /^#\s+\S/u.test(line));
  if (title < 0) {
    title = lines.findIndex((line) => {
      const text = plain(line);
      return CAPITAL_TITLE.test(line.trim()) && !SECTION_LINE.test(text) && /\p{Lu}{3,}/u.test(text) && !ADDRESSEE.test(text) && !CASE_LINE.test(text);
    });
  }
  if (title < 0) return null;
  const out: string[] = [];
  // Header blocks (separated by blank lines) before the title.
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const line of lines.slice(0, title)) {
    if (!line.trim() || /^(?:-{3,}|\*{3,})$/u.test(line.trim())) {
      if (current.length) blocks.push(current);
      current = [];
    } else current.push(plain(line));
  }
  if (current.length) blocks.push(current);
  let sender = false;
  for (const block of blocks) {
    const first = block[0]!;
    if (PLACE_DATE.test(first) && block.length === 1) out.push(`@MIEJSCE_DATA: ${first}`);
    // The value in dispute stays one line.
    else if (block.length === 1 && /^warto[śs][ćc]\s+przedmiotu/iu.test(first)) out.push("@STRONA:", first);
    else if (CASE_LINE.test(first) && block.length === 1) out.push(`@DOTYCZY: ${first.replace(/^dotyczy:?\s*/iu, "")}`);
    else if (ADDRESSEE.test(first)) out.push("@ADRESAT:", ...block);
    else if (PARTY_LABEL.test(first) && !/\d{2}-\d{3}/u.test(first)) {
      const [, label, rest] = PARTY_LABEL.exec(first)!;
      out.push(`@STRONA: ${label}:`, ...(rest ? [rest] : []), ...block.slice(1));
    } else if (!sender && !out.some((line) => line.startsWith("@ADRESAT") || line.startsWith("@STRONA"))) {
      out.push("@NADAWCA:", ...block);
      sender = true;
    } else if (sender && !out.some((line) => line.startsWith("@ADRESAT") || line.startsWith("@STRONA")) && block.length > 1 && /\b\d{2}-\d{3}\b/u.test(block.join(" "))) {
      // A letter between two firms: the second block with a postal address is the addressee.
      out.push("@ADRESAT:", ...block);
    } else if (out.some((line) => line.startsWith("@STRONA") || line.startsWith("@ADRESAT"))) {
      // A note under the parties ("Pozwani 2–4 reprezentowani przez r.pr. …", X P 19/26): the last
      // party's lines, in the same place of the letter. Also "za pośrednictwem …" under the court or the authority.
      while (out.length && !out[out.length - 1]!.trim()) out.pop();
      out.push(...block);
    } else {
      // A block the header rules do not know: kept as body before the title would reorder the
      // letter, so the draft goes to the model's round instead.
      return null;
    }
    out.push("");
  }
  out.push(`@TYTUL: ${plain(lines[title]!).toLocaleUpperCase("pl-PL")}`);
  let index = title + 1;
  while (index < lines.length && !lines[index]!.trim()) index += 1;
  // The subtitle: "(…)" or a line that goes on from the title ("z wnioskiem o wydanie nakazu zapłaty …"), also as a
  // heading; it stood at the left edge under the centred title (live pleadings 2026-12-26).
  for (let row = 0; row < 3 && index < lines.length; row += 1) {
    const text = plain(lines[index]!);
    if (!/^\(.*\)$/u.test(text) && !(SUBTITLE.test(text) && text.length <= 120 && !/[.:;,]$/u.test(text))) break;
    out.push(`@PODSTAWA: ${lines[index]!.trim().replace(/^#{1,6}\s+/u, "")}`);
    index += 1;
  }
  // The signature: the short lines after the last paragraph, before the attachments.
  const attachments = lines.findIndex((line, at) => at > title && /^(?:#{1,4}\s*)?(?:\*\*)?(?:[IVXL]+\.\s*)?za[łl][aą]cznik(?:i|ów)\s*:?(?:\*\*)?\s*:?$/iu.test(line.trim()));
  const bodyEnd = attachments >= 0 ? attachments : lines.length;
  // Short lines, at most six, a company's form ("sp. z o.o.") no end of a sentence. "(podpis)" or the line to sign on in
  // a paragraph of its own belongs to the name beside it: apart, the name stayed in the body and the file had a second,
  // empty signature (live pleadings 2026-12-26).
  const signs = (text: string) => SIGNATURE_DOTS.test(text) || SIGNATURE_WORD.test(text);
  const signer = (text: string) =>
    signs(text) ||
    (text.length <= 80 && (!/[.:;]$/u.test(text) || COMPANY_FORM.test(text)) && !/^(?:\d+[.)]|[-–*•])\s/u.test(text) && !/^#/u.test(text) && !text.startsWith("|"));
  const block = (end: number) => {
    let last = end;
    while (last > index && !lines[last - 1]!.trim()) last -= 1;
    let first = last;
    while (first > index && lines[first - 1]!.trim()) first -= 1;
    const rows = lines.slice(first, last).map((line) => line.trim());
    return first > index && rows.length > 0 && rows.length <= 6 && rows.every(signer) ? { first, rows } : null;
  };
  let signatureStart = bodyEnd;
  const closing = block(bodyEnd);
  if (closing) {
    signatureStart = closing.first;
    const above = block(closing.first);
    // A single line above "(podpis)" is the signer only when it reads as a name, not as a sentence of the letter.
    if (above && (closing.rows.every(signs) ? above.rows.length > 1 || /^\p{Lu}[\p{L}-]+(?:\s+\p{Lu}[\p{L}-]+){1,3}$/u.test(above.rows[0]!) : above.rows.every(signs))) signatureStart = above.first;
  }
  for (let at = index; at < signatureStart; at += 1) {
    const line = lines[at]!;
    const text = line.trim();
    const alone = !lines[at - 1]?.trim() && !lines[at + 1]?.trim();
    if (/^##\s+\S/u.test(text)) out.push(`@SEKCJA: ${plain(text)}`);
    else if (/^#{3,6}\s+\S/u.test(text)) out.push(`@PODSEKCJA: ${plain(text)}`);
    else if (/^#\s+\S/u.test(text)) out.push(`@SEKCJA: ${plain(text)}`);
    else if (SECTION_LINE.test(text) && /^\*\*.*\*\*$/u.test(text)) out.push(`@SEKCJA: ${plain(text)}`);
    else if (alone && PLAIN_SECTION.test(text)) out.push(`@SEKCJA: ${text}`);
    else if (/^(?:-{3,}|\*{3,}|_{3,})$/u.test(text)) out.push("");
    // "* item" is a bullet in Markdown and in the markup alike; a body line as written.
    else out.push(line.replace(/^(\s*)\*\s+(?=\S)/u, "$1- "));
  }
  out.push("@PODPIS:", ...lines.slice(signatureStart, bodyEnd).map((line) => line.trim()).filter((line) => line && !SIGNATURE_DOTS.test(line)));
  if (attachments >= 0) {
    out.push("@ZALACZNIKI:", ...lines.slice(attachments + 1).filter((line) => line.trim()));
  }
  const markup = out.join("\n");
  // Every word of the letter is kept: the markup without its markers has the words of the draft
  // before its working part, in order (formatting marks aside); else the model's round.
  // The line to sign on is drawn by the renderer: not a word of the letter.
  const words = (text: string) => text.split("\n").filter((line) => !SIGNATURE_DOTS.test(line.trim())).join("\n").replace(/^@[A-Z_]+:?/gmu, " ").replace(/[*#|>`_]+/gu, " ").replace(/^\s*[-•]\s+/gmu, " ").split(/\s+/u).filter(Boolean);
  // The attachments heading becomes its marker (the renderer writes the heading).
  const body = lines.filter((line) => !/^\s*(?:#{1,4}\s*)?(?:\*\*)?Załącznik(?:i)?(?:\*\*)?\s*:?\s*(?:\*\*)?\s*$/iu.test(line)).join("\n");
  if (words(markup).join(" ") !== words(body).join(" ")) return null;
  return markup;
}
