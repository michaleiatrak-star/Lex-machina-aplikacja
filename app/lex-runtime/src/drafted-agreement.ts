// The wording of an agreement or an annex the answer proposes (analizator-umow-v1, generation): the parties'
// own terms. A period in it is no claim about the law, its "§ 3" is not the case contract's § 3, and it is no
// quote from the files. In the CLI run of 2026-12-22 the application wrote "⚠️ [NIEWERYFIKOWANE]" after
// "w terminie 14 dni" of a drafted annex, put it back after the model had removed it, and linked the annex's own
// § 1 to § 1 of the original contract.
export type DraftedSpan = { start: number; end: number };

const TITLE = /^[ \t]*(?:#{1,6}[ \t]+)?\**[ \t]*(?:UMOW[AY]|ANEKS|POROZUMIENIE|UGODA|REGULAMIN|LIST INTENCYJNY)(?![\p{L}])[^\n|]{0,160}$/gmu;
// What only an agreement has right under its title.
const PARTIES = /(?<![\p{L}])(?:zawart\p{L}*|pomiędzy|zwan\p{L}*\s+(?:dalej|w\s+dalszej)|strony\s+(?:postanawiają|ustalają))(?![\p{L}])/iu;
// Back to the answer: a heading that is no unit of the agreement, a table of steps, a closing note.
const ENDS = /^[ \t]*(?:#{1,6}[ \t]+(?!\**[ \t]*(?:§|załącznik|preambuła|rozdział|postanowieni|\d+[.)]))|\|[ \t]*(?:krok|status)|⚖️|\*{0,2}(?:uwag[ai]|do\s+uzupełnienia|objaśnieni\p{L}*|kontrol\p{L}*|status)(?![\p{L}]))/imu;
// "§ 4 otrzymuje brzmienie: „§ 4. …”" - the new wording; not a report of what a document of the case says.
const NEW_WORDING = /(?<![\p{L}])(?:otrzymuj[eą]|nadaj[eą]|nadać|proponuj\p{L}*)[^„\n]{0,80}?brzmieni\p{L}*[^„\n]{0,40}:?\**\s*„/giu;
const REPORTED = /(?<![\p{L}])(?:stanowi|przewiduje|przewidywał\p{L}*|zgodnie\s+z|zgodnie\s+ze)(?![\p{L}])[^.\n]{0,120}$/iu;

// The contract between the application's marks (contractPrompt), with its attachments; and a file that is the
// contract alone: a protocol's "Uwagi" in an attachment ended it, and "7 dni" of the next one blocked the file
// (lease of 2026-12-27).
const FRAME = /^[ \t]*=== TEKST UMOWY ===[ \t]*\n([\s\S]*?)\n[ \t]*=== KONIEC TEKSTU UMOWY ===/gmu;
const ANSWER_AROUND = /^[ \t]*#{1,6}[ \t]+(?!\**[ \t]*(?:§|załącznik|preambuła|rozdział|postanowieni|\d+[.)]))|⚖️/imu;

export function draftedAgreementSpans(text: string): DraftedSpan[] {
  const spans: DraftedSpan[] = [...text.matchAll(FRAME)].map((frame) => ({ start: frame.index!, end: frame.index! + frame[0].length }));
  for (const title of text.matchAll(TITLE)) {
    const start = title.index!;
    if (spans.some((span) => start < span.end)) continue;
    const body = start + title[0].length;
    if (!PARTIES.test(text.slice(body, body + 700))) continue;
    const alone = !text.slice(0, start).trim() && /^[ \t]*(?:#{1,6}[ \t]+)?\**§[ \t]*1(?!\d)/mu.test(text.slice(body));
    const end = (alone ? ANSWER_AROUND : ENDS).exec(text.slice(body));
    spans.push({ start, end: end ? body + end.index : text.length });
  }
  for (const wording of text.matchAll(NEW_WORDING)) {
    const start = wording.index! + wording[0].length;
    if (spans.some((span) => start >= span.start && start < span.end) || REPORTED.test(text.slice(Math.max(0, wording.index! - 160), wording.index!))) continue;
    const close = /”\**[.;,]?[ \t]*(?:\n|$)/u.exec(text.slice(start, start + 6_000));
    if (close) spans.push({ start, end: start + close.index + 1 });
  }
  return spans;
}

export function insideSpan(spans: readonly DraftedSpan[], at: number): boolean {
  return spans.some((span) => at >= span.start && at < span.end);
}

/** The numbers (from 0) of the lines that belong to the proposed wording. */
export function draftedLines(lines: readonly string[]): Set<number> {
  const spans = draftedAgreementSpans(lines.join("\n"));
  const inside = new Set<number>();
  let at = 0;
  lines.forEach((line, index) => {
    if (spans.some((span) => span.start < at + line.length && span.end > at)) inside.add(index);
    at += line.length + 1;
  });
  return inside;
}
