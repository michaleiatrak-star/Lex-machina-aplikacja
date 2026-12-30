// Treaties in Dziennik Ustaw: the Polish text stands beside or before the authentic foreign ones.
// Read page by page, the Polish articles took in the French and English columns (art. 17 of the
// Montreal Convention, DU/2007/235), and a scan in two columns was read across both of them.

export type PlacedLine = { text: string; box?: readonly [number, number, number, number] | readonly number[] };

const MIN_COLUMN_LINES = 5;

/**
 * The lines of a scanned page in reading order: each column from top to bottom, a line across the
 * page (title, heading of a part) between the parts of the columns above and below it.
 * Without boxes the engine's order stays.
 */
export function linesByColumn(lines: readonly PlacedLine[]): string[] {
  if (!lines.length || lines.some((line) => line.box?.length !== 4)) return lines.map((line) => line.text);
  const placed = lines.map((line) => ({ text: line.text, left: line.box![0]!, top: line.box![1]!, right: line.box![2]!, bottom: line.box![3]! }));
  type Placed = (typeof placed)[number];
  const byTop = (items: Placed[]) => [...items].sort((a, b) => a.top - b.top || a.left - b.left);
  const read = (items: Placed[]): Placed[] => {
    if (items.length < MIN_COLUMN_LINES * 2) return byTop(items);
    const left = Math.min(...items.map((item) => item.left));
    const width = Math.max(...items.map((item) => item.right)) - left;
    let best: { at: number; crossing: Placed[] } | null = null;
    for (let share = 0.25; share <= 0.75; share += 0.01) {
      const at = left + width * share;
      const crossing = items.filter((item) => item.left < at && item.right > at);
      const before = items.filter((item) => item.right <= at).length;
      const after = items.length - crossing.length - before;
      if (before < MIN_COLUMN_LINES || after < MIN_COLUMN_LINES || crossing.length * 4 > items.length) continue;
      const middle = (value: number) => Math.abs(value - (left + width / 2));
      if (!best || crossing.length < best.crossing.length || (crossing.length === best.crossing.length && middle(at) < middle(best.at))) best = { at, crossing };
    }
    if (!best) return byTop(items);
    const { at, crossing } = best;
    const across = byTop(crossing);
    const rest = items.filter((item) => !crossing.includes(item));
    const center = (item: Placed) => (item.top + item.bottom) / 2;
    const out: Placed[] = [];
    let from = Number.NEGATIVE_INFINITY;
    for (const line of [...across, null]) {
      const to = line ? center(line) : Number.POSITIVE_INFINITY;
      const band = rest.filter((item) => center(item) >= from && center(item) < to);
      out.push(...read(band.filter((item) => item.right <= at)), ...read(band.filter((item) => item.right > at)));
      if (line) out.push(line);
      from = to;
    }
    return out;
  };
  return read(placed).map((item) => item.text);
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };

function romanValue(value: string): number {
  return [...value].reduce((sum, letter, index, all) => {
    const own = ROMAN[letter]!;
    return sum + (own < (ROMAN[all[index + 1] ?? ""] ?? 0) ? -own : own);
  }, 0);
}

/** Letters to change, add or drop between two short words. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

const ROMAN_NUMBER = /^(?=[IVXLC])C{0,3}(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/u;

/**
 * A Roman heading that repeats the number before it, with the number after them one too far, is the missing one
 * (a stroke of "II" lost in DU/1965/167: "pierwszy, I, III").
 */
export function consecutiveHeadings(pages: readonly string[]): string[] {
  const out = pages.map((page) => page.split("\n"));
  const found = out.flatMap((lines, page) =>
    lines.flatMap((line, index) => {
      const match = /^Artykuł (\d+) \((?:pierwszy|[IVXLC]+)\)$/u.exec(line);
      return match ? [{ page, index, id: Number(match[1]) }] : [];
    })
  );
  for (let at = 1; at < found.length - 1; at += 1) {
    const here = found[at]!;
    if (here.id === found[at - 1]!.id && found[at + 1]!.id === here.id + 2) {
      here.id += 1;
      out[here.page]![here.index] = `Artykuł ${here.id}`;
    }
  }
  return out.map((lines) => lines.join("\n"));
}

