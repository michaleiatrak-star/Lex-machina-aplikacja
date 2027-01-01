/**
 * The text that follows an edit, without the words the edit's new wording already ends with: the fragment was copied
 * without its last words, the new wording brought them ("art. 293 k.p.c. k.p.c.", live pleading 2027-01-01).
 */
export function afterSeam(from: string, to: string, after: string): string {
  // The sentence's full stop, left out of the fragment and brought by the new wording.
  if (/\.[*_”"]*$/u.test(to) && !/\.[*_”"]*$/u.test(from) && /^\.(?!\.)/u.test(after)) return after.slice(1);
  const words = to.match(/\S+/gu) ?? [];
  for (let count = Math.min(6, words.length); count > 0; count -= 1) {
    const tail = words.slice(-count).join(" ");
    if (tail.length < 3 || !/\p{L}/u.test(tail) || tail.includes("|")) continue;
    if (from.trimEnd().endsWith(tail)) return after;
    const head = after.replace(/^[ \t]+/u, "");
    if (head.startsWith(tail) && !/^[\p{L}\p{N}]/u.test(head.slice(tail.length))) return head.slice(tail.length);
  }
  return after;
}
