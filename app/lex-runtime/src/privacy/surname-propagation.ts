// A person found once by full name is protected in the other ways documents name them: the
// surname alone in any case ("Nowakowi", "Pan Wilk") and the surname first ("WILK JAN",
// "Kowalski Jan" in lists) — with the full name's token, so the model sees one person.
// Guards for the quality of the result: a surname two persons of the case share is not
// given to either; at the start of a sentence or in capitals the word may be a common noun
// ("Wilk zaatakował owce"): masked (privacy first) and marked ambiguous, so the local AI can
// suggest and the preview lets the user unmask it with one click.

import { isNumberedUnit } from "./generic-words.js";
import { samePerson } from "./person-identity.js";
import type { PersonEntity } from "./person-morphology.js";

export type SurnameMention = { start: number; end: number; value: string; entity: PersonEntity; ambiguous?: true };

// Words before a surname that make it a person: honorifics, roles of the proceedings, titles.
const PERSON_CONTEXT = new Set([
  "pan", "pana", "panu", "panem", "panie", "pani", "panią", "panią", "państwo", "państwa",
  "pozwany", "pozwanego", "pozwanemu", "pozwanym", "pozwana", "pozwanej", "pozwaną",
  "powód", "powoda", "powodowi", "powodem", "powódka", "powódki", "powódce", "powódką",
  "świadek", "świadka", "świadkowi", "świadkiem", "wnioskodawca", "wnioskodawcy", "wnioskodawczyni",
  "uczestnik", "uczestnika", "uczestniczka", "dłużnik", "dłużnika", "wierzyciel", "wierzyciela",
  "oskarżony", "oskarżonego", "oskarżona", "pokrzywdzony", "pokrzywdzonego", "pokrzywdzona",
  "adw", "r.pr", "mec", "dr", "prof", "inż", "mgr", "sędzia", "sędziego", "biegły", "biegłego", "obrońca", "pełnomocnik"
]);

function words(text: string): string[] {
  return text.trim().split(/\s+/u).filter(Boolean);
}

/** Full-name persons (one person, not a firm, at least a given name and a surname). */
function persons(entities: Iterable<PersonEntity>): PersonEntity[] {
  const seen = new Map<string, PersonEntity>();
  for (const entity of entities) {
    if (entity.type === "organization" || entity.number === "pl") continue;
    if (words(entity.canonical).length < 2) continue;
    // A case key made before 2026-12-22 may hold "Tom III" as a person: "III" is no surname.
    if (isNumberedUnit(entity.canonical)) continue;
    seen.set(entity.canonical.toLocaleLowerCase("pl"), entity);
  }
  return [...seen.values()];
}

/**
 * An oblique mention read as a person of its own ("Bogumiła Zgrzytuka" read as a woman's name,
 * while it is the genitive of "Bogumił Zgrzytuk"; "Minho Kima" of "Minho Kim") is the same
 * person, not a second owner of the surname: it would make every lone surname ambiguous and leave
 * it under its own token. Readings joined by samePerson (person-identity.ts, which keeps "Jan Nowak"
 * and "Jana Nowak" apart); the first reading of a group stands for it.
 */
function readingsJoined(people: PersonEntity[]): Array<{ person: PersonEntity; forms: string[] }> {
  const head = new Map<PersonEntity, PersonEntity>(people.map((person) => [person, person]));
  const find = (person: PersonEntity): PersonEntity => {
    let root = person;
    while (head.get(root) !== root) root = head.get(root)!;
    return root;
  };
  people.forEach((reading, index) => {
    for (const person of people.slice(0, index)) {
      if (samePerson(reading.canonical, reading, [person]) || samePerson(person.canonical, person, [reading])) {
        const [a, b] = [find(person), find(reading)];
        if (a !== b) head.set(people.indexOf(a) < people.indexOf(b) ? b : a, people.indexOf(a) < people.indexOf(b) ? a : b);
      }
    }
  });
  return people.filter((person) => find(person) === person).map((root) => ({
    person: root,
    forms: people.filter((person) => find(person) === root).flatMap((person) => Object.values(person.forms).map((form) => form.text))
  }));
}

function sentenceStart(text: string, at: number): boolean {
  const before = text.slice(Math.max(0, at - 40), at).replace(/\s+$/u, "");
  return before === "" || /[.!?:;\n–—-]$/u.test(before) || /\n\s*$/u.test(text.slice(Math.max(0, at - 40), at));
}