/** "Artykuł8", "Artyku ł 10", "Artykuł pierwszy", "Artykuł IV" of a scan as the heading the articles are split by. */
export function treatyHeading(line: string): string {
  const match = /^\s*A\s?r\s?t\s?y\s?k\s?u\s?[łl]\s*(\d{1,3}[a-z]?|pierwszy|[IVXLC]{1,7})\s*\.?\s*$/u.exec(line);
  // The word misread in a line of its own ("Ariykuł 37", "A rtyku } 41" in the scan of CMR).
  const misread = match ? null : /^\s*(A[^\d]{4,9}?)\s*(\d{1,3}[a-z]?)\s*\.?\s*$/u.exec(line);
  if (misread && !/^Article/u.test(misread[1]!) && distance(misread[1]!.replace(/\s/gu, ""), "Artykuł") <= 2) return `Artykuł ${misread[2]}`;
  // The Roman number or the word before it misread: "Artykuł lI", "Artyku}XV", "Artvkul XXIII.".
  const roman = match ? null : /^\s*(A[^\d\s]{4,8}?)(?:\s*([IVXLC][IVXLCl1|]{0,6})|\s+([l1|][IVXLCl1|]{1,6}))\s*\.?\s*$/u.exec(line);
  if (roman && distance(roman[1]!, "Artykuł") <= 2) {
    const id = (roman[2] ?? roman[3]!).replace(/[l1|]/gu, "I");
    if (/[IVXLC]/u.test(roman[2] ?? roman[3]!) && ROMAN_NUMBER.test(id)) return `Artykuł ${romanValue(id)} (${id})`;
  }
  // "Art 2" and "Art, 3." alone in a line (Dz.U. of the 1930s).
  if (!match) return line.replace(/^\s*Art\s*[.,]?\s*(\d{1,3}[a-z]?)\s*[.,]?\s*$/u, "Art. $1.");
  const id = match[1]!;
  if (/^\d/u.test(id)) return `Artykuł ${id}`;
  if (id !== "pierwszy" && !ROMAN_NUMBER.test(id)) return line;
  return `Artykuł ${id === "pierwszy" ? 1 : romanValue(id)} (${id})`;
}

const POLISH = new Set("i w z na do się nie lub oraz przez jest od że za po dla ust są tego który która które może może być będzie jeżeli".split(" "));
const FOREIGN = new Set("the of and to in is shall be by for or this that which any with le la les de des du et en un une ou par que dans au aux est sur ne el los las del y por para se".split(" "));

/** Above zero: Polish; below: another language; 0: a number, a name, a word cut at the line's end. */
function polishScore(line: string): number {
  if (/^\s*Article\b|^\s*Artículo\b/iu.test(line)) return -4;
  if (/^\s*Artyku[łl]/u.test(line)) return 4;
  let score = (line.match(/[ąćęłńśźż]/giu)?.length ?? 0) * 1.5;
  for (const word of line.toLocaleLowerCase("pl").match(/\p{L}+/gu) ?? []) {
    if (POLISH.has(word)) score += 1;
    else if (FOREIGN.has(word)) score -= 1;
  }
  score += (line.match(/cz|sz|rz|dz/giu)?.length ?? 0) * 0.5;
  // Another alphabet, also as OCR gives it (the Ukrainian half of DU/2009/858).
  score -= line.match(/[\p{Script=Cyrillic}\p{Script=Greek}]/gu)?.length ?? 0;
  score -= (line.match(/[qvx]|th|tion/giu)?.length ?? 0) * 0.5 + (line.match(/[àâçèêëîïôûùñ¿¡]/giu)?.length ?? 0);
  // In doubt the line stays: a lost line of the Polish text is worse than a foreign word in it.
  return Math.max(-3, Math.min(3, score)) + 0.1;
}

