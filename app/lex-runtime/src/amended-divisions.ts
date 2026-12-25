// What an amending act does to a whole division of the amended act ("w księdze trzeciej w tytule XI uchyla się
// dział II¹", Dz.U. 2022 poz. 2337): it names no article, so a search for the article alone finds no change and an
// article already repealed was read as unchanged (art. 576¹ KC on 2023-02-01). Where the article stands is read
// from the headings of the consolidated text.

const LEVELS = ["część", "księga", "tytuł", "dział", "rozdział", "oddział", "pododdział"] as const;
type Level = (typeof LEVELS)[number];

const ORDINALS: ReadonlyArray<readonly [string, number]> = [
  ["jedenast", 11], ["dwunast", 12], ["trzynast", 13], ["czternast", 14], ["piętnast", 15], ["szesnast", 16],
  ["pierwsz", 1], ["drug", 2], ["trzec", 3], ["czwart", 4], ["piąt", 5], ["szóst", 6], ["siódm", 7], ["ósm", 8],
  ["dziewiąt", 9], ["dziesiąt", 10]
];
const ordinal = `(?:${ORDINALS.map(([stem]) => stem).join("|")})(?:iej|ia|ią|im|ej|ym|a|ą|i|y)`;
const ORDINAL = `(?:${ordinal}|${ordinal.replace(/\p{L}+/gu, (stem) => stem.toLocaleUpperCase("pl"))})`;
const SUP = "(?:\\s*\\[\\s*\\d{1,2}[a-z]*\\s*\\]|\\^\\d{1,2}[a-z]*|[ \\t]+\\d{1,2}(?![\\d\\p{L}]|\\s*[).]))";
const NUMBER = `(?:${ORDINAL}|(?:[IVXLC]+[a-z]{0,2}|\\d{1,3}[a-z]{0,2})${SUP}?)(?![\\p{L}\\d])`;
const NUMBERS = `${NUMBER}(?:\\s*(?:,|–|-|\\bi\\b|\\boraz\\b)\\s*${NUMBER})*`;
const UNIT = "(?:część|części|księgę|księga|księgi|tytuły?|działy?|rozdziały?|podrozdziały?|pododdziały?|oddziały?)";

function levelOf(word: string): Level | null {
  const own = word.toLocaleLowerCase("pl");
  if (/^(?:część|części)$/u.test(own)) return "część";
  if (/^księ(?:g|dz)/u.test(own)) return "księga";
  if (/^tytu[łl]/u.test(own)) return "tytuł";
  if (/^(?:pododdzia|podrozdzia)/u.test(own)) return "pododdział";
  if (/^dzia[łl]/u.test(own)) return "dział";
  if (/^rozdzia[łl]/u.test(own)) return "rozdział";
  if (/^oddzia[łl]/u.test(own)) return "oddział";
  return null;
}

function roman(value: string): number {
  const digits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  return [...value].reduce((sum, char, at) => sum + ((digits[value[at + 1] ?? ""] ?? 0) > digits[char]! ? -digits[char]! : digits[char]!), 0);
}

/** "II 1", "II[1]", "drugi", "IIb", "3a" as one key: "2^1", "2", "2b", "3a". */
export function divisionNumber(written: string): string | null {
  const own = written.trim();
  const ordinal = ORDINALS.find(([stem]) => own.toLocaleLowerCase("pl").startsWith(stem));
  if (ordinal) return String(ordinal[1]);
  const match = /^([IVXLC]+|\d+)([a-z]*)(?:\s*\[\s*(\w+)\s*\]|\^(\w+)|\s+(\w+))?$/u.exec(own);
  if (!match) return null;
  const sup = match[3] ?? match[4] ?? match[5];
  return `${/^\d/u.test(match[1]!) ? Number(match[1]) : roman(match[1]!)}${match[2]}${sup ? `^${sup}` : ""}`;
}

function numbersOf(list: string): string[] {
  const found: string[] = [];
  let range = false;
  for (const part of list.matchAll(new RegExp(`(${NUMBER})|([–-])`, "gu"))) {
    if (part[2]) { range = true; continue; }
    const key = divisionNumber(part[1]!);
    if (!key) continue;
    const from = Number(found.at(-1));
    if (range && Number.isInteger(from) && /^\d+$/u.test(key)) for (let next = from + 1; next < Number(key); next += 1) found.push(String(next));
    found.push(key);
    range = false;
  }
  return found;
}

export type DivisionChange = { kind: "REPEALED" | "REPLACED"; level: Level; numbers: string[]; within: Array<{ level: Level; number: string }> };

/** Whole divisions one point repeals or gives anew; quoted wordings and annexes aside, a new title is no change of the articles. */
export function divisionChanges(point: string): DivisionChange[] {
  const own = point.replace(/„[^]*?”/gu, "„…”").replace(/\s+/gu, " ");
  if (/załącznik/iu.test(own)) return [];
  const found: DivisionChange[] = [];
  const add = (kind: DivisionChange["kind"], word: string, list: string, at: number) => {
    const level = levelOf(word);
    const numbers = numbersOf(list);
    if (!level || !numbers.length) return;
    const within = new Map<Level, string>();
    for (const place of own.slice(0, at).matchAll(new RegExp(`(?<!\\p{L})w\\s+(części|księdze|tytule|dziale|rozdziale|oddziale)\\s+(${NUMBER})`, "gu"))) {
      const outer = levelOf(place[1]!.replace(/dzia?le$/u, "dział").replace(/tytule/iu, "tytuł"));
      const number = divisionNumber(place[2]!);
      if (outer && number && LEVELS.indexOf(outer) < LEVELS.indexOf(level)) within.set(outer, number);
    }
    found.push({ kind, level, numbers, within: [...within].map(([outer, number]) => ({ level: outer, number })) });
  };
  for (const match of own.matchAll(new RegExp(`(?:[Uu]chyla|[Ss]kreśla)\\s+się\\s+(${UNIT})\\s+(${NUMBERS})`, "gu"))) add("REPEALED", match[1]!, match[2]!, match.index);
  for (const match of own.matchAll(new RegExp(`(?<!\\p{L})(${UNIT})\\s+(${NUMBERS})\\s+(uchyla|skreśla|otrzymuj[eą])(?=\\s+(?:się|brzmienie))`, "gu"))) {
    add(/^otrzym/iu.test(match[3]!) ? "REPLACED" : "REPEALED", match[1]!, match[2]!, match.index);
  }
  return found;
}

