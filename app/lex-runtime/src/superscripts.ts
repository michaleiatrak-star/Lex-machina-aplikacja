// One way to write a superscript of a provision's number: "385¹", "505²⁹a" (FORMAT-CYTOWANIA §3). The PDF reading
// gives "385 [1]", skills and models also "385^1" and "385<sup>1</sup>"; side by side in one context they read as
// a footnote, a citation number or a power.

// A letter before the superscript belongs to the number ("6b⁵"), one after it to the superscript ("505²⁹a", printed
// "505 [29a]"); a letter alone is never raised ("190a"). So every number has one spelling and no two share it: put in
// one line, 122 pairs of the local ELI copy would be the same ("22¹" and "221" of the KC).

const DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const LETTERS: Record<string, string> = { "ᵃ": "a", "ᵇ": "b", "ᶜ": "c", "ᵈ": "d", "ᵉ": "e", "ᶠ": "f", "ᵍ": "g", "ʰ": "h", "ⁱ": "i", "ʲ": "j", "ᵏ": "k", "ˡ": "l", "ᵐ": "m", "ⁿ": "n", "ᵒ": "o", "ᵖ": "p" };
const RAISED_LETTER = `[${Object.keys(LETTERS).join("")}]`;
export const raised = (digits: string) => [...digits].map((digit) => DIGITS[Number(digit)]).join("");
const NUMBER = "\\d{1,4}[a-z]{0,4}";
const BRACKETED = "\\[\\s?\\d{1,3}[a-z]{0,2}\\s?\\]";
const CARET = "\\^(?:\\d{1,3}|\\{\\d{1,3}[a-z]{0,2}\\})";
const TAG = "<sup\\b[^>]*>\\s*\\d{1,3}[a-z]{0,2}\\s*</sup>";
const MARKED = new RegExp(`(?<![\\p{L}\\d])(${NUMBER})(?:\\s*(?:${BRACKETED})(?:[ \\t]+(?=[.,;:)]))?|${CARET}|\\s?${TAG})`, "giu");
const RAISED_LETTERS = new RegExp(`(?<=[${DIGITS}])${RAISED_LETTER}+`, "gu");

/** The text of an act: every "N [1]" and "N^1" is a superscript there. */
export function withSuperscripts(text: string): string {
  return text
    .replace(MARKED, (whole: string, base: string) => {
      const mark = /(\d{1,3})([a-z]{0,2})/iu.exec(whole.slice(base.length).replace(/<[^>]*>/gu, ""))!;
      return `${base}${raised(mark[1]!)}${mark[2]}`;
    })
    .replace(RAISED_LETTERS, (letters) => [...letters].map((letter) => LETTERS[letter]).join(""));
}

/**
 * The same in an answer or a claim, where "[1]" may be a list of sources and "^" a power: only in the number of a
 * unit ("art. 385^1", "§ 2[1]", "art. 385[1]–385[3]"), never inside an address or a link.
 */
const MARK = `(?:${CARET}|\\s?${BRACKETED}(?![(:])|\\s?${TAG}|[${DIGITS}]+${RAISED_LETTER}*)[a-z]{0,2}`;
const ONE = `${NUMBER}(?:${MARK})?`;
const CITED = new RegExp(`(?<![\\p{L}\\d/=#])(?:art\\.?|artykuł\\p{L}*|§+|ust\\.|pkt)\\s*${ONE}(?:\\s*(?:,|–|-|(?<=\\s)(?:i|oraz|lub|albo|do)(?=\\s))\\s*(?:(?:art\\.|§)\\s*)?${ONE})*`, "giu");
// A letter is a part of the number, never lost: "art. 190 a kk", "190[a]", "190^a", "190ᵃ" are art. 190a, not art. 190.
// Apart from the number only when a unit, an act or the end follows ("art. 190 a art. 191" is two articles).
const LETTER_APART = new RegExp(
  `((?<![\\p{L}\\d])art(?:\\.|ykuł\\p{L}*)?\\s*\\d{1,4})(?:\\s?\\[([a-z]{1,4})\\]|\\^\\{?([a-z]{1,4})\\}?|<sup>([a-z]{1,4})</sup>|(${RAISED_LETTER}+)|[ \\t]([a-hj-np-tx])(?=\\s*(?:§|ust\\.|pkt|[.,;:)?!]?\\s*$|k\\.\\s?[a-z]|(?:kk|kc|kp|kpk|kpc|kpa|kw|kks|kkw|ksh|kro|kpw|kodeksu|ustawy)(?!\\p{L}))))(?!\\p{L})`,
  "gimu"
);
const CAPITAL_LETTER = /((?<![\p{L}\d])art(?:\.|ykuł\p{L}*)?\s*\d{1,4})(?!K|OP|PPSA|PZP)([A-Z]{1,4})(?![\p{L}\d])/gu;
const withLetter = (text: string): string =>
  text.replace(CAPITAL_LETTER, (_, head: string, letter: string) => head + letter.toLowerCase()).replace(LETTER_APART, (_, head: string, square?: string, caret?: string, tag?: string, small?: string, apart?: string) =>
    `${head}${(square ?? caret ?? tag ?? apart ?? [...small!].map((letter) => LETTERS[letter]).join("")).toLowerCase()}`);

