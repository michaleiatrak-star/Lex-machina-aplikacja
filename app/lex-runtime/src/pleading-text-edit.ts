// Remarks about the language of the letter only ("popraw literówkę: zamiast „pozwny” wpisz „pozwany”").
// As any other remark they sent the pleading back to CP-ATAK and opened every later step (audit 2026-12-22).
// A named replacement is made in the saved draft by the application, as the user's own minor version is;
// other language remarks go to a step that writes the text, no earlier check opens again.

const LANGUAGE =
  /(?<![\p{L}])(?:literów\p{L}*|ortograf\p{L}*|interpunk\p{L}*|gramaty\p{L}*|pisown\p{L}*|stylistyczn\p{L}*|językow\p{L}*|przecin(?:ek|k)\p{L}*|kropk\p{L}*|spacj\p{L}*|formatowani\p{L}*|justowani\p{L}*)(?![\p{L}])/iu;
const COMMAND =
  /(?<![\p{L}])(?:popraw\p{L}*|skoryguj\p{L}*|usuń|zmień|zamień|wstaw|dodaj|dopisz|wpisz|przeredaguj|ujednolić|powinno\s+być|ma\s+być|jest|są|został\p{L}*|brakuje|zabrakło|widzę|znalaz\p{L}*)(?![\p{L}])/iu;
// Adding or removing punctuation is still language.
const PUNCTUATION_EDIT =
  /(?<![\p{L}])(?:dodaj|dopisz|wstaw|usuń|brakuje|zabrakło)\s+(?:\p{L}+\s+){0,2}(?:przecin(?:ek|k)\p{L}*|krop(?:ek|k)\p{L}*|spacj\p{L}*|cudzysł\p{L}*|myślnik\p{L}*)/giu;
// Where the mistake is, not what the letter says.
const PLACE = /(?<![\p{L}])(?:pkt|punk\p{L}*|str|stron\p{L}*|akapi\p{L}*|częś\p{L}*|sekcj\p{L}*|rozdzia\p{L}*|wers\p{L}*|ust|§)\.?\s*\d+/giu;
// The content of the letter: a number, a date, a claim, a legal basis, an argument.
const CONTENT =
  /\d|(?<![\p{L}])(?:dodaj|dopisz|uwzględnij|usuń|pominą?[łe]\p{L}*|przebuduj\p{L}*|wzmocnij|rozwiń|skróć|zarzut\p{L}*|argument\p{L}*|dowod\p{L}*|dowód|kwo(?:t|c)\p{L}*|dat(?:a|y|ę|ą)|dacie|sygnatur\p{L}*|pesel\p{L}*|nip|krs|numer\p{L}*|przepis\p{L}*|podstaw\p{L}*\s+prawn\p{L}*)(?![\p{L}])/iu;

export type TextReplacement = { from: string; to: string };

const Q = "[„”\"«»‘’']";
const QUOTED = `${Q}([^„”"«»\\n]{1,200}?)${Q}`;
const WORD = "([\\p{L}-]{3,60})";
const FORMS: ReadonlyArray<readonly [RegExp, boolean]> = [
  // [the pattern, whether the new text comes second]
  [new RegExp(`${QUOTED}\\s*(?:→|->|=>|na|powinno\\s+być|ma\\s+być|zamień\\s+na|zmień\\s+na|popraw\\s+na)\\s*:?\\s*${QUOTED}`, "giu"), true],
  [new RegExp(`(?:zamiast|jest|napisano)\\s+${QUOTED}\\s*[,;–—-]?\\s*(?:a\\s+)?(?:ma\\s+być|powinno\\s+być|wpisz|daj|napisz)\\s+${QUOTED}`, "giu"), true],
  [new RegExp(`(?:wpisz|napisz|ma\\s+być|powinno\\s+być)\\s+${QUOTED}\\s*,?\\s*(?:zamiast|a\\s+nie|nie)\\s+${QUOTED}`, "giu"), false],
  [new RegExp(`(?:zamiast|jest|napisano)\\s+${WORD}\\s*[,;–—-]?\\s*(?:a\\s+)?(?:ma\\s+być|powinno\\s+być|wpisz)\\s+${WORD}(?!\\s+\\p{L})`, "giu"), true],
  [new RegExp(`(?:literówk\\p{L}*|popraw|zamień|zmień)\\s*:?\\s+(?:sł[oó]w\\p{L}*\\s+)?${WORD}\\s*(?:→|->|=>|\\s(?:na|powinno\\s+być|ma\\s+być))\\s*${WORD}(?!\\s+\\p{L})`, "giu"), true]
];

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