const HEADING = new RegExp(`^(KSIĘGA|Księga|CZĘŚĆ|Część|TYTUŁ|Tytuł|DZIAŁ|Dział|ROZDZIAŁ|Rozdział|ODDZIAŁ|Oddział|PODODDZIAŁ|Pododdział|Podrozdział)\\s+(${NUMBER})(?=\\s*$|\\s*[.:–-]|\\s+[\\p{Lu}(„\\d])`, "u");
const ARTICLE_LINE = /^\s*Art\.\s*(\d+)([a-z]*)(?:\s*\[\s*(\d+[a-z]*)\s*\]|\^(\d+[a-z]*)|([⁰¹²³⁴⁵⁶⁷⁸⁹]+)|\s+(\d{1,2}[a-z]*)(?=\s*\.))?([a-z]*)\s*\./u;
const plainSup = (value: string) => [...value].map((char) => "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(char)).join("");

/** Divisions the article stands in, one entry for every place its heading is printed; [] when none is found. */
export function articlePlaces(text: string, article: string): Array<Map<Level, string>> {
  const wanted = article.trim().replace(/\[\s*(\w+)\s*\]/u, "^$1").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/u, (sup) => `^${plainSup(sup)}`);
  const stack = new Map<Level, string>();
  const places: Array<Map<Level, string>> = [];
  for (const line of text.split("\n")) {
    const heading = /^\s*[KCTDROP]/u.test(line) ? HEADING.exec(line.trim()) : null;
    const level = heading && /^\p{Lu}/u.test(heading[1]!) ? levelOf(heading[1]!) : null;
    const number = level ? divisionNumber(heading![2]!) : null;
    if (level && number) {
      for (const deeper of LEVELS.slice(LEVELS.indexOf(level))) stack.delete(deeper);
      stack.set(level, number);
      continue;
    }
    const own = ARTICLE_LINE.exec(line);
    if (!own) continue;
    const sup = own[3] ?? own[4] ?? (own[5] ? plainSup(own[5]) : own[6]);
    if (`${own[1]}${own[2]}${sup ? `^${sup}` : ""}${own[7]}` === wanted) places.push(new Map(stack));
  }
  // The announcement quotes transitional articles before the act itself: those stand in no division.
  const placed = places.filter((place) => place.size);
  return placed.length ? placed : places;
}

/** Whether the change reaches the article: true, false, or null when its place is not known. */
export function divisionHolds(change: DivisionChange, places: ReadonlyArray<ReadonlyMap<Level, string>>): boolean | null {
  const verdicts = places.map((place) => {
    if (!place.size) return null;
    const own = place.get(change.level);
    if (!own || !change.numbers.includes(own)) return false;
    const outer = change.within.map((item) => (place.has(item.level) ? place.get(item.level) === item.number : null));
    return outer.includes(false) ? false : outer.includes(null) ? null : true;
  });
  return verdicts.length && verdicts.every((verdict) => verdict === verdicts[0]) ? verdicts[0]! : null;
}

// "w art. 561 1 uchyla się § 3", "w art. 561[1]", "art. 131 1 a w § 1": the PDF's superscript as "561^1". Not a note's
// marker ("art. 5 1)") nor a number of its own unit ("art. 5 2.").
const ART = "\\d+[a-z]*";
const SPACED = "(?:\\s*\\[\\s*(?:\\d{1,3}[a-z]*)\\s*\\]|[ \\t]+\\d{1,3}(?:[a-z]{1,2}|[ \\t]+a(?=\\s+(?:w\\s|§|ust\\.|uchyla|otrzymuj|skreśla|dodaje)))?(?![\\d\\p{L}]|\\s*[)/]|\\.\\s+\\p{Lu}))";
const ONE = `${ART}(?:\\^\\d+[a-z]*|${SPACED})?`;
const GROUP = new RegExp(`(?<!\\p{L})art\\.\\s*${ONE}(?:\\s*(?:,|–|-|\\bi\\b|\\boraz\\b|\\bdo\\b)\\s*(?:art\\.\\s*)?${ONE})*`, "giu");

export function markSuperscripts(text: string): string {
  return text.replace(GROUP, (group) =>
    group.replace(new RegExp(`(${ART})(${SPACED.replace("|dodaje)", "|dodaje)|$")})`, "giu"), (_, base: string, sup: string) => `${base}^${sup.replace(/[\s[\]]/gu, "")}`)
  );
}

/** The same in a text put in lower case, where roman numbers cannot be told from words: only whether a whole division changes. */
export const wholeDivisionChanged = (part: string): boolean =>
  new RegExp(`(?:uchyla|skreśla)\\s+się\\s+${UNIT}\\s|(?<!\\p{L})${UNIT}\\s+[\\divxlc]\\S*\\s+otrzymuj[eą]\\s+brzmienie`, "iu").test(part.replace(/„[^]*?”/gu, "„…”"));