export function citedSuperscripts(source: string): string {
  const text = /\d(?:\s?\[[a-z]|\^\{?[a-z]|<sup>[a-z]|[ᵃ-ᶿʰʲˡⁱⁿ]|[ \t]?[a-z]{1,4}(?![\p{L}]))/iu.test(source) ? withLetter(source) : source;
  if (!/\d[a-z]{0,4}(?:\s?\[\s?\d|\^[\d{]|\s?<sup)|[⁰¹²³⁴⁵⁶⁷⁸⁹][ᵃ-ᶿʰʲˡⁱⁿ]/iu.test(text)) return text;
  return text.replace(CITED, withSuperscripts);
}

/** "385¹" as "385^1" and "6b⁵" as "6b^5", for comparing: NFKC alone would make them "3851" and "6b5". */
export function caretSuperscripts(text: string): string {
  return citedSuperscripts(text).replace(new RegExp(`(?<=\\d[a-z]{0,4})[${DIGITS}]+`, "giu"), (digits) => `^${[...digits].map((digit) => DIGITS.indexOf(digit)).join("")}`);
}

/** The same for a whole text of an act or a page, not only after "art.". */
export function superscriptsAsCaret(text: string): string {
  return withSuperscripts(text.replace(/<sup\b[^>]*>\s*(\d{1,3})\s*<\/sup>/giu, "^$1"))
    .replace(new RegExp(`\\s?[${DIGITS}]+`, "gu"), (mark, at: number, whole: string) => `${/\s/u.test(mark[0]!) && !/\d/u.test(whole[at - 1] ?? "") ? mark[0] : ""}^${[...mark.trim()].map((digit) => DIGITS.indexOf(digit)).join("")}`)
    .replace(/(\d)\s+\^(\d)/gu, "$1^$2");
}

// "art. 6(1) TFUE" is a paragraph; "art. 385(1) k.c." and "art. 385 1 k.c." are art. 385¹.
const EU_ACT = /^[^.;]{0,60}?(?:TFUE|TUE|TWE|KPP|RODO|EKPC|rozporządz|dyrektyw|traktat|konwencj|karty praw)/iu;
const RULING_INDEX = /((?<![\p{L}\d])art\.?\s*\d{1,4}[a-z]{0,3})(?:\s?\((\d{1,2})\)|\s(\d{1,2}))(?=\s*(?:§|ust\.|pkt|k\.\s?[a-z]|(?:kpc|kpk|kpa|kkw|kks|kk|kc|kp|kro|kw|ksh)(?!\p{L})|kodeksu|ustawy|pr\.))/giu;
/** A ruling's text, whose editors write the index in more ways than an act does. */
export const rulingSuperscripts = (text: string): string =>
  citedSuperscripts(text).replace(RULING_INDEX, (whole, article: string, round?: string, apart?: string, ...rest: unknown[]) => {
    const [at, all] = rest as [number, string];
    return round && EU_ACT.test(all.slice(at + whole.length, at + whole.length + 90)) ? whole : `${article}${raised((round ?? apart)!)}`;
  });

/**
 * The number with its index lost ("3851" for art. 385¹), as many published rulings print it; null when an article of
 * that number may exist ("221" is not proof of art. 22¹): no Polish act comes near 1300 articles.
 */
export function flattenedNumber(article: string): string | null {
  const flat = article.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/gu, (digit) => String(DIGITS.indexOf(digit)));
  return flat !== article && /^\d+/u.exec(flat) && Number(/^\d+/u.exec(flat)![0]) > 1300 ? flat : null;
}

/** NFKC that keeps the superscripts of a text shown or stored ("385¹" stays, "ﬁ" becomes "fi"). */
export const nfkcKeepingSuperscripts = (text: string): string =>
  text.split(/([⁰¹²³⁴-⁹]+)/u).map((part, index) => (index % 2 ? part : part.normalize("NFKC"))).join("");

/** HTML before its tags are taken out: "385<sup>1</sup>" is "385¹", not "385 1" nor "3851". */
export const htmlSuperscripts = (html: string): string =>
  html.replace(/\s?<sup\b[^>]*>(?:\s|<[^>]*>)*(\d{1,3})([a-z]{0,2})(?:\s|<[^>]*>)*<\/sup>/giu, (_, digits: string, letters: string) => `${raised(digits)}${letters}`);

const AFTER_UNIT = /(?:(?<!\p{L})art\.?|(?<!\p{L})artykuł\p{L}*|§|(?<!\p{L})ust\.|(?<!\p{L})pkt)[^\n]{0,60}(?<![\d.,/\p{L}])\d{1,4}[a-z]{0,4}\s*$/iu;

/** A small raised number printed after the number of a unit (a PDF's or a page's placed piece): its superscript. */
export function raisedPiece(before: string, piece: string, raisedAbove: boolean, next = ""): string | null {
  const mark = /^\s*(\d{1,3})([a-z]{0,2})\s*$/u.exec(piece);
  // "25 )" after it is a footnote's marker.
  if (!mark || !raisedAbove || /^\s*\)/u.test(next) || !AFTER_UNIT.test(before.slice(-90))) return null;
  return `${raised(mark[1]!)}${mark[2]}`;
}

/**
 * A footnote's marker left in the text of a unit ("144,25 zł 1 )", "z późn. zm. 6 ) )"): taken out, so that it is not
 * read as a number of the provision. A point at the start of a line ("2 )") and a bracket that closes a list of
 * positions ("poz. 846 i 901 )") stay.
 */
export function withoutFootnoteMarkers(text: string, footnotes: Readonly<Record<string, string>> = {}): string {
  return text.replace(/(?<=\S)[ \t]+(\d{1,3}) \)/gu, (marker, number: string, at: number, whole: string) => {
    const before = text.slice(Math.max(0, at - 14), at);
    if (/(?:(?<!\p{L})(?:i|oraz|lub|albo|do|z|w|poz\.|str\.|nr|Nr|art\.|ust\.|pkt|§|r\.)|[,(–-])$/u.test(before)) return marker;
    return footnotes[number] !== undefined || /(?:zm\.|\d[a-z]{0,2}\))$/u.test(before)
      ? /\p{L}/u.test(whole[at + marker.length] ?? "") ? " " : ""
      : marker;
  });
}

// "1000 m 3 oraz", "3500 m 2 robót", "0,5 m 3 /s".
const MEASURE_APART = /(?<=\d\s(?:m|cm|dm|km|mm)) ([23])(?= ?[.,;:/–-]| \)| [\p{Ll}\d]|\s*$|\n)/gu;
// Two numbers after "art." with nothing between them but a space: in an act only a superscript is printed so, the
// article of another act too ("art. 77 5 § 2 ustawy – Kodeks pracy"). 1030 places of 167 acts, none of another meaning
// in a sample (2027-01-02).
const INDEX_APART = /((?<!\p{L})art\.\s*)(\d{1,4}[a-z]{0,4}) (\d{1,3})(?: ?([a-z]{1,2})(?= ?\.)|([a-z]))?(?= ?[.,;]| (?!stycz|lut|mar[cz]|kwiet|maj|czerw|lip|sierp|wrze|paźd|listop|grud)[\p{L}§–-]|–|\n)/giu;

