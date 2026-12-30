// "Popraw pozew", "uzupełnij dane", "uzupełnij braki" with no file sent: which document of the case is
// meant (user, 2026-12-29). Without it the model got at most a few passages of the letter, or nothing,
// and wrote a new one or asked for a text the case already holds.
import { asksToEdit, completesDocument, editedDocumentSkill, genericEdit, skillOfKind } from "./document-edit.js";
import { answerDocumentMarkup } from "./answer-document.js";
import type { DocumentKind } from "./document-kind.js";

export type EditCandidate = {
  id: string;
  source: "FILE" | "GENERATED";
  filename: string;
  at: string;
  // Empty places left in it to fill ("PESEL: ……", "[UZUPEŁNIJ: …]").
  gaps?: boolean;
  kind: Pick<DocumentKind, "kind" | "label" | "category" | "evidence">;
};

const MAX_TARGETS = 3;
const FROM_FILES = /(?<![\p{L}])(?:z|w|do)\s+akt(?:ach)?(?![\p{L}])|(?<![\p{L}])(?:dodan|wgran|za[lł][aą]czon|do[lł][aą]czon|przes[lł]an)\p{L}*/iu;
const GENERATED = /(?<![\p{L}])(?:wygenerowan|sporz[aą]dzon|przygotowan|utworzon)\p{L}*/iu;

// The word of the message for each kind; the narrower kinds of one skill are told apart by it.
const KIND_WORDS: ReadonlyArray<[kinds: string, pattern: RegExp]> = [
  ["ODPOWIEDZ_NA_POZEW", /odpowied\p{L}*\s+na\s+poz/iu],
  ["ODPOWIEDZ_NA_SRODEK", /odpowied\p{L}*\s+na\s+(?:apel|za[zż]al|skarg|sprzeciw|zarzut|odwo)/iu],
  ["POZEW", /(?<![\p{L}])poz(?:ew|w)/iu],
  ["APELACJA", /(?<![\p{L}])apelacj/iu],
  ["ZAZALENIE", /(?<![\p{L}])za[zż]aleni/iu],
  ["SPRZECIW", /(?<![\p{L}])(?:sprzeciw|zarzut\p{L}*\s+od)/iu],
  ["SKARGA", /(?<![\p{L}])skar(?:g|dz)/iu],
  ["WNIOSEK", /(?<![\p{L}])wnios/iu],
  ["ZAWIADOMIENIE", /(?<![\p{L}])zawiadomieni/iu],
  ["WEZWANIE", /(?<![\p{L}])wezwani/iu],
  ["REKLAMACJA", /(?<![\p{L}])reklamacj/iu],
  ["ANEKS", /(?<![\p{L}])aneks/iu],
  ["REGULAMIN", /(?<![\p{L}])regulamin/iu],
  ["PELNOMOCNICTWO", /(?<![\p{L}])pe[lł]nomocnictw/iu],
  ["POROZUMIENIE", /(?<![\p{L}])(?:porozumieni|ugod)/iu],
  ["STATUT", /(?<![\p{L}])statu(?:t|cie)/iu],
  ["UCHWALA_SPOLKI", /(?<![\p{L}])uchwa[lł]/iu],
  ["POLITYKA_RODO", /(?<![\p{L}])polityk/iu],
  ["OFERTA", /(?<![\p{L}])ofert/iu],
  ["UMOWA", /(?<![\p{L}])(?:um[oó]w|umow|kontrakt)/iu]
];

/** Places left to fill; a dotted line alone (a signature) is none. */
export const hasGaps = (text: string): boolean =>
  text.split("\n").some((line) => /\[(?:uzupe[lł]ni|do\s+uzupe[lł]nieni|wpisa[cć]|\.{3}|…)|⬛|⟦|(?:…{2,}|\.{5,}|_{4,})/iu.test(line) && /\p{L}{3}/u.test(line.replace(/\(?\s*podpis\p{L}*\s*\)?/giu, "")));

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ł/gu, "l");

/** The message asks to change or complete a document that did not come with it. */
export function wantsStoredDocument(message: string): boolean {
  if (!asksToEdit(message) && !completesDocument(message)) return false;
  return editedDocumentSkill(message) !== null && (editedDocumentSkill(message) !== undefined || genericEdit(message));
}

/** The user points at the files of the case, not at the letter of the conversation. */
export const pointsAtFiles = (message: string): boolean => FROM_FILES.test(message);

