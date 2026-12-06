import { genericWords } from "./generic-words.js";
import { peselNameKind } from "./pesel-names.js";
import type { PiiSpan } from "./pseudonymizer.js";

/**
 * Letters set apart by spaces, as in a letterhead or after OCR: "M I C H A Ł W I A T R A K"
 * (user 2026-12-01: the author's name stayed in clear in a header). Detection only: the text
 * given to the model keeps its form, the whole run becomes one PERSON span. A run counts as a
 * person when it splits into a given name and a surname of the PESEL registers (in either
 * order), or is one surname that is no common word. Headings ("U Z A S A D N I E N I E",
 * "W Y R O K") stay untouched: legal utility needs them.
 */
const RUN = /(?<![\p{L}\p{N}])\p{L}(?:[  ]{1,3}\p{L}){3,}(?![\p{L}\p{N}])/gu;

export function detectSpacedNames(text: string): PiiSpan[] {
  const spans: PiiSpan[] = [];
  for (const match of text.matchAll(RUN)) {
    const run = match[0];
    const letters = run.replace(/[  ]/gu, "");
    // Mostly capitals: a spaced word in running lower-case text is rare and no letterhead.
    if (letters.length < 5 || letters.replace(/\P{Lu}/gu, "").length < letters.length * 0.8) continue;
    // Wider gaps mark word boundaries when the run has them ("J A N   K O W A L S K I").
    const groups = run.split(/[  ]{2,}/u).map((group) => group.replace(/[  ]/gu, "")).filter(Boolean);
    const person = groups.length >= 2 ? groupsArePerson(groups) : oneWordIsPerson(letters);
    if (!person) continue;
    spans.push({
      start: match.index!,
      end: match.index! + run.length,
      kind: "PERSON",
      value: run,
      confidence: person === "SURE" ? 0.9 : 0.6,
      source: "AUTO",
      ...(person === "UNSURE" ? { uncertain: "rozstrzelony zapis: samo nazwisko, sprawdź" } : {})
    });
  }
  return spans;
}

// Spaced headings of court and office papers: never a person, whatever the registers say.
const HEADINGS = new Set(("wyrok postanowienie uzasadnienie protokol protokół zarzadzenie zarządzenie odwolanie odwołanie apelacja pozew " +
  "wniosek zazalenie zażalenie skarga pelnomocnictwo pełnomocnictwo oswiadczenie oświadczenie wezwanie sentencja orzeczenie uchwala uchwała " +
  "decyzja odpis notatka pismo zawiadomienie odpowiedz odpowiedź sprzeciw zarzuty umowa aneks faktura rachunek pouczenie opinia " +
  "zaswiadczenie zaświadczenie zalacznik załącznik zalaczniki załączniki wezwanie nakaz zapłaty zaplaty ugoda imieniem rzeczypospolitej polskiej").split(" "));

function common(word: string): boolean {
  const low = word.toLocaleLowerCase("pl");
  return HEADINGS.has(low) || genericWords().generic.has(low);
}

function groupsArePerson(groups: string[]): "SURE" | null {
  const kinds = groups.map((group) => peselNameKind(group));
  const given = kinds.some((kind) => kind.given);
  const surname = kinds.some((kind, index) => kind.surname && !kind.given && !common(groups[index]!));
  return given && surname ? "SURE" : null;
}

function oneWordIsPerson(letters: string): "SURE" | "UNSURE" | null {
  // Given name + surname without a visible gap: every split point.
  for (let cut = 3; cut <= letters.length - 3; cut += 1) {
    const first = letters.slice(0, cut), second = letters.slice(cut);
    const a = peselNameKind(first), b = peselNameKind(second);
    if ((a.given && b.surname && !b.given && !common(second)) || (b.given && a.surname && !a.given && !common(first))) return "SURE";
  }
  const kind = peselNameKind(letters);
  return letters.length >= 5 && kind.surname && !kind.given && !common(letters) ? "UNSURE" : null;
}
