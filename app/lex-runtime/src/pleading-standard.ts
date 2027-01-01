// A pleading to a court is built as pisma-procesowe-v3 prescribes, whatever skill leads the matter
// (V P 3/26, 2026-11-16: the witness skill led, the draft had no anticipation nor fallback):
// facts with their sources, the dependencies between them and the goals, and only then the text,
// each argument FAKT → DOWÓD → PRAWO → SKUTEK → ANTYCYPACJA → ZAMKNIĘCIE FURTKI → WNIOSEK
// (pisma-procesowe-v3/modules/MOD-BUDOWA-ARGUMENTU.md). After the text, the application checks
// the elements a reader can see.
import { letterText } from "./answer-document.js";

export const PLEADING_STANDARD_RESOURCE = "modules/MOD-BUDOWA-ARGUMENTU.md";

const DRAFT = /(?<![\p{L}])(?:przygotuj|sporządź|napisz|zredaguj|opracuj|stwórz|przygotować|sporządzić|napisać|projekt)\p{L}*/iu;
const PLEADING =
  /(?<![\p{L}])(?:pism\p{L}*\s+(?:procesow|przygotowawcz|do\s+(?:s[ąa]du|organu|rzecznika|prokurat))\p{L}*|pozew|pozwu|odpowied\p{L}*\s+na\s+(?:pozew|apelacj|zażaleni|skarg|zarządzeni|zobowiązani|postanowieni|wezwani\p{L}*\s+s[ąa]d)\p{L}*|(?:odpowied|stanowisk|wyjaśnieni|ustosunkowani)\p{L}*\s+(?:\p{L}+\s+){0,2}?do\s+(?:s[ąa]du|organu)|apelacj\p{L}*|zażaleni\p{L}*|odwołani\p{L}*|sprzeciw(?!i(?:ł|a|ć))\p{L}*|skarg\p{L}*|wnios\p{L}*\s+(?:dowodow|o\s+)\p{L}*|podważeni\p{L}*|zarzut\p{L}*\s+od|kasacj\p{L}*|zawiadomieni\p{L}*\s+o\s+(?:popełnieni|przewinieni|przestęp|podejrzeni)\p{L}*)/iu;

// What is drafted is an assessment, not the pleading ("przygotuj ocenę szans apelacji").
const ASSESSMENT_DRAFTED =
  /(?<![\p{L}])(?:przygotuj|sporządź|napisz|zredaguj|opracuj|stwórz|przygotować|sporządzić|napisać)\p{L}*\s+(?:\p{L}+\s+){0,2}?(?:ocen\p{L}*|analiz\p{L}*|opini\p{L}*|raport\p{L}*|podsumowani\p{L}*|notatk\p{L}*|streszczeni\p{L}*|pytani\p{L}*|chronologi\p{L}*|plan\p{L}*)(?![\p{L}])/iu;

const LONG_DESCRIPTION = 1_000;
// The order itself; "projekt" counts only with the letter's name right after it ("projekt pozwu", not "projekt zagraniczny").
const ORDERED = /(?<![\p{L}])(?:przygotuj|sporządź|napisz|zredaguj|opracuj|stwórz|przygotować|sporządzić|napisać)\p{L}*/iu;
const DRAFT_OF_PLEADING = new RegExp(`(?<![\\p{L}])projekt\\p{L}*\\s+(?:\\p{L}+\\s+)?${PLEADING.source}`, "iu");

/** The turn asks for a pleading to a court or an authority (not an opinion or a summary). */
export function isCourtPleading(question: string): boolean {
  if (!DRAFT.test(question) || !PLEADING.test(question) || ASSESSMENT_DRAFTED.test(question)) return false;
  // A long description of a case names projects and complaints far apart; the letter asked for stands in one sentence
  // with the verb ("projekt wydobycia" … "skarga do sądu": case answers got a pleading's step register, 2026-12-31).
  return question.length <= LONG_DESCRIPTION || question.split(/[.!?;]\s|\n/u).some((sentence) =>
    PLEADING.test(sentence) && (ORDERED.test(sentence) || DRAFT_OF_PLEADING.test(sentence)));
}