/** The last letter or contract the assistant wrote in this conversation; null when it wrote none. */
export function conversationDocument(thread: string): string | null {
  const answers = thread.split(/\n\n(?=Użytkownik: |Asystent: )/u).filter((part) => part.startsWith("Asystent: ")).map((part) => part.slice("Asystent: ".length)).reverse();
  for (const answer of answers) {
    const document = answerDocumentMarkup(answer);
    if (document?.letter) return document.markup;
  }
  return null;
}

/** The documents the message may mean, newest first; more than one when it does not tell them apart. */
export function editTargets(message: string, candidates: readonly EditCandidate[]): { targets: EditCandidate[]; others: number } {
  const none = { targets: [], others: 0 };
  if (!wantsStoredDocument(message)) return none;
  const newest = [...candidates].sort((a, b) => b.at.localeCompare(a.at));
  const said = ` ${fold(message)} `;
  const pick = (list: EditCandidate[]) => ({ targets: list.slice(0, MAX_TARGETS), others: Math.max(0, list.length - MAX_TARGETS) });
  const byName = newest.filter((item) => {
    const stem = fold(item.filename.replace(/\.[a-z0-9]{2,5}$/iu, ""));
    return said.includes(fold(item.filename)) || (/[\d_-]/u.test(stem) && stem.length >= 5 && said.includes(` ${stem} `));
  });
  if (byName.length) return pick(byName);

  const fromFiles = FROM_FILES.test(message);
  const place = newest.filter((item) => (fromFiles ? item.source === "FILE" : !GENERATED.test(message) || item.source === "GENERATED"));
  const skill = editedDocumentSkill(message);
  let fitting = place.filter((item) => (skill ? skillOfKind(item.kind) === skill : skillOfKind(item.kind) !== null));
  if (skill) {
    const kinds = KIND_WORDS.filter(([, pattern]) => pattern.test(message)).map(([kind]) => kind);
    // "Odpowiedź na pozew" names both; the narrower one is meant.
    const wanted = kinds.some((kind) => kind.startsWith("ODPOWIEDZ")) ? kinds.filter((kind) => kind.startsWith("ODPOWIEDZ")) : kinds;
    const exact = place.filter((item) => wanted.includes(item.kind.kind));
    if (exact.length) fitting = exact;
    else if (wanted.length) return none;
  }
  // Asked to fill in, with no document named: the one that has something to fill.
  if (!skill && completesDocument(message) && fitting.some((item) => item.gaps)) fitting = fitting.filter((item) => item.gaps);
  // Of the application's own files the newest version of each kind.
  const seen = new Set<string>();
  return pick(fitting.filter((item) => item.source === "FILE" || (!seen.has(item.kind.kind) && Boolean(seen.add(item.kind.kind)))));
}

/** What the model is told when it changes a document it holds. */
export function editInstructions(options: { targets: number; completing: boolean }): string {
  return [
    "# ZMIANA ISTNIEJĄCEGO PISMA (aplikacja)",
    options.targets > 1
      ? `Do prośby pasuje kilka dokumentów (${options.targets}). Jeżeli z wiadomości i treści nie wynika, który zmienić, zapytaj o to jednym pytaniem i nie zgaduj.`
      : options.targets === 1
        ? "Pełny tekst dokumentu do zmiany jest w materiałach tej wiadomości. To dokument użytkownika do poprawienia, nie pismo przeciwnika do oceny."
        : "Zmieniasz ostatnią wersję pisma z tej rozmowy.",
    "- Zwróć cały dokument po zmianie, nie sam fragment ani opis. Czego prośba nie dotyczy, zostaje bez zmian: wnioski, twierdzenia, dowody, daty, kwoty, podstawy prawne, załączniki.",
    options.completing
      ? "- Ustal, czego brakuje: puste pola, znaczniki do uzupełnienia, dane i elementy wymagane dla tego rodzaju pisma. Każdego braku szukaj w wiadomości i w aktach sprawy (narzędzia akt), zanim uznasz, że danych nie ma."
      : "- Dane potrzebne do zmiany bierz z wiadomości i z akt sprawy.",
    "- Danych, których nigdzie nie ma, nie wymyślaj: zostaw w ich miejscu pole ⬛ [UZUPEŁNIJ: co]. Nie usuwaj pola przez zmianę zdania tak, żeby danej już nie wymagało (np. „mój rachunek, z którego wpłacono” zamiast numeru).",
    "- Pod dokumentem podaj krótko: co zmieniono (z jakiego dokumentu dane) i czego jeszcze brakuje."
  ].join("\n");
}
