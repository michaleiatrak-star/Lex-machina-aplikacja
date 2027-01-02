import { passageLinks, stripVerificationMarkers } from "./verification-markers.js";
import { acceptCriticMarkup } from "./letter-markup.js";
import { datesIn } from "./polish-dates.js";

/**
 * FILE CHECK (LEGAL GAUNTLET v3 G99, acceptance test T33): the file built from a stored
 * draft carries the draft's amounts, dates, sums and attachments. The model writes the
 * file's structure again from the draft; a word-share check (pleadingFidelity) lets a
 * changed amount or a dropped attachment through. Same rules as the skills' tool
 * shared/tools/zgodnosc_pliku.py (P1-P8).
 */
export type FileCheckCode = "P1" | "P2" | "P3" | "P4" | "P5" | "P6" | "P7" | "P8";
export type FileCheckFinding = { code: FileCheckCode; value: string };
export type FileLine = { text: string; listItem: boolean; number?: number };

const NUMBER = String.raw`\d{1,3}(?:[   .]\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?`;
const CURRENCY = String.raw`(?:zł|złotych|złote|złoty|PLN|EUR|euro|€|USD)`;
const AMOUNT = new RegExp(String.raw`(?<![\d,.])(${NUMBER})(?:,-)?\s?${CURRENCY}(?![\p{L}\d])`, "giu");
// A term of a sum: one number or a product ("8 × 1 300,00 zł").
const FACTOR = String.raw`(?:${NUMBER})(?:\s?${CURRENCY})?`;
const PRODUCT = String.raw`${FACTOR}(?:\s?[×·*x]\s?${FACTOR})*`;
const SUM = new RegExp(String.raw`(?<![\d,.])(${PRODUCT})((?:\s?[+\-−–]\s?${PRODUCT})+)\s?=\s?(${NUMBER})`, "giu");
const TERM = new RegExp(String.raw`([+\-−–])\s?(${PRODUCT})`, "giu");
const NUMBERS = new RegExp(NUMBER, "gu");
// The sum starts inside a larger operation ("8 godz. × 30 zł + 10 zł", "100 zł : 2 + 50 zł"): not read, so not judged.
const INSIDE_OPERATION = /(?:[×·]|(?<![*\p{L}])[*x]|(?:\d|%|zł|\))\s?[:÷/])\s*$/iu;
// Also as a markdown heading: "## ZAŁĄCZNIKI" was no list, and a correct file with its 15 attachments was refused
// ("w projekcie 0"), the last step then ran again for nine minutes (live pleading 2026-12-25).
const ATTACHMENTS_HEADING = /^\s*(?:#{1,6}\s+)?(?:\*\*)*\s*za[łl]ącznik(?:i|ów)?\s*(?:\*\*)*\s*:?\s*(?:\*\*)*\s*$/iu;
const ITEM = /^\s*(?:(\d+)\s*[.)]|[-–•*])\s+(.+?)\s*$/u;
const REFERENCE = /\bzał(?:ącznik(?:i|u|iem|a)?|\.)\s*(?:nr\.?\s*)?(\d+)/giu;
const WORKING_PART = /^\s*(?:#+\s*)?CZĘŚĆ ROBOCZA\b/mu;

/** Amount in grosze; "1 000 zł" and "1000,00 zł" are the same. */
function grosze(value: string): bigint {
  const [whole, fraction = ""] = value.replace(/[   .]/gu, "").split(",");
  return BigInt(whole!) * 100n + BigInt((fraction + "00").slice(0, 2));
}

/** 1240000n -> "12 400,00". */
export function formatGrosze(value: bigint): string {
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/gu, " ");
  return `${sign}${whole},${(abs % 100n).toString().padStart(2, "0")}`;
}

/** "8 × 1 300,00 zł" in grosze; a product is rounded to a grosz. */
function termGrosze(term: string): bigint {
  const factors = [...term.matchAll(NUMBERS)].map((match) => grosze(match[0]));
  const scale = 100n ** BigInt(factors.length - 1);
  return (factors.reduce((product, factor) => product * factor, 1n) * 2n + scale) / (2n * scale);
}

function count<T>(values: T[]): Map<T, number> {
  const out = new Map<T, number>();
  for (const value of values) out.set(value, (out.get(value) ?? 0) + 1);
  return out;
}