export function pleadingStandardPrompt(moduleText: string): string {
  return [
    "# STANDARD BUDOWY PISMA PROCESOWEGO (pisma-procesowe-v3, wczytany przez aplikację)",
    "Kolejność pracy: (1) fakty z akt z dosłownym źródłem; (2) zależności: który fakt wykazuje który cel, które fakty się wzmacniają albo przeczą sobie; (3) dopiero potem pismo. Każdy blok uzasadnienia według schematu poniżej. Etapy (1)–(2) w uwagach poza pismem, krótko (tabela cel → fakty → zależność).",
    "Wnioski dowodowe (reguły ogólne): dokument albo wiadomość, którą według akt ma strona przeciwna (zarządzenie, regulamin, notatka, wiadomości do pracowników lub grup, listy uczestników) — wniosek o zobowiązanie jej do przedstawienia, osobno dla każdego; protokół albo dokument z innej sprawy — wniosek o dopuszczenie dowodu z niego (ewentualnie o nadesłanie akt), nie traktuj go jak dowodu już przeprowadzonego; fakt z nagrania rozprawy, którego nie ma w protokole — wniosek o odtworzenie fragmentu ze wskazaniem czasu zapisu; potrzeba dowodu, która wynikła z przebiegu postępowania — wykaż ją (dlaczego dopiero teraz). Fakt, który zna tylko strona (jej własne działanie, data jej wiadomości), ustal pytaniem do niej poza pismem zamiast rozpisywać warianty. Formę pisma (pismo przygotowawcze, wniosek dowodowy, stanowisko na rozprawie) wybierz na brzmieniu przepisów odczytanych w tej turze tak, by nie podlegało zwrotowi; nie zostawiaj tej decyzji niesprawdzonej.",
    moduleText.trim()
  ].join("\n\n");
}

export type SchemaGap = { element: string; detail: string };

