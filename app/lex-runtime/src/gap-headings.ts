import { articleHeadingPattern, articleIdsFromHeading } from "./source-anchor.js";

// The text layer of an official PDF misreads article headings: "Art. ISO." is art. 150 and "Arł.145." art. 145 of
// the Constitution (DU/1997/483 lost 12 articles that way, their text stood in the article before). A damaged heading
// is read as one only where the numbering has a gap, and only as the very number missing there.

const LOOKALIKE: Record<string, string> = { l: "1", I: "1", i: "1", "|": "1", "!": "1", t: "1", J: "1", j: "1", O: "0", o: "0", S: "5", s: "5", B: "8", "?": "7", Z: "2", z: "2", ")": "0", Q: "9" };
// The full stop can be lost too: then only the article's own first unit confirms the heading ("Art. 10 (1) Po", "Art. 4 § 1.Kto").
const NUMBER = /^\s*[.,]?\s*(?<number>[\dlIi|!tJjOoSsB?ZzQ]{1,4}|[1-9]\d?\))\s*(?:[.,]|[-–]?\s*$|(?=\(1\)|§\s*1\s*\.|[-–]\s+\p{Lu}))(?<rest>.*)$/u;
/** An article id as split by its heading ("1t") with the signs read for digits put right ("11"). */
export const undamagedId = (id: string): string => (/^\d+[ltio]$/u.test(id) ? id.slice(0, -1) + LOOKALIKE[id.at(-1)!] : id);

function near(word: string): "Art." | "Artykuł" | null {
  const plain = word.replace(/[^\p{L}]/gu, "").toLocaleLowerCase("pl");
  if (plain.startsWith("article")) return null;
  const differs = (target: string) => {
    if (Math.abs(plain.length - target.length) > 1) return 9;
    let row = Array.from({ length: target.length + 1 }, (_, index) => index);
    for (let i = 1; i <= plain.length; i += 1) {
      const next = [i];
      for (let j = 1; j <= target.length; j += 1) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (plain[i - 1] === target[j - 1] ? 0 : 1));
      row = next;
    }
    return row[target.length]!;
  };
  if (differs("art") <= 1) return "Art.";
  return differs("artykuł") <= 2 ? "Artykuł" : null;
}

/** The line as the heading of one of the missing numbers; the word and the number are split where both fit. */
function damagedHeading(line: string, from: number, to: number): { number: number; text: string } | null {
  const start = /^[^\p{L}\d]{0,3}(?=A)/u.exec(line)?.[0].length;
  if (start === undefined) return null;
  for (let cut = start + 2; cut <= Math.min(line.length, start + 11); cut += 1) {
    const word = near(line.slice(start, cut));
    const after = line.slice(cut);
    // "Artykuł l l": the digits set apart, alone on the line.
    const match = word ? NUMBER.exec(word === "Artykuł" && /^\s*\S(?:\s\S)+\s*$/u.test(after) ? after.replace(/\s/gu, "") : after)?.groups : undefined;
    if (!word || !match || (word === "Artykuł" && match.rest!.trim() && !/^\s*[-–]\s+\p{Lu}/u.test(match.rest!))) continue;
    const number = Number([...match.number!].map((sign) => LOOKALIKE[sign] ?? sign).join(""));
    if (number >= from && number <= to) return { number, text: `${word} ${number}${word === "Art." ? "." : ""}${match.rest!.replace(/^(?=\S)/u, " ")}` };
  }
  return null;
}

/** Pages with the damaged headings of missing articles put right; everything else unchanged. */
export function repairGapHeadings(pages: readonly string[]): string[] {
  const lines = pages.flatMap((page, at) => page.split("\n").map((text) => ({ at, text })));
  const headings = lines.flatMap(({ text }, index) => {
    const match = articleHeadingPattern().exec(`${text}\n`);
    const ids = match ? articleIdsFromHeading(match) : [];
    return ids.length ? [{ index, first: Number.parseInt(ids[0]!, 10), last: Number.parseInt(ids.at(-1)!, 10) }] : [];
  });
  let changed = false;
  for (let at = 0; at < headings.length; at += 1) {
    const here = headings[at]!;
    const next = headings[at + 1];
    // After the last heading only the article right after it: a number further on has nothing to confirm it.
    if (next ? next.first <= here.last + 1 : at === 0) continue;
    let from = here.last + 1;
    const to = next ? next.first - 1 : here.last + 1;
    for (let index = here.index + 1; index < (next?.index ?? lines.length) && from <= to; index += 1) {
      const heading = damagedHeading(lines[index]!.text, from, to);
      if (!heading) continue;
      lines[index]!.text = heading.text;
      from = heading.number + 1;
      changed = true;
    }
  }
  if (!changed) return [...pages];
  const out: string[][] = pages.map(() => []);
  for (const { at, text } of lines) out[at]!.push(text);
  return out.map((page) => page.join("\n"));
}
