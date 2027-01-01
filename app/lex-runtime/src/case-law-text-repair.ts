/**
 * Text layers that are not the text they show (survey of the packages, 2027-01-01): a font without its table of
 * characters drops the Polish letters ("nast puj cym uzasadnieniem", "UCHWA A") or maps them to other alphabets,
 * and a Windows-1250 text taken for Latin-1 writes them as signs ("S¹du Wojewódzkiego", "kasacjê").
 */
const POLISH_LETTERS = /[ąćęłńóśźż]/giu;
const ANY_LETTERS = /\p{L}/gu;
const POLISH_WORDS = /(?<!\p{L})(?:w|z|na|do|nie|oraz|dnia|lub|jest|art|ustawy|przez|od)(?!\p{L})/gu;
const STRAY_LETTERS = /[\u0100-\u03ff]/gu;
const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

/** Share of the Polish letters among all: 7-11% in a Polish text, under 1% in one that lost them. */
export const polishShare = (text: string): number => count(text, POLISH_LETTERS) / Math.max(1, count(text, ANY_LETTERS));

/** Whether a page's text layer lost its letters, so the page has to be read from its picture. */
export function lettersLost(page: string): boolean {
  const letters = count(page, ANY_LETTERS);
  if (letters < 300) return false;
  if (count(page, STRAY_LETTERS) - count(page, /[ąćęłńśźż]/giu) > letters * 0.1) return true;
  return polishShare(page) < 0.01 && count(page, POLISH_WORDS) >= 8;
}

const AS_LATIN1: Record<string, string> = { "¹": "ą", "¥": "Ą", "æ": "ć", "Æ": "Ć", "ê": "ę", "Ê": "Ę", "³": "ł", "£": "Ł", "ñ": "ń", "Ñ": "Ń", "œ": "ś", "Œ": "Ś", "Ÿ": "ź", "¿": "ż", "¯": "Ż" };
const SIGN_IN_WORD = /(?<=\p{L})[³¹¿](?=\p{Ll})/gu;

/** Windows-1250 read as Latin-1, put right; a footnote's "¹" after a word or "m³" is no such text. */
export function repairEncoding(text: string): string {
  return count(text, SIGN_IN_WORD) > 5 ? text.replace(/[¹¥æÆêÊ³£ñÑœŒŸ¿¯]/gu, (sign) => AS_LATIN1[sign]!) : text;
}

const PART = 3_000;

/**
 * How much of a held document's text is missing or unreadable, 0 to 1: none or its title alone, the teaser of another
 * document kept in its place ("Czytaj więcej"), passages that lost their letters, a wrong encoding.
 */
export function textDamage(text: string | null, summary: string | null = null): number {
  const body = (text ?? "").trim();
  if (body.length < 40 || (body.length < 2_000 && body.length <= (summary ?? "").length + 60)) return 1;
  if (body.length < 400 && /Czytaj więcej$/iu.test(body)) return 1;
  let parts = 0;
  let lost = 0;
  for (let at = 0; at < body.length; at += PART, parts += 1) if (lettersLost(body.slice(at, at + PART))) lost += 1;
  return Math.max(lost / parts, count(body, SIGN_IN_WORD) > 5 ? 0.5 : 0);
}

type Version = { text: string | null; summary: string | null; modified: string | null };

/**
 * Whether a document's other version (a package's) takes the place of the held one: a whole text for a damaged one, a
 * newer state of the source, a fuller text. A fuller or sound held text never gives way to a poorer one.
 */
export function replacesHeld(held: Version, other: Version): boolean {
  const [was, comes] = [textDamage(held.text, held.summary), textDamage(other.text, other.summary)];
  // Without spaces: two readings of one document break its lines differently.
  const [size, newSize] = [held.text, other.text].map((text) => (text ?? "").replace(/\s+/gu, "").length) as [number, number];
  if (Math.abs(was - comes) > 0.001) return comes < was ? newSize >= size / 2 : false;
  if (held.modified && other.modified && held.modified !== other.modified) return other.modified > held.modified;
  return newSize > size * 1.02;
}