/** What a reader of the draft can check of the seven elements. */
// A motion to take evidence ("wnoszę o dopuszczenie dowodu z przesłuchania świadka", "wniosek dowodowy").
// Evidence named at the fact, in the forms the letters use: the word itself, a quotation, the short form "(zał. nr 3,
// wiadomość z 8 maja)", a row of the letter's own table of events, a card of the court file (trial of 2027-01-01: letters
// that named every attachment this way were reported as eight to seventeen blocks without evidence).
const EVIDENCE_AT_FACT =
  /\[\[LEXDOC|„[^”]{15,}”|\(?Dowód|dowodem|protok[oó]ł|załącznik|(?<![\p{L}])zał\.\s*(?:nr\s*)?\d|(?<![\p{L}])poz\.\s*\d+(?:\s*(?:[–,-]|i|oraz)\s*\d+)*\s+tabeli|(?<![\p{L}])(?:k|karta)\.?\s*\d+\s+akt/iu;
const FULL_DATE = /\d{1,2}\s+\p{L}+\s+\d{4}|\d{1,2}\.\d{1,2}\.\d{4}/gu;
const PARTY_ACT = /(?<![\p{L}])(?:powód|powódk|pozwan|skarżąc|stron[ayę]|organ|wykonawc|zamawiając|sprzedaw|kupując|najem|pracodaw|pracowni)\p{L}*(?:\s+[\p{L}\d.]+){0,8}?\s+\p{L}{2,}(?:ł|ła|ło|li|ły)(?![\p{L}])/iu;
// An objection named and refuted ("Zarzut wad jest spóźniony") anticipates it as well as "może podnieść" does.
const ANSWERED_OBJECTION =
  /(?<![\p{L}])(?:zarzut|potrącen|twierdzeni)\p{L}*[^.\n]{0,120}?(?<![\p{L}])(?:jest|są|był|była|było|były|okazuje\s+się)\s+(?:\p{L}+\s+)?(?:spóźnion|chybion|bezzasadn|nietrafn|nieskuteczn|bezskuteczn|bezpodstawn|nieokreślon|nieuzasadnion|niezasadn|gołosłown)\p{L}*/iu;
const EVIDENCE_MOTION =
  /(?<![\p{L}])(?:wnios\p{L}*\s+dowodow\p{L}*|wnosz\p{L}*\s+o\s+(?:dopuszczenie|przeprowadzenie|zobowiązanie|zwrócenie\s+się|przesłuchanie|zażądanie|dołączenie|włączenie)|dopuszczeni\p{L}*\s+(?:i\s+przeprowadzeni\p{L}*\s+)?dowod\p{L}*|przeprowadzeni\p{L}*\s+dowod\p{L}*|zobowiązani\p{L}*\s+(?:\p{L}+\s+){0,3}do\s+(?:złożenia|przedłożenia|przedstawienia)|zwróceni\p{L}*\s+się\s+do\s+(?:\p{L}+\s+){0,3}o\s+(?:nadesłanie|przesłanie|udostępnienie))/iu;
// A fact the draft says is not in the material (to be proven, completed, known to the party only).
const OUTSIDE_MATERIAL =
  /(?:⬛|nie\s+(?:zostało|zostały|został|jest|są)\s+(?:jeszcze\s+)?(?:udokumentowan\p{L}*|wykazan\p{L}*)|(?:brak|nie\s+ma)\s+(?:go\s+|jej\s+|ich\s+)?w\s+(?:aktach|materiał\p{L}*)|poza\s+(?:aktami|materiałem)|według\s+wiedzy\s+(?:strony|klienta|skarżąc\p{L}*)|(?:może|mogą)\s+(?:to\s+)?potwierdzić\s+(?:świad\p{L}*|\[PII))/iu;
// Access to the files: the refusal relied on the opponent's explanations the party has not seen.
const FILE_ACCESS = /(?:wgląd\p{L}*\s+do\s+akt|dostęp\p{L}*\s+do\s+akt|udostępni\p{L}*\s+(?:\p{L}+\s+){0,2}akt|przegląd\p{L}*\s+akt|kopi\p{L}*\s+(?:\p{L}+\s+){0,2}wyjaśnie\p{L}*|doręczeni\p{L}*\s+(?:\p{L}+\s+){0,2}wyjaśnie\p{L}*)/iu;

/** The refusal in the files rests on the opponent's explanations (the motion for access to the files is due). */
export function refusalOnExplanations(documents: ReadonlyArray<{ kind: string; category: string; text: string }>): boolean {
  const refusal = documents.some((document) => document.category === "ORZECZENIE" && /odm(?:ow|aw)\p{L}*/iu.test(document.text.slice(0, 3_000)));
  const explanations =
    documents.some((document) => document.kind === "WYJASNIENIA") ||
    documents.some((document) => document.category === "ORZECZENIE" && /(?:z\s+)?wyjaśnie\p{L}*\s+(?:\p{L}+\s+){0,3}(?:adwokat\p{L}*|radc\p{L}*|obwinion\p{L}*|pełnomocni\p{L}*|\[PII)/iu.test(document.text));
  return refusal && explanations;
}

export function argumentSchemaGaps(written: string, options: { refusalOnExplanations?: boolean } = {}): SchemaGap[] {
  // The letter alone: the notes for the client under it ("Przyjęte założenia", "Ocena szans") are no argument of it
  // and need no evidence (objection of 2026-12-26: DOWÓD reported for the working part).
  const answer = letterText(written) ?? written;
  const gaps: SchemaGap[] = [];
  const justification = /UZASADNIENIE/u.exec(answer);
  const body = justification ? answer.slice(justification.index) : answer;
  if (!/(?:może\s+(?:podnieść|twierdzić|argumentować|zarzucić)|można\s+(?:by\s+)?(?:zarzucić|podnieść)|Argument\s+ten\s+(?:jest\s+)?(?:chybiony|nietrafny)|antycypac)/iu.test(body) && !ANSWERED_OBJECTION.test(body)) {
    gaps.push({ element: "ANTYCYPACJA", detail: "brak przewidzianego zarzutu przeciwnika i jego obalenia przy najsilniejszej tezie" });
  }
  // "Gdyby sąd uznał …, i tak …" and a heading "Podstawa alternatywna" close the gap as well (V P 3/26 run).
  if (!/(?:Nawet\s+(?:gdyby|jeżeli|jeśli|w\s+razie)|niezależnie\s+od\s+(?:powyższego|t(?:ego|ych)\s|zarzut\p{L}*|przedawnieni\p{L}*)|z\s+ostrożności|ewentualnie|podstaw\p{L}*\s+alternatywn\p{L}*|(?:Gdyby|Jeżeli|Jeśli)\s+(?:\p{L}+\s+){0,3}(?:uzna\p{L}*|przyj\p{L}*|nie\s+podzieli\p{L}*)[^.]{0,200}?\bi\s+tak\b|(?:Gdyby|Jeżeli|Jeśli)\s+(?:jednak\s+)?(?:\p{L}+\s+){1,3}nie\s+(?:uwzględni\p{L}*|podzieli\p{L}*)|w\s+przeciwnym\s+razie)/iu.test(body)) {
    gaps.push({ element: "ZAMKNIĘCIE FURTKI", detail: "brak podstawy alternatywnej na wypadek nieuwzględnienia tezy głównej" });
  }
  // Facts without their proof: blocks of the justification with no quote, document marker or "Dowód".
  const blocks = body.split(/\n(?=\*\*[IVX]+\.|#{2,4}\s|\*\*\d+\.)/u).slice(1);
  // The party's position on the statement of claim (what it admits, what it denies) and a short closing block that rests
  // on the other side's burden bring no fact of their own (objection 2026-12-27: a draft for its "Stanowisko" section).
  const position = (block: string) => /(?:Przyznaj|Zaprzecz|Kwestionuj)\p{L}*/iu.test(block) && /^[^\n]*(?:stanowisk|twierdze)/iu.test(block);
  const onBurden = (block: string) => block.length < 500 && /nie\s+(?:wykaza|udowodni)\p{L}*/iu.test(block);
  // A block that applies a provision or reckons (jurisdiction, interest, limitation) rests on facts proven earlier. It
  // needs evidence of its own only for a new fact: an act of a party on a date that no block with evidence gives.
  const provenText = blocks.filter((block) => EVIDENCE_AT_FACT.test(block)).join("\n");
  const appliesLaw = (block: string) =>
    /(?<![\p{L}])(?:art\.|§)\s*\d|\d\s*(?:zł|%|euro)\s*[×−+]/iu.test(block) &&
    !block
      .replace(/(?:ustaw|kodeks|rozporządzeni)\p{L}*\s+z\s+(?:dnia\s+)?\d{1,2}\s+\p{L}+\s+\d{4}/giu, "")
      .split(/(?<=[.!?])\s+(?=\p{Lu})/u)
      .some((sentence) => PARTY_ACT.test(sentence) && [...sentence.matchAll(FULL_DATE)].some((date) => !provenText.includes(date[0])));
  const unproven = blocks.filter((block) => block.length > 300 && !position(block) && !onBurden(block) && !EVIDENCE_AT_FACT.test(block) && !appliesLaw(block));
  if (unproven.length) gaps.push({ element: "DOWÓD", detail: `${unproven.length} bloków uzasadnienia bez dowodu przy fakcie` });
  if (!/(?<![\p{L}])(?:wnosz[ęe]|wnosi\s+o|wnoszą)(?![\p{L}])/iu.test(answer)) gaps.push({ element: "WNIOSEK", detail: "brak wniosków (petitum)" });
  // A fact outside the material needs its evidence motion (point 7).
  const outside = body.split(/\n\s*\n/u).filter((paragraph) => OUTSIDE_MATERIAL.test(paragraph));
  if ((outside.length || unproven.length) && !EVIDENCE_MOTION.test(answer)) {
    gaps.push({
      element: "WNIOSEK DOWODOWY",
      detail: `${outside.length + unproven.length} miejsc z faktem spoza materiału albo bez dowodu, a pismo nie zawiera wniosku dowodowego: dla każdego takiego faktu wnieś o przeprowadzenie dowodu (teza dowodowa, środek dowodowy) albo usuń fakt`
    });
  }
  if (options.refusalOnExplanations && !FILE_ACCESS.test(answer)) {
    gaps.push({
      element: "WNIOSEK O DOSTĘP DO AKT",
      detail: "odmowa opiera się na wyjaśnieniach strony przeciwnej, których strona nie zna: wnieś o udostępnienie akt (wgląd, kopie wyjaśnień) i o możliwość odniesienia się do nich"
    });
  }
  // A conclusion that depends on a fact still to be filled in ("⬛ [UZUPEŁNIJ: data]") is stated as
  // certain (V P 3/26: "Jedno z tych zeznań jest nieprawdziwe" before the date was known).
  const conditional = body
    .split(/\n\s*\n/u)
    // The sentence with the open fact and the one after it: the categorical conclusion drawn from it
    // there, without a condition (a whole paragraph flagged conclusions about other, settled facts).
    .flatMap((paragraph) => {
      const sentences = paragraph.split(/(?<=[.!?\]])\s+(?=[\p{Lu}„(])/u);
      return sentences.flatMap((sentence, index) => (/⬛/u.test(sentence) ? [`${sentence} ${sentences[index + 1] ?? ""}`] : []));
    })
    .filter((sentence) => /⬛/u.test(sentence) && /(?:jest\s+nieprawdziw|nieprawdą|zaprzeczył|fałszyw|skłamał|kłamie|nie\s+mo(?:że|gą)\s+być\s+prawdziw)/iu.test(sentence) && !/(?:wariant|jeżeli|jeśli|gdyby|o\s+ile|w\s+razie)/iu.test(sentence));
  // A provision a motion rests on (petitum: "wnoszę o … konfrontację (art. 272 k.p.c.)") is applied in the
  // justification: its premises shown on these facts (user report 2026-11-17: art. 272 k.p.c., the
  // confrontation of witnesses who contradict each other, moved for one witness's two testimonies).
  const unapplied = motionProvisionsWithoutPremises(answer);
  if (unapplied.length) {
    gaps.push({
      element: "PRZESŁANKI WNIOSKU",
      detail: `wnioski powołują ${unapplied.join(", ")}, a uzasadnienie nie wykazuje, że przesłanki tego przepisu są spełnione w tej sprawie (kto, jakie fakty, który dowód): wykaż każdą przesłankę albo usuń wniosek`
    });
  }
  gaps.push(...evidenceMotionGaps(answer));
  if (conditional.length) gaps.push({ element: "TEZA WARUNKOWA", detail: `${conditional.length} zdań przesądza wniosek zależny od faktu do uzupełnienia (⬛): rozpisz warianty albo usuń tezę do czasu ustalenia faktu` });
  return gaps;
}

export function schemaCorrection(gaps: readonly SchemaGap[]): string {
  return [
    "4) Schemat budowy argumentu (pisma-procesowe-v3, MOD-BUDOWA-ARGUMENTU): uzupełnij brakujące elementy w piśmie, nie dopisując nowych faktów spoza akt:",
    ...gaps.map((gap) => `- ${gap.element}: ${gap.detail}`)
  ].join("\n");
}

/** Opening of the strength round: what the findings below ask for is written in, the letter is not written again. */
export const STRENGTH_POINT_EDITS =
  "KONTROLA APLIKACJI — siła pisma. Popraw projekt punktowo, nie pisz go od nowa: zdanie albo akapit do zmiany podaj w nowym brzmieniu, a nowy akapit dopisz pod zdaniem, po którym ma stanąć (w \"bylo\" to zdanie, w \"ma_byc\" to samo zdanie i pod nim nowy akapit). Poprawki mają objąć wszystkie braki poniżej; gdy brak nie ma znaczenia dla sprawy, dopisz powód w uwagach poza pismem.";

/** The same for a round of point edits: what is there stays, the missing element is written next to it. */
export function schemaPointEdits(gaps: readonly SchemaGap[]): string {
  return [
    "KONTROLA APLIKACJI — schemat budowy argumentu (pisma-procesowe-v3, MOD-BUDOWA-ARGUMENTU). W piśmie brakuje elementów:",
    ...gaps.map((gap) => `- ${gap.element}: ${gap.detail}`),
    "Dopisz tylko te elementy: w \"bylo\" podaj końcowe zdanie akapitu, po którym ma stanąć element, a w \"ma_byc\" to samo zdanie i pod nim dopisany element (nowy wiersz jako \\n).",
    "Dowód wskazuj wyłącznie z dokumentów już wymienionych w piśmie. Nie dopisuj faktów, kwot ani orzeczeń; przepis tylko spośród już powołanych w piśmie albo ze znacznikiem ⚠️ [NIEWERYFIKOWANE]."
  ].join("\n");
}

const ARTICLE = /(?<![\p{L}])art\.\s*(\d+[a-z]?(?:[¹²³⁴⁵⁶⁷⁸⁹⁰]+)?)(?:\s*§\s*\d+[a-z]?)?/giu;
// Words with which a justification applies a provision to the facts.
const APPLIES = /(?:przesłan\p{L}*|spełnion\p{L}*|zachodz\p{L}*|zachodzi|wypełni\p{L}*|w\s+niniejszej\s+sprawie|w\s+tej\s+sprawie|ponieważ|skoro|albowiem|gdyż|bowiem|(?<!\p{L})(?:więc|dlatego)(?!\p{L}))/iu;

/** Articles cited in the motions (before the justification) that the justification never applies to the facts. */
export function motionProvisionsWithoutPremises(answer: string): string[] {
  const justification = /\n[#*\s]*UZASADNIENIE/iu.exec(answer);
  if (!justification) return [];
  const opening = /(?:wnosz[ęe]|wnosi)\s+o\s*:?/iu.exec(answer.slice(0, justification.index));
  if (!opening) return [];
  const petitum = answer.slice(opening.index, justification.index);
  const body = answer.slice(justification.index);
  const missing: string[] = [];
  for (const match of petitum.matchAll(ARTICLE)) {
    const number = match[1]!.toLowerCase();
    // The whole paragraph: the motion names the provision, the sentences after it apply it (objection of 2026-12-26:
    // "Wniosek o zobowiązanie (art. 248 § 1 k.p.c.) składam … Regulamin jest dokumentem …, ponieważ …").
    const paragraphs = body.split(/\n+/u).filter((sentence) => new RegExp(`(?<![\\p{L}])art\\.\\s*${number}(?![\\d\\p{L}])`, "iu").test(sentence));
    if (!paragraphs.some((paragraph) => APPLIES.test(paragraph)) && !missing.includes(`art. ${number}`)) missing.push(`art. ${number}`);
  }
  return missing;
}


// Evidence motions a reader of the draft can check (XI P 27/26, 2026-11-20: the user's own motion had
// what the application's drafts lacked — art. 248 for each document of the opponent, the record of
// another case moved as evidence, the question to the party instead of a variant).
const OPPONENT_DOCUMENTS: Array<{ label: string; mention: RegExp; motion: RegExp }> = [
  { label: "zarządzenie", mention: /zarządzeni\p{L}*\s+(?:wewnętrzn|pracodawc|prezes|zarząd|dyrektor)\p{L}*/iu, motion: /zarządzeni/iu },
  { label: "regulamin", mention: /regulamin\p{L}*\s+(?:wewnętrzn|prac|pracy|wynagradzani|premiowani)\p{L}*/iu, motion: /regulamin/iu },
  { label: "notatka", mention: /notatk\p{L}*\s+(?:służbow|ze\s+spotkania|wewnętrzn)\p{L}*/iu, motion: /notat/iu },
  { label: "wiadomości do pracowników lub grup", mention: /wiadomoś\p{L}*\s+(?:\p{L}+\s+){0,3}(?:do\s+(?:pracownik|grup|koordynator|zatrudnion)|na\s+grup)\p{L}*/iu, motion: /wiadomoś|korespondencj/iu },
  { label: "lista uczestników lub obecności", mention: /list\p{L}*\s+(?:uczestnik|obecnoś)\p{L}*/iu, motion: /list\p{L}*\s+(?:uczestnik|obecnoś)/iu }
];
const SIGNATURE = /(?<![\p{L}\d])([IVXLC]{1,6}\s+[A-Z][\p{L}]{0,4}(?:\/[A-Z][\p{L}]{0,3})?\s+\d{1,5}\/\d{2})(?!\d)/gu;
const PRODUCE = /(?:przedstawi\p{L}*|przedłoż\p{L}*|złożeni\p{L}*|art\.\s*248)/iu;

export function evidenceMotionGaps(answer: string): SchemaGap[] {
  const split = /\n[#*\s]*UZASADNIENIE/iu.exec(answer);
  if (!split) return [];
  const opening = /(?:wnosz[ęe]|wnosi)\s+o\s*:?/iu.exec(answer.slice(0, split.index));
  if (!opening) return [];
  const petitum = answer.slice(opening.index, split.index);
  const body = answer.slice(split.index);
  const gaps: SchemaGap[] = [];
  const documents = OPPONENT_DOCUMENTS.filter((item) => item.mention.test(body) && !(item.motion.test(petitum) && PRODUCE.test(petitum)));
  if (documents.length) {
    gaps.push({
      element: "DOKUMENT U PRZECIWNIKA",
      detail: `uzasadnienie opiera się na dokumentach, które według akt ma strona przeciwna (${documents.map((item) => item.label).join(", ")}), a wnioski nie żądają ich przedstawienia: dla każdego wnieś o zobowiązanie strony przeciwnej do przedstawienia (teza dowodowa: istnienie, data, adresaci, treść) albo wyjaśnij, dlaczego nie`
    });
  }
  // The case's own signature is the one in the letter's heading; another case's record needs its motion.
  const own = new Set([...answer.slice(0, opening.index).matchAll(SIGNATURE)].map((match) => match[1]!.replace(/\s+/gu, " ")));
  const others = [...new Set([...body.matchAll(SIGNATURE)].map((match) => match[1]!.replace(/\s+/gu, " ")))].filter(
    (signature) => !own.has(signature) && new RegExp(`protok\\p{L}*[^.]{0,120}${signature.replace(/[/\s]/gu, "\\s*$&")}|${signature.replace(/[/\s]/gu, "\\s*$&")}[^.]{0,120}protok\\p{L}*`, "iu").test(body)
  );
  const unmoved = others.filter((signature) => !petitum.replace(/\s+/gu, " ").includes(signature));
  if (own.size && unmoved.length) {
    gaps.push({
      element: "DOWÓD Z INNEJ SPRAWY",
      detail: `pismo powołuje protokół z innej sprawy (${unmoved.join(", ")}), a wnioski nie obejmują dowodu z niego: wnieś o dopuszczenie dowodu z tego protokołu (odpis w załączeniu) albo o nadesłanie akt; to nie jest dowód już przeprowadzony w tej sprawie`
    });
  }
  if (/(?:nagrani\p{L}*\s+(?:rozpraw|posiedzeni)|zapis\p{L}*\s+(?:audio|wideo|dźwięk\p{L}*|obrazu\s+i\s+dźwięku|nagrani))/iu.test(body) && !/(?:odtworzeni|odsłuchani|odtworz)/iu.test(petitum)) {
    gaps.push({ element: "NAGRANIE", detail: "pismo powołuje się na nagranie rozprawy: wnieś o odtworzenie wskazanych fragmentów zapisu (czas początku i końca) albo powołuj tylko treść protokołu" });
  }
  if (/nie\s+sprawdzi\p{L}*,?\s+czy\s+(?:to\s+)?pismo/iu.test(answer)) {
    gaps.push({ element: "FORMA PISMA", detail: "dopuszczalność formy pisma została oznaczona jako niesprawdzona: ustal ją na brzmieniu przepisów odczytanych w tej turze i wybierz formę, która nie podlega zwrotowi" });
  }
  const ACT = "(?:wysłał|napisał|otrzymał|złożył|podpisał|zapłacił|przekazał|rozmawiał)\\p{L}*";
  const PARTY = "(?:Pan|Pani|Ty|powód|powódka)(?![\\p{L}])";
  if (new RegExp(`(?:jeżeli|jeśli|gdy|o\\s+ile)\\s+(?:(?:\\p{L}+\\s+){0,3}${PARTY}\\s+(?:\\p{L}+\\s+){0,2}${ACT}|${ACT}\\s+(?:\\p{L}+\\s+){0,2}${PARTY})`, "iu").test(answer)) {
    gaps.push({ element: "PYTANIE DO STRONY", detail: "wniosek zależy od faktu, który zna tylko strona (jej własne działanie): zadaj jej to pytanie wprost przed pismem i oznacz miejsce w piśmie ⬛ zamiast rozpisywać warianty" });
  }
  return gaps;
}

// A reply that only moves the started pleading on: the chat's own "Kontynuuj." after a batch of
// steps, the decision bar's approval, a bare "tak" / "dalej" (XI P 27/26, 2026-11-25: "Kontynuuj."
// with the case files attached went to the evidence analysis and the pleading was dropped).
const CONTINUATION =
  /^(?:kontynuuj(?:\s+(?:pismo|dalej|prac[eę]))?|dalej|tak|ok|zatwierdzam(?:\s+[^\n]{0,160})?|zgoda|akceptuj[eę](?:\s+[^\n]{0,120})?|idź\s+dalej|przejdź\s+dalej)[\s.!]*$/iu;

// A message that leaves the running process for another matter ("Nowa sprawa: …", "Zmiana tematu").
const NEW_MATTER =
  /^\s*(?:\p{L}+[,!]\s+)?(?:nowa\s+sprawa|inna\s+sprawa|zmiana\s+tematu|zostawmy\s+to|zostaw\s+to|nowe\s+zadanie|kolejna\s+sprawa|teraz\s+co[śs]\s+innego|osobna\s+sprawa)(?![\p{L}])/iu;

/** The message starts another matter, not a reply or an instruction within the running process. */
export function startsNewMatter(message: string): boolean {
  return NEW_MATTER.test(strip(message));
}

function strip(text: string): string {
  return text.normalize("NFC").trim();
}

/**
 * A staged process running in the case goes on with this message: a reply to its step, an instruction
 * or a correction within it (test 2026-12-10: "Dodaj świadka …", "Skróć uzasadnienie …", "Klient upiera
 * się … napisz tak" left the pleading pipeline, which kept only "tak"/"kontynuuj"/"zatwierdzam").
 */
export function staysInProcess(message: string): boolean {
  return continuesPipeline(message) || (message.trim().length > 0 && !startsNewMatter(message));
}

/** The message continues the pipeline already running in the case (no new request). */
export function continuesPipeline(message: string): boolean {
  return CONTINUATION.test(message.trim());
}