/**
 * The text of an act as the model reads it. `units`: the act's own articles, given when the text is an act's: then a
 * superscript printed only with a space ("Art. 15g 1 .", "w art. 38 1", "5 m 3") is read as one.
 */
export function actText(text: string, footnotes?: Readonly<Record<string, string>>, units?: Readonly<Record<string, unknown>>): string {
  const marked = withSuperscripts(withoutFootnoteMarkers(text, footnotes));
  if (!units) return marked;
  return marked
    .replace(INDEX_APART, (_, lead: string, base: string, sup: string, before?: string, letter?: string) => `${lead}${base}${raised(sup)}${before ?? letter ?? ""}`)
    .replace(MEASURE_APART, (_, power: string) => raised(power));
}

export const SUPERSCRIPT_RULE =
  "- A superscript in a provision's number is written with ¹²³ (art. 385¹ KC, § 1¹, art. 505²⁹a KPC), in claims and in the answer. A user's or a file's \"385[1]\", \"385^1\" or \"385(1)\" in a Polish code means art. 385¹, never art. 385 nor 3851. A letter is never raised and never dropped: art. 190a KK is not art. 190 KK, nor art. 6b⁵ art. 6b. A copied text may have lost the index (art. 3851 KC is art. 385¹; art. 221 KC on a consumer is art. 22¹): settle it by the wording in ELI. In an EU act \"art. 6(1)\" is ust. 1. Footnotes of an act come separately (footnotes) and are not a part of the provision.";
