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
