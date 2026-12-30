// Requests to edit, correct, change, rebuild or extend a document ("popraw pozew", "dodaj do umowy
// karę umowną", "skróć reklamację") -> the skill that holds that document (user, 2026-12-24). The
// document named decides, not the substance added to it: "dodaj do pozwu wniosek o przesłuchanie
// świadka" is work on the pozew, not questions to a witness.

const L = "(?<![\\p{L}])";
const EDIT_VERB =
  "(?:popraw(?!n)\\p{L}*|skoryguj\\p{L}*|skorygowa\\p{L}*|zmie[nń]|zmie[nń]ci\\p{L}*|zmieni[cć]|przebuduj\\p{L}*|przebudowa\\p{L}*|przeredaguj\\p{L}*|przeredagowa\\p{L}*|zredaguj\\p{L}*|zredagowa\\p{L}*|" +
  "przer[oó]b\\p{L}*|przerobi[cć]|przepisz\\p{L}*|przepisa[cć]|przeformu[lł]\\p{L}*|dodaj\\p{L}*|doda[cć]|dopisz\\p{L}*|dopisa[cć]|do[lł][oó][zż]\\p{L}*|wstaw\\p{L}*|uzupe[lł]ni[jć]\\p{L}*|usu[nń]\\p{L}*|skre[sś]l\\p{L}*|wykre[sś]l\\p{L}*|" +
  "skr[oó][cć]|skr[oó]ci[cć]|rozbuduj\\p{L}*|rozbudowa[cć]|rozwi[nń]|rozwin[aą][cć]|rozszerz\\p{L}*|zaktualizuj\\p{L}*|zaktualizowa[cć]|dostosuj\\p{L}*|dostosowa[cć]|napraw\\p{L}*|upro[sś][cć]\\p{L}*|z[lł]agod[zź]\\p{L}*|zaostrz\\p{L}*|doprecyzuj\\p{L}*|zast[aą]p\\p{L}*)";
// The verbs' nouns are no request: "z żądaniem naprawy", "o usunięcie wady" (live 2026-12-30: a complaint taken for an edit).
const NOT_A_NOUN = "(?!(?:na|po)praw(?:a|y|[eę]|ie|[aą])(?![\\p{L}]))(?!\\p{L}+(?:ni|[eę]ci)(?:e|a|u|em)(?![\\p{L}]))";
const EDIT_NOUN = "(?:korekt\\p{L}*|redakcj\\p{L}*|przebudow\\p{L}*|zmian(?:y|[eę]|ami)?|poprawk\\p{L}*|popraw(?:ion|en)\\p{L}*\\s+wersj\\p{L}*|poprawieni\\p{L}*|uzupe[lł]nieni\\p{L}*)";
const ASK = "(?:zr[oó]b|wykonaj|przygotuj|napisz|zaproponuj|wprowad[zź]|nanie[sś]|prosz[eę]\\s+o|poprosz[eę]\\s+o|potrzebuj[eę]|chc[eę])";
// A passage to write for a document: "napisz dodatkowy akapit do apelacji", "przygotuj klauzulę".
const PASSAGE = "(?:akapit|fragment|ust[eę]p|paragraf|punkt|klauzul|postanowieni\\p{L}*\\s+umown|wst[eę]p|zako[nń]czeni)";
const EDIT = new RegExp(
  `${L}(?:${NOT_A_NOUN}${EDIT_VERB}(?![\\p{L}])|${ASK}\\s+(?:(?:mi|nam)\\s+)?(?:\\p{L}+\\s+)?${EDIT_NOUN}(?![\\p{L}])|${ASK}\\s+(?:(?:mi|nam)\\s+)?(?:\\p{L}+\\s+)?${PASSAGE})`,
  "iu"
);
const REWRITE = new RegExp(`${L}${ASK}[^.?!]{0,60}?(?:jeszcze\\s+raz|od\\s+nowa|na\\s+nowo)(?![\\p{L}])`, "iu");
// "Czy pracodawca może zmienić umowę?", "Jak zmienić nazwisko?" ask about law; "Możesz poprawić…?" asks for the work.
const QUESTION = /(?:^|[.!?]\s+)(?:czy(?!\s+(?:mo[zż]esz|mog[lł]\p{L}*|da\s+si[eę]\s+poprawi))|jak(?:i|a|ie|ich)?|kiedy|kto|ile|dlaczego|co|gdzie)(?![\p{L}])[^.!]*\?\s*$/iu;
// The change of the format alone is no edit: "przerób to na dokument", "zamień na plik docx".
const FORMAT_ONLY = /(?<![\p{L}])(?:przer[oó]b|zamie[nń]|przekszta[lł][cć])\p{L}*\s+(?:\p{L}+\s+){0,3}(?:na|w|do)\s+(?:dokument|plik|docx?|odt|pdf|word)\p{L}*/iu;

