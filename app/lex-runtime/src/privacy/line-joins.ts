import type { PiiSpan } from "./pseudonymizer.js";

// Data split by a line break (a column in a scan, a narrow table cell, a PDF line end):
// "440514⏎01359", "57 8717 1123 3010⏎1000 8973 0001", "jan.kowal⏎ski@example.com",
// "23-300 Janów⏎Lubelski", "Kowal-⏎ski". The detectors read a view of the text with single
// line breaks joined, and a span found there covers the whole fragment in the original,
// the break included. A blank line (paragraph) is never joined.

export type JoinedView = {
  text: string;
  /** Original offset of every character of the view, plus the original length at the end. */
  offsets: number[];
};

/**
 * "spaced": a single break becomes one space; a word hyphenated at a line end is one word
 * ("Kowal-⏎ski" -> "Kowalski"), a hyphen before a capital or a digit stays ("Brzezińska-⏎Król",
 * "526-025-⏎02-74"). "glued": a break between two non-space characters is dropped
 * ("jan.kowal⏎ski@example.com"); for e-mail addresses only.
 */
export function joinLines(text: string, mode: "spaced" | "glued"): JoinedView | null {
  if (!text.includes("\n")) return null;
  let out = "";
  const offsets: number[] = [];
  let changed = false;
  let index = 0;
  const push = (from: number, to: number) => {
    for (let at = from; at < to; at += 1) {
      out += text[at];
      offsets.push(at);
    }
  };
  // A single line break with the spaces around it; not a blank line.
  const BREAK = /[ \t ]*\r?\n[ \t ]*/gu;
  for (const match of text.matchAll(BREAK)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (start < index) continue;
    const before = text[start - 1] ?? "";
    const after = text[end] ?? "";
    if (!before || !after || before === "\n" || after === "\n" || after === "\r") continue;
    push(index, start);
    if (mode === "glued") {
      if (match[0] !== "\n" && match[0] !== "\r\n") {
        // Spaces at the break: two separate words, not one split value.
        push(start, end);
      }
      changed ||= match[0] === "\n" || match[0] === "\r\n";
      index = end;
      continue;
    }
    if (before === "-" && /\p{L}/u.test(text[start - 2] ?? "") && /\p{Ll}/u.test(after)) {
      // "Kowal-⏎ski": the hyphen and the break go.
      out = out.slice(0, -1);
      offsets.pop();
    } else if (before !== "-") {
      out += " ";
      offsets.push(start);
    }
    changed = true;
    index = end;
  }
  if (!changed) return null;
  push(index, text.length);
  offsets.push(text.length);
  return { text: out, offsets };
}

/** The original range of a view range; null when it does not cross a line break joined in the view. */
export function originalRange(view: JoinedView, original: string, start: number, end: number): { start: number; end: number } | null {
  if (end <= start) return null;
  const from = view.offsets[start]!;
  const to = view.offsets[end - 1]! + 1;
  if (!original.slice(from, to).includes("\n")) return null;
  return { start: from, end: to };
}

/** Spans found by a detector in the joined views, moved onto the original text; only those across a break. */
export function spansAcrossLines<T extends PiiSpan>(
  text: string,
  detect: (view: string) => T[],
  mode: "spaced" | "glued" = "spaced",
  kinds?: ReadonlySet<PiiSpan["kind"]>
): T[] {
  const view = joinLines(text, mode);
  if (!view) return [];
  const found: T[] = [];
  for (const span of detect(view.text)) {
    if (kinds && !kinds.has(span.kind)) continue;
    const range = originalRange(view, text, span.start, span.end);
    if (!range) continue;
    found.push({ ...span, ...range, value: text.slice(range.start, range.end) });
  }
  return found;
}