// A spelling change: a letter or two, no number, no abbreviation of an act (k.c. / k.k.), no negation.
function spellingOnly({ from, to }: TextReplacement): boolean {
  if (from === to || !/\p{L}/u.test(from) || /\d/u.test(from + to)) return false;
  if (distance(from, to) > Math.max(2, Math.floor(from.length / 8))) return false;
  const negated = (text: string) => /(?<![\p{L}])(?:nie|bez|ani)(?![\p{L}])/iu.test(text) || /^nie\p{L}/iu.test(text);
  const acts = (text: string) => (text.match(/(?<![\p{L}])(?:\p{Lu}{2,}|(?:\p{L}{1,3}\.\s?){2,})/gu) ?? []).join(" ");
  return negated(from) === negated(to) && acts(from) === acts(to);
}

/** The replacements the message names word for word, both sides without the quotation marks. */
export function namedReplacements(message: string): TextReplacement[] {
  const found: TextReplacement[] = [];
  for (const [pattern, newSecond] of FORMS) {
    for (const match of message.matchAll(pattern)) {
      const [first, second] = [match[1]!.trim(), match[2]!.trim()];
      const item = newSecond ? { from: first, to: second } : { from: second, to: first };
      if (item.from && item.to && !found.some((other) => other.from === item.from)) found.push(item);
    }
    if (found.length) break;
  }
  return found;
}

/** The message is only about the language of the text: nothing it says changes a fact, a claim or a legal basis. */
export function languageRemark(message: string): boolean {
  const text = message.trim();
  if (!text || text.length > 600 || /\?\s*$/u.test(text) || !LANGUAGE.test(text) || !(COMMAND.test(text) || namedReplacements(text).length)) return false;
  const named = namedReplacements(text);
  if (named.some((item) => !spellingOnly(item))) return false;
  let rest = text.replace(PUNCTUATION_EDIT, " ").replace(PLACE, " ");
  for (const { from, to } of named) rest = rest.replaceAll(from, " ").replaceAll(to, " ");
  return !CONTENT.test(rest);
}

/**
 * The draft with the named replacements made (whole words, every occurrence), or null when the message
 * is no language remark, names none, or one of them is not in the draft: then a step does it.
 */
export function replaceInDraft(draft: string, message: string): { text: string; made: Array<TextReplacement & { count: number }> } | null {
  if (!languageRemark(message)) return null;
  const named = namedReplacements(message);
  if (!named.length) return null;
  let text = draft;
  const made: Array<TextReplacement & { count: number }> = [];
  for (const item of named) {
    let count = 0;
    // The word as named and, for a lower-case one, at the start of a sentence.
    const capital = (value: string) => value.charAt(0).toLocaleUpperCase("pl") + value.slice(1);
    for (const [from, to] of new Map([[item.from, item.to], [capital(item.from), capital(item.to)]])) {
      if (from !== item.from && item.from === item.from.toLocaleUpperCase("pl")) continue;
      const escaped = from.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "\\s+");
      text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "gu"), () => {
        count += 1;
        return to;
      });
    }
    if (!count) return null;
    made.push({ ...item, count });
  }
  return { text, made };
}