const CONTRACT = "analizator-umow-v1";
const PLEADING = "pisma-procesowe-v3";
const LETTER = "pisma-proste-v2";

// In the order they are tried at one place of the message: the narrower name first.
const DOCUMENTS: ReadonlyArray<[skill: string | null, pattern: string]> = [
  ["przesluchanie-swiadkow-v2-min90", "pyta[nń]\\p{L}*\\s+(?:do|dla)\\s+(?:[sś]wiad|bieg[lł])\\p{L}*"],
  ["chronologia-sprawy-v1", "chronologi\\p{L}*|o[sś]\\p{L}*\\s+czasu|kalendari\\p{L}*"],
  ["raport-klienta-v1", "raport\\p{L}*\\s+dla\\s+(?:\\p{L}+\\s+)?klient\\p{L}*"],
  ["raport-sytuacyjny-v2", "raport\\p{L}*\\s+sytuacyjn\\p{L}*"],
  // A legal opinion, a statute, a tax return, a civil-status record: no executive skill holds them.
  [null, "opini\\p{L}*|kodeks\\p{L}*(?!\\s+(?:etyki|post[eę]powania\\s+pracownik))|ustaw(?:a|y|ie|[eę])|deklaracj\\p{L}*\\s+(?:vat|pit|cit|podatk\\p{L}*)|zeznani\\p{L}*\\s+(?:podatk|roczn)\\p{L}*|akt\\p{L}*\\s+(?:urodzeni|ma[lł][zż]e[nń]stw|zgon|notarialn)\\p{L}*"],
  [LETTER, "zawezwani\\p{L}*|zarzut\\p{L}*\\s+od\\s+nakaz\\p{L}*|sprzeciw\\p{L}*(?!\\s+od\\s+wyrok)|skar(?:g|dz)\\p{L}*\\s+na\\s+czynno[sś]\\p{L}*(?:\\s+komornik\\p{L}*)?|list\\p{L}*\\s+do|odwo[lł]ani\\p{L}*(?:\\s+(?:od|do)(?:\\s+\\p{L}+){0,2}?)?\\s+(?:ubezpieczyciel|zak[lł]adu\\s+ubezpiecze[nń])\\p{L}*"],
  [
    PLEADING,
    "pozew|pozw(?:u|em|ie|y|[oó]w|ami)|apelacj\\p{L}*|za[zż]aleni\\p{L}*|kasacj\\p{L}*|sprzeciw\\p{L}*\\s+od\\s+wyrok\\p{L}*|odpowied\\p{L}*\\s+na\\s+(?:pozew|apelacj\\p{L}*|skar(?:g|dz)\\p{L}*|za[zż]aleni\\p{L}*|akt\\s+oskar[zż]enia)|replik\\p{L}*|akt\\p{L}*\\s+oskar[zż]enia|" +
      "skar(?:g|dz)\\p{L}*\\s+(?:kasacyjn|konstytucyjn|nadzwyczajn|administracyjn)\\p{L}*|skar(?:g|dz)\\p{L}*\\s+(?:o\\s+wznowieni|na\\s+(?:przewlek[lł]o|bezczynno|decyzj|uchwa[lł]))\\p{L}*|skar(?:g|dz)\\p{L}*\\s+do\\s+(?:wsa|nsa|etpc|s[aą]d\\p{L}*|wojew[oó]dzki\\p{L}*|naczeln\\p{L}*|europejski\\p{L}*|trybuna[lł]\\p{L}*)|" +
      "odwo[lł]ani\\p{L}*|pism\\p{L}*\\s+(?:procesow|przygotowawcz)\\p{L}*|pi[sś]mie\\s+(?:procesow|przygotowawcz)\\p{L}*|wnios\\p{L}*\\s+o\\s+(?:stwierdzenie\\s+nabycia|podzia[lł]\\s+maj[aą]tku|dzia[lł]\\s+spadku)|wniosek\\s+o\\s+(?:stwierdzenie\\s+nabycia|podzia[lł]\\s+maj[aą]tku|dzia[lł]\\s+spadku)"
  ],
  [LETTER, "wezwani\\p{L}*|reklamacj\\p{L}*|wypowiedzeni\\p{L}*|o[sś]wiadczeni\\p{L}*|zawiadomieni\\p{L}*|ponagleni\\p{L}*|petycj\\p{L}*|zg[lł]oszeni\\p{L}*|podani\\p{L}*|pro[sś]b\\p{L}*\\s+do|skar(?:g|dz)\\p{L}*|wnios(?:ek|ku|kiem|ki|k[oó]w)"],
  [
    CONTRACT,
    "um[oó]w\\p{L}*|umow\\p{L}*|aneks\\p{L}*|ugod\\p{L}*|porozumieni\\p{L}*|kontrakt\\p{L}*|regulamin\\p{L}*|polityk\\p{L}*|procedur\\p{L}*|statu(?:t|cie)\\p{L}*|uchwa[lł]\\p{L}*|pe[lł]nomocnictw\\p{L}*|prokur(?:a|y|[eę]|ze)|testamen\\p{L}*|protok[oó][lł]\\p{L}*|weks(?:el|l)\\p{L}*|ofert\\p{L}*|nda|owu|" +
      "list\\p{L}*\\s+intencyjn\\p{L}*|kodeks\\p{L}*\\s+(?:etyki|post[eę]powania\\s+pracownik\\p{L}*)|og[oó]ln\\p{L}*\\s+warunk\\p{L}*"
  ]
];
// A clause named without its document belongs to an agreement ("dopisz paragraf o zakazie konkurencji").
const CLAUSE = /(?<![\p{L}])(?:klauzul|paragraf)\p{L}*|§\s*\d/iu;
const GENERIC = /(?<![\p{L}])(?:pism(?:o|a|u|em)|pi[sś]mie|dokumen(?:t|cie)\p{L}*|akapit\p{L}*|fragment\p{L}*)(?![\p{L}])/iu;
const STATUTE_POINT = /(?<![\p{L}])(?:art\.|artyku[lł])|kodeks|ustaw/iu;

