import { nameStem, transliterated } from "./identity-legend.js";
import { peselGivenNameAsIs } from "./pesel-names.js";
import type { PersonEntity } from "./person-morphology.js";

// The same person written another way in one document: by OCR (a mark lost, a space lost, a
// letter misread) or by the writer (a given name inflected, the surname not: "Panem Michałem
// Kowalczyk"). The morphology reads each spelling as its own person; the model would then see
// several persons where the case has one.

/** Letters only, without marks or case: "MICHAŁ KOWALCZYK", "Michal  Kowalczyk" -> "michalkowalczyk". */
const looseSeen = new Map<string, string>();
function loose(text: string): string {
  // The same names are compared for every mention: each spelling is folded once.
  const seen = looseSeen.get(text);
  if (seen !== undefined) return seen;
  const folded = text
    .replace(/ł/gu, "l")
    .replace(/Ł/gu, "L")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pl")
    .replace(/[^\p{L}]/gu, "");
  if (looseSeen.size >= 20_000) looseSeen.clear();
  looseSeen.set(text, folded);
  return folded;
}

const words = (text: string) => text.split(/\s+/u).filter(Boolean);

// Case endings of a name declined after the Polish pattern (nouns and -ski adjectives).
const CASE_ENDINGS = new Set(["a", "u", "owi", "em", "iem", "ie", "y", "i", "e", "ę", "ą", "ej", "ego", "emu", "m", "o"]);

/**
 * How word b is a case form of word a: "same", "one" (a + ending: kim -> kima, kimowi),
 * "both" (a common stem of 3+ letters, an ending on each side: minho / minha) or null.
 */
function caseRelation(a: string, b: string): "same" | "one" | "both" | null {
  if (a === b) return "same";
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 3 && long.startsWith(short) && CASE_ENDINGS.has(long.slice(short.length))) return "one";
  for (let cut = 1; cut <= 3; cut += 1) {
    const stem = a.slice(0, a.length - cut);
    if (stem.length >= 3 && b.startsWith(stem) && CASE_ENDINGS.has(a.slice(stem.length)) && CASE_ENDINGS.has(b.slice(stem.length))) return "both";
  }
  return null;
}

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[b.length]!;
}

/**
 * "Jan Nowak" and "Jana Nowak" (a woman, her surname undeclined; X P 19/26 test 2026-12-15):
 * the surname as written, the given name another given name of the PESEL register as written.
 * Two persons, not a case form ("Jana" is the genitive of Jan only beside "Nowaka").
 */
export function anotherGivenName(value: string, person: PersonEntity): boolean {
  const mine = words(value);
  const theirs = words(person.canonical);
  if (mine.length !== theirs.length || mine.length < 2) return false;
  if (loose(mine.at(-1)!) !== loose(theirs.at(-1)!)) return false;
  return mine.slice(0, -1).some((word, place) =>
    loose(word) !== loose(theirs[place]!) && peselGivenNameAsIs(word) && peselGivenNameAsIs(theirs[place]!));
}

/**
 * The known person a mention is, or null: the same letters (marks, case and spaces aside);
 * every word a case form of the person's word in its place ("Michałem" of Michał,
 * "Kowalczyk" of Kowalczyk; "Michalina" is no form of Michał); one letter off in a long name,
 * marked for the user to confirm.
 */
export function samePerson(
  value: string,
  own: PersonEntity | undefined,
  known: PersonEntity[]
): { entity: PersonEntity; uncertain?: string } | null {
  const surface = loose(value);
  if (surface.length < 6 && !/^\p{L}\.\s*\p{L}{3,}$/u.test(value.trim())) return null;
  const parts = words(value).map(loose);
  for (const person of known) {
    if (person === own || person.type === "organization") continue;
    const forms = Object.values(person.forms).map((form) => form.text);
    if (forms.some((form) => loose(form) === surface)) return { entity: person };
    // Word by word: each word of the mention is a form of the person's word in that place.
    const byPlace: Array<Set<string>> = [];
    for (const form of forms) {
      const formWords = words(form).map(loose);
      if (formWords.length !== parts.length) continue;
      formWords.forEach((word, place) => (byPlace[place] ??= new Set()).add(word));
    }
    if (parts.length >= 2 && byPlace.length === parts.length && parts.every((word, place) => byPlace[place]!.has(word)) &&
        !anotherGivenName(value, person)) {
      return { entity: person };
    }
  }
  // Another spelling of one person (2026-11-22: "Jurij Kast" and "Yurii Kast" in the protocols of
  // one witness): a given name in another transliteration of the Cyrillic, or its initial ("J. Kast"),
  // with the same surname in any case form. Only when one known person bears that surname: two
  // persons of one surname stay apart, for the user to decide in the preview.
  if (parts.length === 2) {
    const [given, surname] = parts as [string, string];
    const bearers = known.filter((person) => {
      if (person === own || person.type === "organization") return false;
      const named = words(person.canonical).map(loose);
      return named.length === 2 && nameStem(named[1]!) === nameStem(surname);
    });
    if (bearers.length === 1) {
      const theirs = transliterated(nameStem(loose(words(bearers[0]!.canonical)[0]!)));
      const mine = transliterated(nameStem(given));
      if (mine === theirs || (given.length === 1 && theirs.startsWith(transliterated(given)))) return { entity: bearers[0]! };
    }
  }
  // A foreign name the morphology does not decline (2026-12-15 test on PESEL, TERYT and foreign
  // names: "Minho Kim" / "Minho Kima" / "Minho Kimowi", "Jasurbek Tursunaliev" /
  // "Jasurbeka Tursunalieva"): every word the person's word with a case ending, also a short stem.
  // Both words declined alike: the same person. Only one declined ("Oleny Bondarenko") or endings on
  // both sides ("Minho" / "Minha"): joined, but marked for the user ("Jan Nowak" / "Jana Nowak").
  if (parts.length >= 2) {
    for (const person of known) {
      if (person === own || person.type === "organization") continue;
      const theirs = words(person.canonical).map(loose);
      if (theirs.length !== parts.length) continue;
      const relations = parts.map((word, place) => caseRelation(theirs[place]!, word));
      if (relations.some((relation) => relation === null) || relations.at(-1) === "both") continue;
      if (relations.every((relation) => relation === "same")) return { entity: person };
      if (anotherGivenName(value, person)) continue;
      const certain = relations.every((relation) => relation === "one");
      return certain ? { entity: person } : { entity: person, uncertain: `inna forma odmiany? Ta sama osoba co ${person.canonical}` };
    }
  }
  // OCR: one letter off in a long name, the same number of words.
  if (surface.length >= 12) {
    for (const person of known) {
      if (person === own || person.type === "organization") continue;
      const canonical = loose(person.canonical);
      if (words(person.canonical).length === parts.length && distance(surface, canonical) === 1) {
        // "Maria Koroleva" beside "Marii Koroleva" in a digital text is a case form, not OCR
        // (X P 19/26 test, 2026-12-15): the same stems name the form, the user still decides.
        const theirs = words(person.canonical).map(loose);
        const inflected = parts.every((word, place) => nameStem(word) === nameStem(theirs[place]!));
        return {
          entity: person,
          uncertain: inflected
            ? `inna forma odmiany? Ta sama osoba co ${person.canonical}`
            : `odczyt zniekształcony przez OCR? Ta sama osoba co ${person.canonical}`
        };
      }
    }
  }
  return null;
}
