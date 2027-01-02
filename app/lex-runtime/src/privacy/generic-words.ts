import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { peselNameKind, peselRegistersAvailable } from "./pesel-names.js";

type GenericWords = {
  generic: ReadonlySet<string>;
  institutions: ReadonlySet<string>;
  partyRoles: ReadonlySet<string>;
  personOnlyTriggers: ReadonlySet<string>;
};

let cached: GenericWords | null = null;

function defaultPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../privacy/generic_words.json");
}

/**
 * Case forms of nouns that head an institution name ("Bank", "Rada", "Skarb")
 * or name a party role ("Najemca"), from app/privacy/generic_words.json (the
 * same list the SGJP recognizer uses).
 */
export function genericWords(file = process.env.LEX_GENERIC_WORDS ?? defaultPath()): GenericWords {
  if (cached) return cached;
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as {
      institutions?: string[];
      partyRoles?: string[];
      personOnlyTriggers?: string[];
    };
    cached = {
      generic: new Set([...(data.institutions ?? []), ...(data.partyRoles ?? [])]),
      institutions: new Set(data.institutions ?? []),
      partyRoles: new Set(data.partyRoles ?? []),
      personOnlyTriggers: new Set(data.personOnlyTriggers ?? [])
    };
  } catch (error) {
    process.stderr.write(
      `LEX_GENERIC_WORDS_UNAVAILABLE:${error instanceof Error ? error.message : String(error)}\n`
    );
    cached = { generic: new Set(), institutions: new Set(), partyRoles: new Set(), personOnlyTriggers: new Set() };
  }
  return cached;
}