const NAMED = DOCUMENTS.map(([skill, pattern]) => ({ skill, pattern: new RegExp(`${L}(?:${pattern})(?![\\p{L}])`, "giu") }));
// "do pozwu", "z umowy", "w uzasadnieniu apelacji": the document the passage goes into or out of.
const INTO = /(?<![\p{L}])(?:do|w|we|z|ze)\s+(?:(?:tej|tego|mojej|mojego|naszej|naszego|tym|moim|naszym|uzasadnieni\p{L}*|tre[sś]ci|projekt\p{L}*|petitum)\s+){0,2}$/iu;

// "Uzupełnij dane", "uzupełnij braki", "uzupełnij brakujące informacje": the document is meant though not
// named (user, 2026-12-29). Gaps of something else ("braki w analizie", "braki dowodowe") are other work.
const COMPLETE = new RegExp(
  `${L}(?:uzupe[lł]ni(?:j|[cć]|jcie)|wype[lł]ni(?:j|[cć]|jcie)|wpisz|podstaw)\\s+(?:(?:mi|nam|tu|tutaj|prosz[eę]|wszystkie|te|puste|brakuj[aą]ce|pozosta[lł]e|formalne|moje|nasze)\\s+){0,3}(?:dane|danych|braki|brak|brakuj[aą]ce|luki|pola|miejsca|informacje|elementy)(?![\\p{L}])`,
  "iu"
);
const OTHER_GAPS = /(?<![\p{L}])(?:dowodow|analiz|argumentacj|orzecznictw|chronologi|raport|tabel|profil|ustawieni|kont(?:o|a|em|ie)(?![\p{L}]))\p{L}*/iu;