function amounts(text: string): Map<bigint, number> {
  return count([...text.matchAll(AMOUNT)].map((match) => grosze(match[1]!)));
}

function dates(text: string): Map<string, number> {
  return count(datesIn(text));
}

/** Sums written "A + B × C − D = E" that do not add up: [written, computed, given]. */
export function wrongSums(text: string): Array<[string, bigint, bigint]> {
  const out: Array<[string, bigint, bigint]> = [];
  for (const m of text.matchAll(SUM)) {
    if (INSIDE_OPERATION.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
    let total = termGrosze(m[1]!);
    for (const term of m[2]!.matchAll(TERM)) total += term[1] === "+" ? termGrosze(term[2]!) : -termGrosze(term[2]!);
    const given = grosze(m[3]!);
    if (total !== given) out.push([m[0].trim(), total, given]);
  }
  return out;
}

type AttachmentList = { items: Array<{ number: number | null; text: string }>; rest: string };

/** The list under the first heading that has one: a table's column headed "Załącznik" has none (live pleading 2026-12-26). */
function attachmentList(lines: FileLine[]): AttachmentList {
  for (let index = 0; index < lines.length; index++) {
    if (!ATTACHMENTS_HEADING.test(lines[index]!.text)) continue;
    const list = attachmentsUnder(lines, index);
    if (list.items.length) return list;
  }
  return { items: [], rest: lines.map((line) => line.text).join("\n") };
}

function attachmentsUnder(lines: FileLine[], index: number): AttachmentList {
  const items: AttachmentList["items"] = [];
  let end = index + 1;
  for (; end < lines.length; end++) {
    const line = lines[end]!;
    if (!line.text.trim()) {
      if (items.length) break;
      continue;
    }
    const match = ITEM.exec(line.text);
    if (match) items.push({ number: match[1] ? Number(match[1]) : null, text: match[2]! });
    else if (line.listItem) items.push({ number: line.number ?? null, text: line.text.trim() });
    else break;
  }
  return { items, rest: [...lines.slice(0, index), ...lines.slice(end)].map((line) => line.text).join("\n") };
}

// "⬛" marks a field to fill in; the file may render it without the square.
const describe = (text: string) => text.replace(/[*_`⬛]/gu, "").replace(/\s+/gu, " ").trim().replace(/[;.,]+$/u, "").toLowerCase();

/** The draft's text for the addressee: markers removed, the working part (metrics) cut off. */
export function draftLines(text: string): FileLine[] {
  const working = WORKING_PART.exec(text);
  // Proposed edits read as accepted (the file's text without deleted words and comments).
  return acceptCriticMarkup(stripVerificationMarkers(working ? text.slice(0, working.index) : text))
    .replace(passageLinks(), "")
    .split("\n")
    .map((line) => ({ text: line, listItem: false }));
}

type InlineLike = { type?: string; text?: string; alias?: string; label?: string; kind?: string; content?: InlineLike[] };
type BlockLike = { type?: string; ordered?: boolean; start?: number; content?: InlineLike[]; items?: InlineLike[][]; rows?: unknown[][] };

/** Lines of a generated document AST: one per block, one per list item and table cell. */
export function astLines(ast: unknown): FileLine[] {
  // The document as it reads: inserted words in, deleted words out, a comment's words without
  // its note, a footnote as its number elsewhere (not part of the line).
  const inline = (nodes: InlineLike[] | undefined): string =>
    (nodes ?? [])
      .map((node) =>
        node.type === "text"
          ? node.text ?? ""
          : node.type === "pii_ref"
            ? node.alias ?? ""
            : node.type === "revision"
              ? node.kind === "delete" ? "" : inline(node.content)
              : node.type === "comment"
                ? inline(node.content)
                : node.type === "footnote"
                  ? ""
                  : node.label ?? ""
      )
      .join("");
  const root = (ast ?? {}) as { title?: InlineLike[]; blocks?: BlockLike[] };
  const lines: FileLine[] = [];
  if (root.title) lines.push({ text: inline(root.title), listItem: false });
  const visit = (blocks: BlockLike[] | undefined): void => {
    for (const block of blocks ?? []) {
      if (block.type === "list") {
        (block.items ?? []).forEach((item, index) =>
          lines.push({ text: inline(item), listItem: true, ...(block.ordered ? { number: (block.start ?? 1) + index } : {}) })
        );
        lines.push({ text: "", listItem: false });
      } else if (block.type === "table") {
        for (const row of block.rows ?? []) for (const cell of row) visit((cell as { blocks?: BlockLike[] })?.blocks);
      } else if (block.content) {
        lines.push({ text: inline(block.content), listItem: false });
      }
    }
  };
  visit(root.blocks);
  return lines;
}

const withoutBold = (text: string) => text.replace(/\*\*/gu, "");

/** Sums of the letter that do not add up, as sentences for the user. */
export function sumNotices(text: string): string[] {
  const seen = new Map(wrongSums(withoutBold(text)).map(([written, computed]) => [written.replace(/\s+/gu, " "), formatGrosze(computed)]));
  return [...seen].map(([written, computed]) => `Rachunek w piśmie się nie zgadza: „${written}”, a z podanych liczb wychodzi ${computed}. Sprawdź i popraw przed użyciem pisma.`);
}

/** Findings of the file against the draft; empty = FILE CHECK PASS. */
export function compareFileWithDraft(draft: FileLine[], input: FileLine[]): FileCheckFinding[] {
  const out: FileCheckFinding[] = [];
  // Verification markers ("✅ [VER: url, 2026-12-17, STAN NA 2026-11-09]") are removed from the
  // draft's side (draftLines); the file's lines may still carry them before the export strips
  // them, and their dates counted as dates the draft does not have (live run 2026-12-17: P3).
  const file = input.map((line) => ({ ...line, text: stripVerificationMarkers(line.text) }));
  const draftText = draft.map((line) => line.text).join("\n");
  const fileText = file.map((line) => line.text).join("\n");

  const draftAmounts = amounts(draftText), fileAmounts = amounts(fileText);
  for (const [amount, times] of draftAmounts) {
    if ((fileAmounts.get(amount) ?? 0) < times) out.push({ code: "P1", value: formatGrosze(amount) });
  }
  for (const [amount, times] of fileAmounts) {
    if ((draftAmounts.get(amount) ?? 0) < times) out.push({ code: "P2", value: formatGrosze(amount) });
  }
  const draftDates = dates(draftText), fileDates = dates(fileText);
  for (const date of new Set([...draftDates.keys(), ...fileDates.keys()])) {
    if ((draftDates.get(date) ?? 0) !== (fileDates.get(date) ?? 0)) out.push({ code: "P3", value: date });
  }
  // A sum wrong already in the stored draft is the draft's error, said with the file (sumNotices): refusing the file
  // could not mend it, and a finished pleading stayed without any file (live pleading 2027-01-02).
  const sums = (text: string) => wrongSums(text).map(([, computed, given]) => `${formatGrosze(given)}/${formatGrosze(computed)}`);
  const draftSums = new Set(sums(withoutBold(draftText)));
  for (const value of sums(fileText)) if (!draftSums.has(value)) out.push({ code: "P4", value });

  const draftList = attachmentList(draft).items;
  const fileList = attachmentList(file);
  if (draftList.length !== fileList.items.length) {
    out.push({ code: "P5", value: `${draftList.length}/${fileList.items.length}` });
  }
  const numbers = fileList.items.flatMap((item) => (item.number === null ? [] : [item.number]));
  if (numbers.some((value, index) => value !== index + 1)) out.push({ code: "P6", value: numbers.join(",") });
  const referenced = new Set([...fileList.rest.matchAll(REFERENCE)].map((match) => Number(match[1])));
  // The list's own numbers when every item has one, else 1..n.
  const listed = new Set(
    numbers.length === fileList.items.length ? numbers : fileList.items.map((_item, index) => index + 1)
  );
  for (const number of [...referenced].sort((a, b) => a - b)) {
    if (!listed.has(number)) out.push({ code: "P7", value: String(number) });
  }
  const fileDescriptions = new Set(fileList.items.map((item) => describe(item.text)));
  for (const item of draftList) {
    if (!fileDescriptions.has(describe(item.text))) out.push({ code: "P8", value: item.text.slice(0, 80) });
  }
  return out;
}

/** "P1=2 000,00;P5=2/1": the reason the web turns into words. */
export function fileCheckReason(findings: FileCheckFinding[]): string {
  return findings
    .slice(0, 12)
    .map((finding) => `${finding.code}=${finding.value.replace(/[;=]/gu, " ")}`)
    .join(";");
}
