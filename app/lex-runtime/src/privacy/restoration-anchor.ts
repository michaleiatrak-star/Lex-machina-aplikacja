type Anchored = { start: number; end: number; text: string };

// A shift is looked for on this many marks; more adds nothing (the text rarely changes in the middle).
const VOTING_MARKS = 40;

/**
 * Marks of restored data point at the answer as the executor restored it. Later layers add to it:
 * a note before a pleading step, joined steps, notices (claim of 2026-12-24: a mark over
 * "i 5 pochodzą p" instead of "Oksany Kravchuk", and a correction there would have broken the text).
 * Each mark is moved to its own value in the final answer; one whose value is gone is dropped.
 */
export function anchorRestorations<T extends Anchored>(answer: string, marks: readonly T[]): T[] {
  if (marks.every((mark) => answer.slice(mark.start, mark.end) === mark.text)) return [...marks];
  const places = new Map<string, number[]>();
  const placesOf = (text: string): number[] => {
    let found = places.get(text);
    if (!found) {
      found = [];
      if (text) for (let at = answer.indexOf(text); at >= 0; at = answer.indexOf(text, at + text.length)) found.push(at);
      places.set(text, found);
    }
    return found;
  };
  // The shift most marks agree on; a repeated name alone could point at another occurrence.
  const votes = new Map<number, number>();
  for (const mark of marks.slice(0, VOTING_MARKS)) {
    for (const place of placesOf(mark.text)) votes.set(place - mark.start, (votes.get(place - mark.start) ?? 0) + 1);
  }
  let shift = [...votes].sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]))[0]?.[0] ?? 0;
  let from = 0;
  const result: T[] = [];
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    const expected = mark.start + shift;
    const place = placesOf(mark.text)
      .filter((at) => at >= from)
      .sort((a, b) => Math.abs(a - expected) - Math.abs(b - expected))[0];
    if (place === undefined) continue;
    result.push({ ...mark, start: place, end: place + mark.text.length });
    shift = place - mark.start;
    from = place + mark.text.length;
  }
  return result;
}

/** The marks of several answers joined into one, in their order. */
export function joinRestorations<T extends Anchored>(parts: ReadonlyArray<{ text: string; marks?: readonly T[] }>): T[] {
  let offset = 0;
  return parts.flatMap(({ text, marks }) => {
    const moved = (marks ?? []).map((mark) => ({ ...mark, start: mark.start + offset, end: mark.end + offset }));
    offset += text.length;
    return moved;
  });
}