/** Asked to fill in what a document lacks, whether or not the message names the document. */
export function completesDocument(text: string): boolean {
  return COMPLETE.test(text) && !OTHER_GAPS.test(text) && !QUESTION.test(text.trim());
}

/** A change or completion of what is already written: it is no new matter, so the domain stays (user, 2026-12-30). */
export function amendsDocument(text: string): boolean {
  return asksToEdit(text) || completesDocument(text);
}

const SIMPLE_KINDS: ReadonlySet<string> = new Set(["SPRZECIW", "WNIOSEK", "ZAWIADOMIENIE", "WYJASNIENIA", "OSWIADCZENIE_STRONY"]);

/** The skill that edits a document of this kind; null for evidence, decisions and legal materials. */
export function skillOfKind(kind: { kind?: string; category: string }): string | null {
  if (SIMPLE_KINDS.has(kind.kind ?? "")) return LETTER;
  if (kind.category === "PISMO_PROCESOWE") return PLEADING;
  if (kind.category === "UMOWA") return CONTRACT;
  return kind.category === "INNE" || (kind.category === "KORESPONDENCJA" && !["DECYZJA_UBEZPIECZYCIELA", "ODPOWIEDZ_NA_REKLAMACJE", "KOMUNIKATOR"].includes(kind.kind ?? "")) ? LETTER : null;
}

/**
 * The skill for a change of a document that came with the message: the one it names, else by the
 * kind of what came. The user's own text to correct is no opponent's letter to analyse.
 */
export function deliveredEditSkill(text: string, materials: ReadonlyArray<{ kind?: string; category: string }>): string | null {
  if (!asksToEdit(text) && !completesDocument(text)) return null;
  // Gaps a court ordered to fill: the answer to its summons, a simple letter.
  if (completesDocument(text) && materials.some((material) => material.kind === "WEZWANIE_SADU_BRAKI")) return LETTER;
  const named = editedDocumentSkill(text);
  if (named !== undefined) return named;
  const skills = new Set(materials.map(skillOfKind));
  return [PLEADING, LETTER, CONTRACT].find((skill) => skills.has(skill)) ?? null;
}

export function asksToEdit(text: string): boolean {
  return !FORMAT_ONLY.test(text) && (EDIT.test(text) || REWRITE.test(text)) && !QUESTION.test(text.trim());
}

/** The skill of the document the user asks to edit; undefined when the message names none. */
export function editedDocumentSkill(text: string): string | null | undefined {
  if (!asksToEdit(text)) return undefined;
  const found: Array<{ at: number; order: number; into: boolean; skill: string | null }> = [];
  NAMED.forEach(({ skill, pattern }, order) => {
    for (const match of text.matchAll(pattern)) found.push({ at: match.index, order, into: INTO.test(text.slice(0, match.index)), skill });
  });
  found.sort((a, b) => Number(b.into) - Number(a.into) || a.at - b.at || a.order - b.order);
  if (found.length) return found[0]!.skill;
  if (GENERIC.test(text) && !/^[^.]*(?:klauzul|paragraf)/iu.test(text)) return undefined;
  return CLAUSE.test(text) && !STATUTE_POINT.test(text) ? CONTRACT : undefined;
}

/** "Popraw to pismo", "dodaj akapit", "uzupełnij dane" with no kind named: the letters' skill takes it when nothing else does. */
export function genericEdit(text: string): boolean {
  if (editedDocumentSkill(text) !== undefined) return false;
  return (asksToEdit(text) && GENERIC.test(text)) || completesDocument(text);
}