// A change of language costs this much, so a foreign word or name inside a Polish text stays in it.
const SWITCH_COST = 5;

/** For each line: does it belong to a Polish passage (two-state Viterbi over the line scores)? */
export function polishLines(lines: readonly string[]): boolean[] {
  let own = 0;
  let foreign = 0;
  const back: Array<[boolean, boolean]> = [];
  for (const line of lines) {
    const score = polishScore(line);
    const fromForeign = foreign - SWITCH_COST > own;
    const fromOwn = own - SWITCH_COST > foreign;
    back.push([fromForeign, fromOwn]);
    const nextOwn = Math.max(own, foreign - SWITCH_COST) + score;
    foreign = Math.max(foreign, own - SWITCH_COST) - score;
    own = nextOwn;
  }
  const out: boolean[] = new Array(lines.length);
  let polish = own >= foreign;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    out[index] = polish;
    if (polish ? back[index]![0] : back[index]![1]) polish = !polish;
  }
  return out;
}

/** The Polish passages of a treaty's text; a text in Polish only comes back unchanged. */
export function polishPart(text: string): string {
  const lines = text.split("\n");
  const keep = polishLines(lines);
  return keep.every(Boolean) ? text : lines.filter((_, index) => keep[index]).join("\n");
}

/**
 * Is the Polish text whole in the pages read so far, with only translations left? The Polish text stands first and the
 * last pages are foreign. A translation may be set wider than the Polish text (typescript under two printed columns:
 * DU/1982/98, 14 Polish pages of 89), so its length is counted in letters, not only in pages.
 */
export function polishTextWhole(read: readonly string[], pages: number, languages: number): boolean {
  if (languages < 2 || read.length < 3) return false;
  const letters = read.map((text) => text.match(/\p{L}/gu)?.length ?? 0);
  const polish = read.map((text) => !foreignPage(text));
  const own = polish.filter(Boolean).length;
  if (!own || polish.slice(-2).some(Boolean)) return false;
  if (own * languages >= pages * 0.8) return true;
  const foreign = letters.filter((_, index) => !polish[index]);
  if (foreign.length < 3) return false;
  const ownLetters = letters.reduce((sum, count, index) => sum + (polish[index] ? count : 0), 0);
  const foreignLetters = (foreign.reduce((sum, count) => sum + count, 0) / foreign.length) * (pages - own);
  return ownLetters * (languages - 1) >= foreignLetters * 0.8;
}

/** Most lines of the page are in another language; a page of numbers or names is not. */
export function foreignPage(text: string): boolean {
  const lines = text.split("\n");
  return polishLines(lines).filter(Boolean).length * 2 <= lines.length;
}

const FOREIGN_RUN = 3;
const PROBES = 12;

/**
 * The number of languages is not known (ELI's own file): after three foreign pages in a row, the pages to try
 * before the rest is left unread - evenly through it, the last one included. Null: read on in order. In COTIF
 * (DU/2007/674) the Polish text is 150 of 502 pages.
 */
export function translationProbes(read: readonly string[], pages: number): number[] | null {
  const left = pages - read.length;
  if (left <= PROBES * 2 || read.length <= FOREIGN_RUN || !read.slice(-FOREIGN_RUN).every(foreignPage)) return null;
  return Array.from({ length: PROBES }, (_, index) => read.length + Math.round(((index + 1) * left) / PROBES));
}

const TREATY = /^(?:konwencj|umow|protok|traktat|porozumieni|pakt|kart|statut)/iu;

export function isTreaty(act: { title: string; type: string | null }): boolean {
  return /^umowa mi[eę]dzynarodowa$/iu.test(act.type ?? "") || (TREATY.test(act.type || act.title) && !/^ustaw|^rozporz|^obwieszcz/iu.test(act.type ?? ""));
}