function previousWord(text: string, at: number): string {
  return (/([\p{L}.]+)\.?\s+$/u.exec(text.slice(Math.max(0, at - 30), at))?.[1] ?? "").replace(/\.$/u, "").toLocaleLowerCase("pl");
}

/** Mentions of known persons by surname alone or surname first, not yet covered. */
export function surnameMentions(
  text: string,
  entities: Iterable<PersonEntity>,
  taken: (start: number, end: number) => boolean
): SurnameMention[] {
  const people = readingsJoined(persons(entities));
  // Surname form -> the persons who have it (unique ones only are used).
  const owners = new Map<string, Set<PersonEntity>>();
  const reversed = new Map<string, PersonEntity>();
  // The person's given names as written before the surname, lower case ("rafał", "rafałem").
  const given = new Map<PersonEntity, Set<string>>();
  // The surname as written ("Al-Rashid", "Van Thanh"): its capitals are not only the first letter.
  const written = new Map<string, string>();
  for (const { person, forms } of people) {
    for (const form of forms) {
      const parts = words(form);
      if (parts.length < 2) continue;
      const surname = parts.at(-1)!;
      if (surname.length < 3) continue;
      const key = surname.toLocaleLowerCase("pl");
      owners.set(key, (owners.get(key) ?? new Set()).add(person));
      written.set(key, surname);
      reversed.set(`${surname} ${parts.slice(0, -1).join(" ")}`, person);
      given.set(person, (given.get(person) ?? new Set()).add(parts.slice(0, -1).join(" ").toLocaleLowerCase("pl")));
    }
  }
  const mentions: SurnameMention[] = [];
  const mentioned = new Uint8Array(text.length + 1);
  const free = (start: number, end: number) => {
    for (let at = start; at < end; at += 1) if (mentioned[at]) return false;
    return true;
  };
  const add = (start: number, end: number, entity: PersonEntity, ambiguous: boolean) => {
    if (!free(start, end) || taken(start, end)) return;
    mentioned.fill(1, start, end);
    mentions.push({ start, end, value: text.slice(start, end), entity, ...(ambiguous ? { ambiguous: true as const } : {}) });
  };
  // The given name before the surname belongs to the mention ("Kawiarnia Ziarnko Rafał Gutek"): left
  // in clear, it would stand twice after restoring, as the token gives back the full name.
  const withGivenName = (at: number, person: PersonEntity): number => {
    for (const name of given.get(person) ?? []) {
      const before = /[^\S\n]+$/u.exec(text.slice(Math.max(0, at - 10), at));
      if (!before) return at;
      const start = at - before[0].length - name.length;
      if (start < 0 || text.slice(start, start + name.length).toLocaleLowerCase("pl") !== name) continue;
      if (/[\p{L}\p{N}-]/u.test(text.charAt(start - 1)) || !/\p{Lu}/u.test(text.charAt(start))) continue;
      if (free(start, at) && !taken(start, at)) return start;
    }
    return at;
  };
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Surname first: "Wilk Jan", "WILK JAN" — the whole order is the person.
  for (const [form, person] of reversed) {
    for (const variant of new Set([form, form.toLocaleUpperCase("pl")])) {
      if (!text.includes(variant)) continue;
      for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escape(variant)}(?![\\p{L}\\p{N}])`, "gu"))) {
        add(match.index!, match.index! + match[0].length, person, false);
      }
    }
  }
  // Surname alone, with a capital (or in capitals, as in a heading).
  for (const [key, set] of owners) {
    if (set.size !== 1) continue;
    const person = [...set][0]!;
    const capital = written.get(key) ?? key.charAt(0).toLocaleUpperCase("pl") + key.slice(1);
    const upper = key.toLocaleUpperCase("pl");
    if (!text.includes(capital) && !text.includes(upper)) continue;
    for (const match of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}-])(?:${escape(capital)}|${escape(upper)})(?![\\p{L}\\p{N}-])`, "gu"))) {
      const at = match.index!;
      const start = withGivenName(at, person);
      if (start < at) {
        add(start, at + match[0].length, person, false);
        continue;
      }
      const certain = PERSON_CONTEXT.has(previousWord(text, at)) || (match[0] === capital && !sentenceStart(text, at));
      add(at, at + match[0].length, person, !certain);
    }
  }
  return mentions.sort((a, b) => a.start - b.start);
}
