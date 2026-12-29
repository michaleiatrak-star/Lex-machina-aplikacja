// A long article cut to the evidence limit keeps the unit the claim names. Before, only its beginning went to the
// model, with no word that the rest was missing: "art. 21 ust. 1 pkt 148 ustawy o PIT" came back VERIFIED with a
// text that ended far before pkt 148 (about 5% of the articles in the local ELI copy are longer than the limit).

export const EVIDENCE_OMITTED = "[… pominięto część artykułu …]";
export const EVIDENCE_CUT = "[… artykuł jest dłuższy: inną jednostkę odczytasz, podając ją w claim (ust., pkt) …]";

import { raised } from "./superscripts.js";

const LABEL = "(\\d+[a-z]{0,2}(?:\\^\\d+)?[a-z]{0,2})(?![a-z\\d])";
const printed = (label: string) =>
  label.replace(/\^(\d+)([a-z]*)$/u, (_, sup: string, letter: string) => `\\s*(?:\\^${sup}${letter}|\\[${sup}${letter}\\]|${raised(sup)}${letter})\\s*`);

function unitAt(text: string, from: number, to: number, kind: "§" | "ust" | "pkt", label: string): { start: number; end: number } | null {
  const own = printed(label);
  const opening =
    kind === "§"
      ? new RegExp(`(?:^|\\n|\\.\\s)\\s*§\\s*${own}\\s*\\.`, "u")
      : kind === "ust"
        ? new RegExp(`(?:^|\\n|\\bArt\\.\\s*\\d+[\\d\\[\\]^a-z ]{0,12}?\\.\\s*)${own}\\s*\\.\\s`, "u")
        : new RegExp(`(?:^|\\n|:\\s)${own}\\)\\s`, "u");
  const next = kind === "§" ? /\n\s*§\s*\d/u : kind === "ust" ? /\n\d+[a-z]{0,2}\s*(?:\^\d+|\[\d+\]|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?[a-z]{0,2}\s*\.\s/u : /\n\d+[a-z]{0,2}[⁰¹²³⁴⁵⁶⁷⁸⁹]*[a-z]{0,2}[).]\s/u;
  const part = text.slice(from, to);
  const found = opening.exec(part);
  if (!found) return null;
  const body = found.index + found[0].length;
  const after = next.exec(part.slice(body));
  return { start: from + found.index, end: after ? from + body + after.index : to };
}

/** The article whole when it fits; otherwise its beginning and the unit named in the claim, with the omission said. */
export function provisionExcerpt(article: string, claim: string, caretClaim: string, max: number): string {
  if (article.length <= max) return article;
  const named = caretClaim.replace(/\s+/gu, " ");
  const read = (pattern: string) => new RegExp(pattern + LABEL, "u").exec(named)?.[1];
  const para = read("§\\s*");
  const ust = para ? undefined : read("\\bust\\.?\\s*");
  const pkt = read("\\bpkt\\s*");
  const room = max - EVIDENCE_CUT.length - 2 * EVIDENCE_OMITTED.length - 6;
  const first = `${article.slice(0, room)}\n${EVIDENCE_CUT}`;
  const outer = para ? unitAt(article, 0, article.length, "§", para) : ust ? unitAt(article, 0, article.length, "ust", ust) : null;
  if ((para || ust) && !outer) return first;
  const inner = pkt ? unitAt(article, outer?.start ?? 0, outer?.end ?? article.length, "pkt", pkt) : null;
  const unit = inner ?? outer;
  if (!unit || unit.end <= room) return first;
  const wanted = article.slice(unit.start, unit.end).trim();
  // The point is read with the opening words of the unit it belongs to ("Wolne od podatku dochodowego są:").
  const opening = inner && outer ? article.slice(outer.start, Math.min(outer.start + 400, inner.start)).trim() : "";
  const kept = wanted.slice(0, room - opening.length - Math.min(unit.start, Math.floor(room * 0.15)));
  const head = article.slice(0, Math.min(room - opening.length - kept.length, unit.start));
  const lead = outer && outer.start >= head.length ? opening : "";
  return [head, EVIDENCE_OMITTED, ...(lead ? [lead, EVIDENCE_OMITTED] : []), kept, EVIDENCE_CUT].join("\n");
}
