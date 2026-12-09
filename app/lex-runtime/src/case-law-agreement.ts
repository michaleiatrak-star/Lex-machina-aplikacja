/**
 * Agreement of two texts of one ruling held in two bases (an official one and a copy or another
 * base). Measured on runs of 12 letters and digits with spacing and punctuation dropped: the open
 * copies glue words ("przewodniczącySSR", "przeciwkoJ") and split others, which says nothing about
 * the content (measured 2026-12-09: SP copy and PrawMi, one ruling 0.97-1.0, two rulings with one
 * signature at most 0.22).
 *
 * contain: the share of the shorter text found in the longer one (a sentence-only copy of a full
 * judgment still agrees); dice: the overlap of both (how much either adds or drops).
 */
export type TextAgreement = { identical: boolean; contain: number; dice: number; letters: [number, number] };

/**
 * At or above this share the two texts are one document; below it they are different documents of
 * one case. Set high: two decisions for two co-applicants differ in a name only (CBOSA, 0.94),
 * and keeping a second copy costs less than losing a document.
 */
export const SAME_DOCUMENT_CONTAIN = 0.96;

const RUN = 12;

const flat = (text: string): string => text.normalize("NFKC").toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, "");

function runs(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i + RUN <= text.length; i++) {
    const run = text.slice(i, i + RUN);
    counts.set(run, (counts.get(run) ?? 0) + 1);
  }
  return counts;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

export function textAgreement(a: string, b: string): TextAgreement {
  const left = flat(a);
  const right = flat(b);
  if (left === right) return { identical: true, contain: 1, dice: 1, letters: [left.length, right.length] };
  const A = runs(left);
  const B = runs(right);
  const na = Math.max(0, left.length - RUN + 1);
  const nb = Math.max(0, right.length - RUN + 1);
  let common = 0;
  for (const [run, count] of A) common += Math.min(count, B.get(run) ?? 0);
  return { identical: false, contain: round(common / Math.max(1, Math.min(na, nb))), dice: round((2 * common) / Math.max(1, na + nb)), letters: [left.length, right.length] };
}

/** Counts of the comparisons made when one ruling was found in two bases (state "DUPLICATE_CHECK"). */
export type DuplicateCheck = {
  checked: number;
  identical: number;
  minor: number;
  different: number;
  untested: number;
  last: Array<{ kept: string; other: string; contain: number; dice: number; verdict: "identical" | "minor" | "different" }>;
};

export const emptyDuplicateCheck = (): DuplicateCheck => ({ checked: 0, identical: 0, minor: 0, different: 0, untested: 0, last: [] });

export function duplicateProgress(check: DuplicateCheck | null): string {
  if (!check?.checked) return "";
  return `; porównanie z innymi bazami (ta sama sygnatura, data i rodzaj): ${check.checked}, tekst zgodny ${check.identical}, różnice tylko w zapisie (odstępy, anonimizacja, OCR) ${check.minor}, inne dokumenty ${check.different} (zachowane osobno)` +
    (check.untested ? `, bez tekstu do porównania ${check.untested}` : "");
}