const WORD = /[\p{L}]+(?:[-'’][\p{L}]+)*/gu;

// "Tom III" (a commentary's volume) was read as the person Tom of the surname "III", and the surname then
// masked every "III." heading of the pleading (live replica 2026-12-22). Only I, V, X and two signs or more:
// "LI", "DIM" in capitals may be a surname, one letter an initial.
const ROMAN_NUMERAL = /^(?=[IVX]{2,}$)X{0,3}(?:IX|IV|V?I{0,3})$/u;
const UNIT_OF_A_WORK = /^(?:tom(?:u|ie|em|y|ów)?|t|część|części|cz|księg\p{L}*|rozdział\p{L}*|rozdz|dział\p{L}*|tytuł\p{L}*|wydział\p{L}*|klas\p{L}*|etap\p{L}*|grup\p{L}*|zał|załącznik\p{L}*)$/iu;

export function isRomanNumeral(word: string): boolean {
  return ROMAN_NUMERAL.test(word);
}

/** "III", "Tom III", "Część IV": a numeral alone or with a unit of a work, never a person. */
export function isNumberedUnit(value: string): boolean {
  const words = (value.match(WORD) ?? []).filter((word) => !isRomanNumeral(word));
  return words.length < (value.match(WORD) ?? []).length && words.every((word) => UNIT_OF_A_WORK.test(word));
}

/**
 * "### II. Pożyczka ze stycznia": the number of a heading and a common word that is also a surname, not an
 * initial and a surname. Masked, the heading came back as "II. I. Pożyczka" (live lawsuit 2027-01-01).
 * Common: in the list of generic words, or written in this text with a small letter, in any case form.
 */
export function isNumberedHeading(text: string, span: { start: number; value: string }, generic = genericWords().generic): boolean {
  const own = /^(?:([IVX]+)\.\s*)?(\p{Lu}\p{Ll}{3,})$/u.exec(span.value);
  if (!own) return false;
  const line = text.slice(text.lastIndexOf("\n", span.start - 1) + 1, span.start);
  if (!/^[\s#*>„"(]*$/u.test(own[1] ? line.replace(/[IVX]+$/u, "") : line.replace(/[IVX]+\.\s*$/u, ""))) return false;
  if (!own[1] && !/[IVX]+\.\s*$/u.test(line)) return false;
  const word = own[2]!.toLowerCase();
  if (generic.has(word)) return true;
  const stem = word.slice(0, Math.max(4, word.length - 2));
  return new RegExp(`(?<![\\p{L}])${stem}\\p{L}{0,4}(?![\\p{L}])`, "u").test(text);
}

/**
 * "Szkoda nr SPT/2024/90311", a heading "ZGŁOSZENIE SZKODY I DECYZJA": a word this text also writes with a
 * small letter, with its number or in a heading in capitals, and never after a given name or "pan".
 * Trial of 2027-01-02: every "Szkoda" of an insurer's letters was a person.
 */
function isCommonNounHere(text: string, span: { start: number; end: number; value: string }): boolean {
  if (!/^\p{Lu}[\p{L}]{3,}$/u.test(span.value)) return false;
  const numbered = /^\s+(?:nr|numer)\.?\s*:?\s*(?=\S*\d)[\p{Lu}\d]/iu.test(text.slice(span.end, span.end + 40));
  const line = text.slice(text.lastIndexOf("\n", span.start - 1) + 1, (text.indexOf("\n", span.end) + 1 || text.length + 1) - 1);
  const heading = !/\p{Ll}/u.test(line) && (line.match(/\p{L}{2,}/gu) ?? []).length >= 2;
  // "Pozwana nie zapłaciła. Pożyczka ...": the capital of a sentence's first word, when the text has the word with
  // a small letter twice or more.
  const opens = /(?:^|[.!?:|*#>•–-]|\d\.)[\s*"„]*$/u.test(text.slice(Math.max(0, span.start - 8), span.start)) && !/\p{Lu}\.\s*$/u.test(text.slice(Math.max(0, span.start - 4), span.start));
  if (!numbered && !heading && !opens) return false;
  const stem = span.value.toLocaleLowerCase("pl").replace(/[aeiouyąęó]$/u, "");
  const ending = "(?:a|y|i|ie|zie|ę|ą|o|u|em|om|ami|ach)?(?![\\p{L}])";
  const capital = `${stem[0]!.toLocaleUpperCase("pl")}${stem.slice(1)}`;
  if ((text.match(new RegExp(`(?<![\\p{L}])${stem}${ending}`, "gu")) ?? []).length < (numbered || heading ? 1 : 2)) return false;
  const named = new RegExp(`(\\p{Lu}\\p{Ll}+|\\p{Lu}\\.|(?<!\\p{L})(?:p\\.|pan\\p{L}{0,2}))[^\\S\\n]+${capital}${ending}`, "gu");
  // "V. Szkoda" opening a line is a numbered heading, not an initial.
  const numeral = (match: RegExpMatchArray) => /^[IVX]\.$/u.test(match[1]!) && /(?:^|[\n|])[\s*#>IVX-]*$/u.test(text.slice(Math.max(0, match.index! - 10), match.index!));
  return ![...text.matchAll(named)].some((match) => !numeral(match) && (!/^\p{Lu}\p{Ll}/u.test(match[1]!) || !peselRegistersAvailable() || peselNameKind(match[1]!).given));
}

/**
 * "Towarzystwo Ubezpieczeń S.A.⏎Szkoda nr ...", "... S.A.⏎Szczecin, piątek 10 stycznia": the legal form of the
 * line above is not a person's two initials. The word below alone, or null for a thing with its number and for
 * the place of a date line (trial of 2027-01-02).
 */
export function belowLegalForm<T extends { start: number; end: number; value: string }>(text: string, span: T): T | null {
  const form = /^S\.\s?A\.\s*\n\s*/u.exec(span.value)?.[0];
  if (!form || !/\p{L}[”"]?[^\S\n]+$/u.test(text.slice(Math.max(0, span.start - 4), span.start))) return span;
  const rest = { ...span, start: span.start + form.length, value: span.value.slice(form.length) };
  const alone = !/\s/u.test(rest.value.trim());
  const after = text.slice(span.end, span.end + 30);
  return alone && (/^\s*,\s+(?:dnia\s+|\p{Ll}+\s+)?\d{1,2}[.\s]/u.test(after) || /^\s+(?:nr|numer)\.?\s*:?\s*\S*\d/iu.test(after)) ? null : rest;
}

/** "E. Logika" under "D. Prawo": a letter of a list, not an initial. */
function isLetteredHeading(text: string, span: { start: number; value: string }): boolean {
  const letter = /^([B-Z])\.\s+\p{Lu}\p{Ll}+$/u.exec(span.value)?.[1];
  if (!letter || !/(?:^|[\n|])[\s*#>-]*$/u.test(text.slice(Math.max(0, span.start - 8), span.start))) return false;
  const previous = String.fromCharCode(letter.charCodeAt(0) - 1);
  return new RegExp(`(?:^|[\\n|])[ \\t*#>-]*${previous}\\.[ \\t]+\\p{Lu}`, "u").test(text.slice(0, span.start));
}

/**
 * A detected "person" that starts with an institution noun ("Bank", "Bank
 * Pekao", "Rada Gminy") is not a person, unless a person-only word stands
 * right before it ("pani Rada"): null. A leading party role ("Najemca Jan
 * Kowalski") is cut off: the span of the name. Otherwise the span unchanged.
 */
export function personPart<T extends { start: number; end: number; value: string }>(text: string, span: T): T | null {
  // "Dz." is no initial: the journal's name taken for a person once was masked in every publication of the letter.
  if (/^\(?Dz\.?\s*U(?:rz)?\.?$/u.test(span.value.trim()) || (/^M\.\s*P\.?$/u.test(span.value.trim()) && /^\s*(?:z\s*(?:\d{4}|dnia)|\d{4}|Nr|poz)/iu.test(text.slice(span.end, span.end + 12)))) return null;
  if (isNumberedUnit(span.value) || /^(?:S\.\s?A|S\.\s?K\.\s?A|P\.\s?S\.\s?A)\.?$/u.test(span.value.trim()) || isLetteredHeading(text, span)) return null;
  const words = genericWords();
  const tokens = [...span.value.matchAll(WORD)];
  const first = tokens[0]?.[0]?.toLowerCase();
  if (!first) return span;
  const before = text.slice(Math.max(0, span.start - 40), span.start).match(WORD);
  const previous = before?.[before.length - 1]?.toLowerCase();
  if (previous && words.personOnlyTriggers.has(previous)) return span;
  if (isNumberedHeading(text, span, words.generic) || isCommonNounHere(text, span)) return null;
  // "M. Kozłowska", "S. Nowak": a capital with a dot before a name is an initial, not
  // "m." (miasto) or a role abbreviation.
  if (/^\p{Lu}\.\s*\p{Lu}/u.test(span.value)) return span;
  if (words.institutions.has(first)) return null;
  let index = 0;
  while (index < tokens.length && words.partyRoles.has(tokens[index]![0].toLowerCase())) index += 1;
  if (index === 0) return span;
  if (index === tokens.length) return null;
  const offset = tokens[index]!.index!;
  return { ...span, start: span.start + offset, value: span.value.slice(offset) };
}

/** A span a local model should confirm from its sentence. */
export function isAmbiguousPerson(span: { value: string; ambiguous?: boolean }): boolean {
  if (span.ambiguous) return true;
  const words = span.value.match(WORD) ?? [];
  return words.length <= 1 || words.some((word) => genericWords().generic.has(word.toLowerCase()));
}

/** The sentence around a span, with the span marked by ⟦ ⟧ (at most ~400 characters). */
export function sentenceAround(text: string, span: { start: number; end: number }): string {
  let start = span.start;
  while (start > 0 && span.start - start < 250 && !/[.!?\n]/.test(text[start - 1]!)) start -= 1;
  let end = span.end;
  while (end < text.length && end - span.end < 250 && !/[.!?\n]/.test(text[end]!)) end += 1;
  if (end < text.length && /[.!?]/.test(text[end]!)) end += 1;
  return (
    text.slice(start, span.start) + "⟦" + text.slice(span.start, span.end) + "⟧" + text.slice(span.end, end)
  )
    .replace(/\s+/g, " ")
    .trim();
}
