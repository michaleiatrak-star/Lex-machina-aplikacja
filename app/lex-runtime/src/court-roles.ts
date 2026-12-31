import { courtOfSignature } from "./court-of-signature.js";
// Who says what in a ruling: one attribution for the semantic judge (sentences) and for
// read_case_law_text (paragraphs). Merges the sentence rules of the semantic check with the
// explicit boundary of the court's own reasoning (Leksio read_document_text, "Sąd zważył").

// Who says what in the document: only the competent authority's decision (operative part,
// thesis, its own reasoning) can support "the court/organ held". A party's argument, an
// appeal ground, an applicant's view the organ rejected or a dissent cannot.
export type PassageRole =
  | "ROZSTRZYGNIĘCIE"
  | "TEZA"
  | "OCENA ORGANU ORZEKAJĄCEGO"
  | "OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI"
  | "STANOWISKO STRONY"
  | "ZDANIE ODRĘBNE"
  | "INNE";

// A party, an appellant or an applicant reporting its own view. "W skardze/apelacji..." counts
// only at the start of a sentence: mid-sentence it is the authority answering the ground
// ("Przyjmując układ argumentacji podniesionej w odwołaniu Izba wskazuje"; MATCH-250).
const PARTY_ACTOR =
  "(?:skarżąc|powod(?!ach|u(?![\\p{L}])|y(?![\\p{L}]))|powód|powódk|pozwan|odwołując|apelując|apelant|obrońc|oskarżon|obwinion|wnioskodawc|uczestni|wnoszą\\p{L}*\\s+kasacj|zamawiając|przystępując|wierzyciel|dłużni|administrator|bank|rząd|prokurator)";
const PARTY_VERB =
  "(?:podn\\p{L}*|twierdzi\\p{L}*|wniósł|wniosł\\p{L}*|wnieśli|wnieść|wnos\\p{L}*|zarzuci\\p{L}*|zarzuca\\p{L}*|uważa\\p{L}*|argumentowa\\p{L}*|wskazywa\\p{L}*|wskaza\\p{L}*|wskazuje|stwierdzi\\p{L}*|stwierdza|zaznaczy\\p{L}*|zaznacza|podkreśli\\p{L}*|przedstawi\\p{L}*|wyrazi\\p{L}*|domaga\\p{L}*|kwestionowa\\p{L}*|zaskarży\\p{L}*|oświadczy\\p{L}*|wywodzi\\p{L}*|wywi\\p{L}*|zaj\\p{L}*\\s+stanowisko|wyjaśni\\p{L}*|przyzna\\p{L}*|nie\\s+przyzna\\p{L}*|powoła\\p{L}*|podkreśla\\p{L}*|akcentowa\\p{L}*)";
const LEAD = "^\\s*(?:(?:ponadto|natomiast|nadto|dodatkowo|również|także|następnie|jednocześnie|z\\s+kolei|dalej|wreszcie|zaś|również\\s+też),?\\s+){0,2}";
// Anywhere in the sentence ("Mając na uwadze powyższe skarżący wniósł"): only before the
// court's own considerations, where the court is not yet discussing the party's claims.
const PARTY_ANYWHERE = new RegExp(`(?<![\\p{L}\\p{N}])${PARTY_ACTOR}\\p{L}*\\s+${PARTY_VERB}`, "iu");
const PARTY = new RegExp(
  [
    `${LEAD}w\\s+(?:pozwie|wniosku\\s+o\\s+wszczęcie|skardze|apelacji|kasacji|odwołaniu|zażaleniu|sprzeciwie|odpowiedzi\\s+na|piśmie\\s+procesowym|postępowaniu\\s+głównym|uzasadnieniu\\s+(?:wniesionego|skargi|apelacji|odwołania|kasacji|zażalenia))`,
    `${LEAD}${PARTY_ACTOR}\\p{L}*(?:\\s+[\\p{L}.()\\d]+){0,4}\\s+${PARTY_VERB}`,
    `(?<![\\p{L}\\p{N}])(?:zdaniem|według|w\\s+ocenie|w\\s+opinii)\\s+(?:(?:strony|spółki|szkoły|administratora)(?![\\p{L}\\p{N}])|${PARTY_ACTOR})`,
    `^\\s*zarzuci\\p{L}*\\s+w\\s+(?:zażaleniu|apelacji|skardze|kasacji|odwołaniu)`,
    `^\\s*zaznaczyć\\s+zarzuty`,
    `^\\s*(?:apelacj\\p{L}*|kasacj\\p{L}*|skarg\\p{L}*(?:\\s+kasacyjn\\p{L}*)?|zażaleni\\p{L}*|odwołani\\p{L}*|sprzeciw)\\s+(?:od\\s+.{0,120}?\\s+)?(?:wniósł|wniosła|wnieśli|wniosło|złożył\\p{L}*|wywiódł|wywiodła|wywiedli)(?![\\p{L}\\p{N}])`,
    `^\\s*(?:zarzut|wniosek)\\s*(?:$|o(?![\\p{L}\\p{N}])|\\d|[:.])`,
    `\\b(?:sąd\\s+pytający|pytający\\s+sąd)(?![\\p{L}\\p{N}])`,
    `stanowisko\\s+wnioskodawcy`,
    `organ\\s+(?:w\\s+odpowiedzi|podatkowy\\s+twierdził|twierdził)`
  ].join("|"),
  "iu"
);

// The competent authority speaking in its own voice: its reasoning verbs, its verdict on a
// ground ("Zarzut ... jest częściowo zasadny"), the official appeal form's answer heading.
const AUTHORITY_VERB =
  "(?:zważył\\p{L}*|uznał\\p{L}*|uznaje|stwierdza|stwierdził\\p{L}*|wskazuje|wskazał\\p{L}*|podziela|podzielił\\p{L}*|nie\\s+podziela|nie\\s+podzielił\\p{L}*|przyjął|przyjęła|przyjmuje|ustalił\\p{L}*|ocenia|ocenił\\p{L}*|doszedł|doszła|rozważył\\p{L}*|zauważa|zauważył\\p{L}*|konstatuje|nie\\s+znalazł\\p{L}*|nie\\s+dopatrzył\\p{L}*)";
const AUTHORITY = new RegExp(
  [
    `\\bzważ(?:ył|yła|yli|ając)(?![\\p{L}\\p{N}])`,
    `(?<![\\p{L}\\p{N}])(?:sąd|izba|trybunał|prezes\\s+(?:urzędu|uodo)|organ\\s+interpretacyjny|dyrektor\\s+krajowej\\s+informacji\\s+skarbowej)(?:\\s+\\p{L}+){0,4}?\\s+${AUTHORITY_VERB}`,
    `\\bw\\s+ocenie\\s+(?:sądu|izby|trybunału|prezesa|organu)`,
    `\\bocena\\s+stanowiska(?![\\p{L}\\p{N}])|\\buzasadnienie\\s+interpretacji(?![\\p{L}\\p{N}])|\\bna\\s+wstępie\\s+rozważań|\\brozważania\\s+(?:sądu|izby)`,
    `\\bzarzut\\p{L}*(?:\\s+\\S+){0,16}?\\s+(?:jest|są|był|była|okazał\\p{L}*|nie\\s+jest|nie\\s+są|nie\\s+był|nie\\s+zasługuj\\p{L}*)\\s+(?:częściowo\\s+|w\\s+pełni\\s+|całkowicie\\s+)?(?:zasadn|niezasadn|bezzasadn|chybion|trafn|nietrafn|na\\s+uwzględnienie|uzasadnion|nieuzasadnion)`,
    `\\bzarzut\\p{L}*\\s+(?:ten|te)(?![\\p{L}\\p{N}])`,
    `(?<![\\p{L}\\p{N}])(?:(?:ocenić|uznać)\\s+należy|należy\\s+(?:go\\s+|je\\s+|ją\\s+)?(?:ocenić|uznać))\\s+(?:jako|za)\\s+(?:częściowo\\s+)?(?:zasadn|niezasadn|bezzasadn|chybion|trafn|nietrafn|uzasadnion|nieuzasadnion)`,
    `(?<![\\p{L}\\p{N}])(?:apelacja|kasacja|skarga(?:\\s+kasacyjna)?|odwołanie|zażalenie)(?:\\s+\\p{L}+){0,4}?\\s+(?:jest|okazał\\p{L}*|nie\\s+jest|nie\\s+zasługuj\\p{L}*|zasługuj\\p{L}*|podlega\\p{L}*)\\s+(?:częściowo\\s+)?(?:zasadn|niezasadn|bezzasadn|oczywiście|na\\s+uwzględnienie|uwzględnieniu|oddaleniu|odrzuceniu)`,
    `(?<![\\p{L}\\p{N}])(?:powyższe|takie|to)\\s+stanowisko\\s+(?:jest|nie\\s+jest)(?![\\p{L}\\p{N}])|\\bwbrew\\s+stanowisku(?![\\p{L}\\p{N}])|\\bz\\s+takim\\s+poglądem\\s+nie(?![\\p{L}\\p{N}])|\\bnie\\s+sposób\\s+(?:się\\s+)?zgodzić`,
    `\\bzwięźle\\s+o\\s+powodach`
  ].join("|"),
  "iu"
);

// The operative part: a verb of decision opening the sentence ("Oddala apelację"), not a
// provision's own wording recalled in the reasoning ("Nakazuje on stosować...").
const OPERATIVE = /^\s*(?:\p{Lu}[\p{L} ]{0,80}\s)?(?:orzeka|postanawia|oddala|uchyla|zasądza|umarza|uwzględnia|odrzuca|nakłada|nakazuje|zobowiązuje|stwierdza nieważność|zmienia|uniewinnia|odmawia)(?![\p{L}\p{N}])(?!\s+(?:on|ona|ono|one|to|ten|ta|te|przepis|ustawa|się)(?![\p{L}\p{N}]))/iu;

// Who speaks to the court rather than for it: the referring court of a question of law, the
// participants of a constitutional review, an organ answering a complaint.
const PARTICIPANT = new RegExp(
  [
    `\\b(?:sąd\\s+pytający|pytający\\s+sąd)(?![\\p{L}\\p{N}])`,
    `^\\s*(?:\\p{L}+,?\\s+){0,2}(?:prokurator\\s+generalny|rzecznik\\s+praw\\s+obywatelskich|marszałek\\s+sejmu|sejm|minister\\p{L}*|prezes\\s+rady\\s+ministrów|wnioskodawc\\p{L}*|skarżąc\\p{L}*|uczestni\\p{L}*)(?![\\p{L}\\p{N}]).{0,140}?(?<![\\p{L}\\p{N}])(?:zaj\\p{L}*\\s+stanowisko|wni\\p{L}*|wnosi\\p{L}*|wskaza\\p{L}*|wskazuje|stwierdzi\\p{L}*|podkreśli\\p{L}*|uzna\\p{L}*|uważa\\p{L}*|twierdzi\\p{L}*|zarzuci\\p{L}*|podni\\p{L}*|przedstawi\\p{L}*)`
  ].join("|"),
  "iu"
);

// The authority adopting or rejecting a party's view ("Sąd przychylił się do stanowiska
// powoda", "Słusznie skarżący podnosi", "Należy zgodzić się z apelującym", "Zarzuty apelacji
// okazały się zasadne"): the authority's own voice, though the sentence names the party.
const ENDORSEMENT = new RegExp(
  [
    `^\\s*(?:\\p{L}+,?\\s+){0,2}?(?:słusznie|trafnie|zasadnie|prawidłowo|niesłusznie|nietrafnie|niezasadnie|bezzasadnie|bezpodstawnie|chybion\\p{L}*\\s+jest|rację\\s+ma\\p{L}*|ma\\p{L}*\\s+rację|nie\\s+ma\\p{L}*\\s+racji)(?![\\p{L}\\p{N}])`,
    `\\b(?:należy|trzeba|wypada|można)\\s+(?:więc\\s+|zatem\\s+|w\\s+pełni\\s+)?(?:się\\s+)?(?:zgodzić|podzielić|przyznać\\s+rację|odmówić\\s+racji)`,
    `\\bnie\\s+sposób\\s+(?:(?:się\\s+)?zgodzić|odmówić\\s+racji|podzielić)`,
    `\\b(?:sąd|izba|trybunał|organ|prezes)(?:\\s+[\\p{L}.]+){0,4}?\\s+(?:nie\\s+)?(?:przychyl\\p{L}*|podziel\\p{L}*|podziela|zgodzi\\p{L}*|zgadza|aprobuje|zaaprobowa\\p{L}*|uwzględni\\p{L}*|odrzuci\\p{L}*|przyj\\p{L}*\\s+za\\s+własn\\p{L}*)`,
    `\\b(?:stanowisk\\p{L}*|argumentacj\\p{L}*|twierdzeni\\p{L}*|zarzut\\p{L}*|wywod\\p{L}*|pogląd\\p{L}*|apelacj\\p{L}*|kasacj\\p{L}*|skarg\\p{L}*|odwołani\\p{L}*|zażaleni\\p{L}*|wnios\\p{L}*)(?:\\s+[\\p{L}.]+){0,4}?\\s+(?:nie\\s+)?(?:zasługuj\\p{L}*\\s+na\\s+(?:aprobatę|uwzględnienie|podzielenie|akceptację)|okazał\\p{L}*\\s+się\\s+(?:częściowo\\s+)?(?:zasadn|bezzasadn|niezasadn|trafn|chybion|słuszn|uzasadnion)\\p{L}*|(?:jest|są|był\\p{L}*)\\s+(?:częściowo\\s+)?(?:zasadn|bezzasadn|niezasadn|trafn|nietrafn|chybion|słuszn|niesłuszn|uzasadnion|nieuzasadnion)\\p{L}*)`
  ].join("|"),
  "iu"
);
// A sentence that opens as a party's report stays the party's, whatever court it describes
// ("Skarżący zarzucił, że Sąd nie uwzględnił wniosku"); an evaluative opening is the authority's.
const ENDORSEMENT_LEAD =
  /^\s*(?:\p{L}+,?\s+){0,2}?(?:słusznie|trafnie|zasadnie|prawidłowo|niesłusznie|nietrafnie|niezasadnie|bezzasadnie|bezpodstawnie|rację\s+ma\p{L}*|nie\s+ma\p{L}*\s+racji|(?:należy|trzeba|wypada)\s+(?:więc\s+|zatem\s+)?(?:się\s+)?(?:zgodzić|podzielić|przyznać\s+rację|odmówić\s+racji))(?![\p{L}\p{N}])/iu;
const PARTY_OPENING = new RegExp(
  `${LEAD}(?:w\\s+(?:pozwie|skardze|apelacji|kasacji|odwołaniu|zażaleniu|sprzeciwie|odpowiedzi)|(?:zdaniem|według|w\\s+ocenie|w\\s+opinii)\\s+${PARTY_ACTOR}|(?:[\\p{L},]+\\s+){0,4}?${PARTY_ACTOR}\\p{L}*(?:\\s+[\\p{L}.()\\d]+){0,4}\\s+${PARTY_VERB})`,
  "iu"
);
// "Skarżący trafnie zarzuca", "W skardze kasacyjnej słusznie podniesiono": the verdict on the ground.
const ENDORSED_GROUND =
  /^.{0,80}?(?<![\p{L}\p{N}])(?:słusznie|trafnie|zasadnie|niesłusznie|nietrafnie|niezasadnie|bezzasadnie|bezpodstawnie)\s+(?:\p{L}+\s+){0,2}?(?:podn\p{L}*|zarzuc\p{L}*|zarzuci\p{L}*|wskaz\p{L}*|twierdz\p{L}*|wywod\p{L}*|kwestionu\p{L}*|kwestionowa\p{L}*|argumentu\p{L}*|domaga\p{L}*)/iu;
const endorses = (sentence: string): boolean =>
  ENDORSEMENT_GATE.test(sentence) &&
  (ENDORSEMENT_LEAD.test(sentence) || ENDORSED_GROUND.test(sentence) || (!PARTY_OPENING.test(sentence) && ENDORSEMENT.test(sentence)));
const authoritySpeaks = (sentence: string): boolean => AUTHORITY_GATE.test(sentence) && !PARTY_OPENING.test(sentence) && AUTHORITY.test(sentence);
const ENDORSEMENT_GATE = /słuszn|trafn|zasadn|prawidłow|bezpodstawn|chybion|racj|zgodzić|zgadza|podziel|przychyl|aprob|uwzględni|odrzuci|własn|zasługuj|okazał/iu;

// Cheap keyword gates: the full patterns run only on sentences that can match them.
const PARTY_GATE = /skarż|powod|powód|pozwan|odwołuj|apel|obroń|obrońc|oskarż|obwin|wniosk|uczestn|wnosz|zamawiaj|przystęp|wierzyc|dłużn|administr|bank|rząd|prokur|zdaniem|według|ocenie|opinii|zarzu|zaznaczyć|wniosek|stanowisk|organ|pozwie|skard|kasacj|zażal|sprzeciw|odwoła|piśmie|postępowaniu\s+głównym/iu;
const AUTHORITY_GATE = /zważ|sąd|izb|trybunał|prezes|organ|dyrektor|ocen|rozważa|zarzut|należy|apelacj|kasacj|skarg|odwołani|zażaleni|stanowisk|wbrew|pogląd|sposób|zwięźle/iu;
const gated = (gate: RegExp, pattern: RegExp): RegExp => ({ test: (text: string) => gate.test(text) && pattern.test(text) }) as RegExp;
const OPERATIVE_GATE = /orzeka|postanawia|oddala|uchyla|zasądza|umarza|uwzględnia|odrzuca|nakłada|nakazuje|zobowiązuje|stwierdza|zmienia|uniewinnia|odmawia/iu;
const PARTICIPANT_GATE = /pytając|prokurator|rzecznik|marszałek|sejm|minister|prezes\s+rady|wnioskodawc|skarżąc|uczestni/iu;
const isOperative = (sentence: string): boolean => OPERATIVE_GATE.test(sentence.slice(0, 120)) && OPERATIVE.test(sentence);

const ROLE_MARKERS: Array<[RegExp, PassageRole]> = [
  [/^\s*zdanie\s+odrębne/iu, "ZDANIE ODRĘBNE"],
  [/stanowisk\p{L}*[^.]{0,160}?\bjest\s+(?:nie)?prawidłow\p{L}*/iu, "ROZSTRZYGNIĘCIE"],
  [/^\s*(?:sentencja|teza)(?![\p{L}\p{N}])/iu, "TEZA"],
  [{ test: isOperative } as RegExp, "ROZSTRZYGNIĘCIE"],
  [{ test: endorses } as RegExp, "OCENA ORGANU ORZEKAJĄCEGO"],
  [gated(PARTICIPANT_GATE, PARTICIPANT), "STANOWISKO STRONY"],
  [{ test: authoritySpeaks } as RegExp, "OCENA ORGANU ORZEKAJĄCEGO"],
  [gated(PARTY_GATE, PARTY), "STANOWISKO STRONY"]
];

// Court levels, to tell the issuing court's own view from the one it reviews: "Sąd Okręgowy
// uznał" in a Supreme Court cassation judgment is the reviewed view, not the holding.
const COURT_LEVELS: Array<[RegExp, number]> = [
  [/(?<![\p{L}\p{N}])Sąd(?:u|em)?\s+Najwyższ\p{L}*|(?<![\p{L}\p{N}])Naczeln\p{L}*\s+Sąd\p{L}*\s+Administracyjn\p{L}*/iu, 4],
  [/(?<![\p{L}\p{N}])Sąd(?:u|em)?\s+Apelacyjn\p{L}*|(?<![\p{L}\p{N}])Wojewódzk\p{L}*\s+Sąd\p{L}*\s+Administracyjn\p{L}*/iu, 3],
  [/(?<![\p{L}\p{N}])Sąd(?:u|em)?\s+Okręgow\p{L}*|(?<![\p{L}\p{N}])Krajow\p{L}*\s+Izb\p{L}*\s+Odwoławcz\p{L}*/iu, 2],
  [/(?<![\p{L}\p{N}])Sąd(?:u|em)?\s+Rejonow\p{L}*/iu, 1]
];

function issuingLevel(text: string): number | null {
  const head = text.slice(0, 600);
  let best: { at: number; level: number } | null = null;
  for (const [pattern, level] of COURT_LEVELS) {
    const at = head.search(pattern);
    if (at >= 0 && (!best || at < best.at)) best = { at, level };
  }
  return best?.level ?? null;
}

/** The sentence names a court below the issuing one as the one that held something. */
function lowerCourtView(sentence: string, level: number): boolean {
  if (!/sąd/iu.test(sentence.slice(0, 120))) return false;
  const found = /(?<![\p{L}\p{N}])(sąd\p{L}*(?:\s+(?!uznał|uznała|przyjął|przyjęła|stwierdził|stwierdziła|ustalił|ustaliła|ocenił|oceniła|wskazał|wskazała|doszedł|doszła|zważył|orzekł|wyraził|oddalił|zasądził|uwzględnił|uchylił|zmienił|umorzył)[\p{L}()]+\.?){0,4}?)(?:,\s+[^,.;]{3,80}?)?,?\s+(?:uznał|uznała|przyjął|przyjęła|stwierdził|stwierdziła|ustalił|ustaliła|ocenił|oceniła|wskazał|wskazała|doszedł|doszła|zważył|orzekł|wyraził|oddalił|zasądził|uwzględnił|uchylił|zmienił|umorzył)(?![\p{L}\p{N}])/iu.exec(sentence);
  if (!found || found.index > 60) return false;
  const subject = found[1]!;
  if (/(?<![\p{L}\p{N}])(?:słusznie|trafnie|prawidłowo|zasadnie|niesłusznie|nietrafnie|nieprawidłowo|błędnie|wadliwie|bezpodstawnie|wbrew)(?![\p{L}\p{N}])/iu.test(sentence)) return false;
  if (/(?<![\p{L}\p{N}])(?:meriti|pierwszej\s+instancji|I\s+instancji|niższej\s+instancji)(?![\p{L}\p{N}])/iu.test(subject)) return level >= 2;
  if (/\bodwoławcz\p{L}*|\bdrugiej\s+instancji|(?<![\p{L}\p{N}])II\s+instancji/iu.test(subject)) return level === 4;
  const named = COURT_LEVELS.find(([pattern]) => pattern.test(subject))?.[1];
  return named !== undefined && named < level;
}

const LOWER: PassageRole = "OCENA ORGANU LUB SĄDU NIŻSZEJ INSTANCJI";
const OWN: PassageRole = "OCENA ORGANU ORZEKAJĄCEGO";
const PARTY_ROLE: PassageRole = "STANOWISKO STRONY";

// ---- The boundary of the court's own reasoning (after Leksio read_document_text) ----

const escape = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const flexible = (value: string): string => escape(value).replace(/\s+/gu, "\\s+");

/** The deciding court's name without its seat ("Wojewódzki Sąd Administracyjny w Gliwicach" to
 * "Wojewódzki Sąd Administracyjny"); also a copy's glued "Sąd Apelacyjnywe Wrocławiu". */
export function courtName(court: string): string {
  return String(court ?? "")
    .replace(/(Apelacyjny|Okręgowy|Rejonowy|Administracyjny|Najwyższy)(we?)(?=\s)/gu, "$1 $2")
    .split(/\s+we?\s+/u)[0]!
    .trim();
}

/** The level of a court by its name (4 SN/NSA, 3 SA/WSA, 2 SO/KIO, 1 SR), else null. */
export function courtLevel(court: string): number | null {
  const name = courtName(court);
  return COURT_LEVELS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

const LEVEL_NAMES: Record<number, string[]> = {
  4: ["Sąd Najwyższy", "Naczelny Sąd Administracyjny"],
  3: ["Sąd Apelacyjny", "Wojewódzki Sąd Administracyjny"],
  2: ["Sąd Okręgowy", "Krajowa Izba Odwoławcza"],
  1: ["Sąd Rejonowy"]
};
const GENITIVE: Record<string, string> = {
  "Sąd Najwyższy": "Sądu Najwyższego",
  "Naczelny Sąd Administracyjny": "Naczelnego Sądu Administracyjnego",
  "Sąd Apelacyjny": "Sądu Apelacyjnego",
  "Wojewódzki Sąd Administracyjny": "Wojewódzkiego Sądu Administracyjnego",
  "Sąd Okręgowy": "Sądu Okręgowego",
  "Krajowa Izba Odwoławcza": "Krajowej Izby Odwoławczej",
  "Sąd Rejonowy": "Sądu Rejonowego"
};
// Paragraph numbering of a structured reasoning ("4.", "1.2.", "II.", "a)"); a year ("2009 r.") is not one.
const NUMBERING = /^\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]|[IVX]{1,4}\.|[a-z]\))\s*/u;
const unnumbered = (line: string): string => line.replace(NUMBERING, "");

/** The pattern of the paragraph that opens the deciding court's own considerations: "Sąd
 * Najwyższy zważył", "Wojewódzki Sąd Administracyjny w Krakowie zważył", "z w a ż y ł",
 * "zważono, co następuje", "Zdaniem orzekającego", "Skarga kasacyjna nie zasługuje na
 * uwzględnienie". A court of a lower level than the deciding one ("Sąd Okręgowy zważył" in an
 * appeal judgment of a Sąd Apelacyjny) does not open it. */
export function ownReasoningBoundary(court: string, level: number | null = courtLevel(court)): RegExp {
  const name = courtName(court);
  const named = new Set<string>([...(name ? [name] : []), ...(LEVEL_NAMES[level ?? 0] ?? [])]);
  if (level === null || level === 4) for (const top of LEVEL_NAMES[4]!) named.add(top);
  if (level === null) named.add("Wojewódzki Sąd Administracyjny");
  named.add("Krajowa Izba Odwoławcza");
  const courts = [...named].map(flexible).join("|");
  const genitives = [...named].map((item) => GENITIVE[item]).filter(Boolean).map((item) => flexible(item!));
  const appellate = level === 2 || level === 3 ? "|Sąd\\s+(?:odwoławczy|drugiej\\s+instancji|II\\s+instancji)" : "";
  const seat = "(?:\\s+we?\\s+\\p{Lu}[\\p{L}-]*(?:[\\s-]+\\p{Lu}[\\p{L}-]*){0,2})?(?:\\s+w\\s+składzie[^.]{0,80}?)?,?";
  const verb = "(?:roz)?z\\s?w\\s?a\\s?ż\\s?y\\s?ł\\p{L}*(?![\\p{L}\\d])";
  return new RegExp(
    [
      // The deciding court by name: any continuation ("Sąd Najwyższy zważył, że kasacja ...").
      `^(?:[^.;:]{0,80}?[\\s,])?(?:${courts}|Izba|Trybunał(?:\\s+Konstytucyjny)?${appellate})${seat}\\s+${verb}`,
      // A bare "Sąd zważył" only as a heading ("co następuje", a colon, the line's end).
      `(?:^|[.]\\s)Sąd${seat}\\s+${verb}(?:,?\\s*co\\s+następuje|\\s*[:.;]|\\s*$)`,
      `^(?:[^.;:]{0,80}?[\\s,])?(?:zważono|rozważono|zważyć\\s+należ\\p{L}*|należ\\p{L}*\\s+(?:było\\s+)?zważyć)(?![\\p{L}\\d])`,
      `^(?:Zdaniem|W\\s+ocenie)\\s+(?:(?:składu\\s+)?orzekającego|Sądu\\s+orzekającego${genitives.length ? `|${genitives.join("|")}` : ""})(?![\\p{L}\\d])`,
      "^(?:Wszystkie\\s+|Obie\\s+)?(?:Skarg\\p{L}*\\s+kasacyjn\\p{L}*|Kasacj\\p{L}*|Zażaleni\\p{L}*|Apelacj\\p{L}*|Skarg\\p{L}*|Odwołani\\p{L}*|Wnios\\p{L}*|Środ\\p{L}*\\s+odwoławcz\\p{L}*)" +
        "(?:\\s+(?!nie(?![\\p{L}])|jest(?![\\p{L}])|są(?![\\p{L}])|był)[\\p{L}.]+){0,3}?\\s+(?:nie\\s+)?" +
        "(?:zasługiw?\\p{L}*|(?:jest|są|był\\p{L}*)\\s+(?:częściowo\\s+)?(?:zasadn|bezzasadn|niezasadn|oczywiście|pozbawion|nieuzasadnion|uzasadnion)|okazał\\p{L}*\\s+się|ma\\p{L}*\\s+uzasadnion|podlega\\p{L}*\\s+(?:oddaleniu|odrzuceniu|uwzględnieniu))"
    ].join("|"),
    "iu"
  );
}

/** The index of the line that opens the court's own considerations, after `from`, before a dissent; else -1. */
export function boundaryLine(lines: string[], court: string, level: number | null, from = 0): number {
  const pattern = ownReasoningBoundary(court, level);
  for (let index = from + 1; index < lines.length; index += 1) {
    const line = unnumbered(lines[index]!.trim());
    if (/^zdanie\s+odrębne/iu.test(line)) return -1;
    if (pattern.test(line)) return index;
  }
  return -1;
}

// ---- Who speaks before the boundary: the reviewed body and the parties ----

// A body below the deciding court: a court of a lower level, the first instance, an
// administrative organ or a court clerk (referendarz) whose order is reviewed.
const LOWER_ACTOR =
  /(?<![\p{L}\p{N}])(?:sąd\p{L}*(?:\s+(?:pierwszej|I|niższej)\s+instancji|\s+meriti|\s+(?:rejonow|okręgow|apelacyjn)\p{L}*)|wojewódzk\p{L}*\s+sąd\p{L}*\s+administracyjn\p{L}*|WSA|organ\p{L}*|samorządow\p{L}*\s+kolegi\p{L}*\s+odwoławcz\p{L}*|SKO|dyrektor\p{L}*\s+(?:izby|krajowej|oddziału|regionalnej)|referendarz\p{L}*|krajow\p{L}*\s+izb\p{L}*\s+odwoławcz\p{L}*|burmistrz\p{L}*|wójt\p{L}*|prezydent\p{L}*\s+miasta|starost\p{L}*|wojewod\p{L}*|naczelnik\p{L}*\s+(?:urzędu|pierwszego|drugiego|\p{Lu})|zakład\p{L}*\s+ubezpieczeń|prezes\p{L}*\s+(?:urzędu|UOKiK|URE|UKE|UODO|KRUS))/iu;
const ACTOR_VERB = /^[^.;]{0,60}?(?<![\p{L}])(?:\p{L}{2,}(?:ł|ła|ło|li|ły)|wskazuje|stwierdza|uznaje|podkreśla|zauważa|przyjmuje)(?![\p{L}])/u;

/** The actor named is below the deciding court of the given level. */
function belowLevel(actor: string, level: number): boolean {
  if (/^sąd\p{L}*\s+(?:pierwszej|I|niższej)\s+instancji|^sąd\p{L}*\s+meriti/iu.test(actor)) return level >= 2;
  const named = COURT_LEVELS.find(([pattern]) => pattern.test(actor))?.[1] ?? (/^wojewódzk|^WSA/iu.test(actor) ? 3 : undefined);
  return named === undefined ? true : named < level;
}

/** "Zdaniem organu", "W ocenie referendarza sądowego", "Dla Sądu I instancji": the view of a body below. */
function lowerOpinion(sentence: string, level: number): boolean {
  const lead = /^\s*(?:(?:W\s+)?(?:ocenie|opinii)|Zdaniem|Według|Dla)\s+/iu.exec(sentence);
  if (!lead) return false;
  const actor = LOWER_ACTOR.exec(sentence.slice(lead[0].length, lead[0].length + 80));
  return !!actor && actor.index === 0 && belowLevel(actor[0], level);
}

/** Before the boundary: a body below named as the subject of what it did or held. */
function lowerActorActs(sentence: string, level: number): boolean {
  const head = sentence.slice(0, 110);
  const actor = LOWER_ACTOR.exec(head);
  if (!actor || !belowLevel(actor[0], level)) return false;
  return ACTOR_VERB.test(sentence.slice(actor.index + actor[0].length));
}

// A party's pleading as an act: an appeal brought, a decision challenged, the grounds of a
// complaint ("Apelacja obrońcy zarzuciła", "W punkcie 2 petitum skargi kasacyjnej").
const PLEADING_ACT = new RegExp(
  [
    "(?<![\\p{L}\\p{N}])(?:wniósł|wniosła|wnieśli|wniosło|złożył\\p{L}*|wywiódł|wywiodła|wywiedli)\\s+(?:\\p{L}+\\s+){0,2}?(?:odwołanie|apelację|apelacje|skargę|zażalenie|kasację|sprzeciw|pozew|wniosek)(?![\\p{L}])",
    "(?<![\\p{L}\\p{N}])zaskarży(?:ł|ła|li|ło)(?![\\p{L}\\p{N}])",
    "^(?:W\\s+konkluzji\\s+|Podnosząc\\s+(?:powyższe\\s+)?zarzuty,?\\s+)?(?:apelacj|kasacj|skarg|zażaleni|odwołani|sprzeciw|pozew|pozw|wnios)\\p{L}*(?:\\s+\\S+){0,5}?(?:\\s+|\\)\\s*)(?:zarzuc\\p{L}*|wnosi\\p{L}*|domaga\\p{L}*|podnos\\p{L}*|podnies\\p{L}*|kwestionu\\p{L}*)",
    "^W\\s+(?:punkcie|pkt)\\s+\\S+\\s+(?:petitum\\s+)?(?:skargi|apelacji|kasacji|zażalenia|odwołania)",
    "^(?:W\\s+)?(?:petitum|uzasadnieni\\p{L}*)\\s+(?:skargi|apelacji|kasacji|zażalenia|odwołania|pozwu|sprzeciwu|wniosku)",
    "^Zaskarżon\\p{L}*\\s+(?:orzeczeniu|wyrokowi|postanowieniu|decyzji)\\s+zarzucono"
  ].join("|"),
  "iu"
);
const PARTIES_LEKSIO = "Skarżąc\\p{L}*|Powod\\p{L}*|Powód|Powódk\\p{L}*|Pozwan\\p{L}*|Wnioskodawc\\p{L}*|Uczestni\\p{L}*|Pełnomocni\\p{L}*|Obrońc\\p{L}*|Prokurator\\p{L}*|Oskarżyciel\\p{L}*|Oskarżon\\p{L}*|Skazan\\p{L}*|Kasator\\p{L}*|Odwołując\\p{L}*|Wnosząc\\p{L}*|Strona skarżąca|Autor\\p{L}* (?:skargi|kasacji|zażalenia|apelacji)";
const PLEADINGS = "skardze kasacyjnej|skardze|kasacji|zażaleniu|apelacji|odwołaniu|odpowiedzi na (?:skargę kasacyjną|skargę|kasację|apelację|zażalenie)|piśmie procesowym|wniosku";
// Leksio's paragraph opening of a party's report.
const PARTY_LINE = new RegExp(`^(?:W\\s+(?:${PLEADINGS})(?![\\p{L}\\d])|(?:${PARTIES_LEKSIO})(?![\\p{L}\\d])[^.]{0,200}?(?<![\\p{L}\\d])(?:zarzuc|wni(?:ósł|osł|esie)|wnosi|podn(?:iósł|iosł|osi)|domaga|twierdzi|wskaza|wskazuje|argument|zakwestionow|kwestionuje)|(?:W ocenie|Zdaniem|Według)\\s+(?:${PARTIES_LEKSIO}|skarżąc|autora))`, "iu");
const OTHER_BODIES = "Sąd(?:u|em)? (?:Rejonow\\p{L}*|Okręgow\\p{L}*|Apelacyjn\\p{L}*|pierwszej instancji|drugiej instancji|I instancji|II instancji|odwoławcz\\p{L}*|meriti)|Wojewódzki\\p{L}* Sąd\\p{L}* Administracyjn\\p{L}*|WSA|Organ\\p{L}* (?:pierwszej|I|drugiej|II|odwoławcz\\p{L}*)|organ\\p{L}*|Samorządow\\p{L}* Kolegi\\p{L}* Odwoławcz\\p{L}*|Dyrektor\\p{L}* (?:Izby|Krajowej)|Prezes\\p{L}* (?:UOKiK|URE|UKE|UODO)|Krajow\\p{L}* Izb\\p{L}* Odwoławcz\\p{L}*|Izb\\p{L}* (?:pierwszej instancji|I instancji)";
// Leksio's paragraph opening of the reviewed decision.
const LOWER_COURT_LINE = new RegExp(`^(?:(?:${OTHER_BODIES})(?![\\p{L}\\d])|(?:W\\s+)?uzasadnieni\\p{L}*\\s+(?:zaskarżon|wyroku|postanowienia|decyzji|uchwały)|Zaskarżon\\p{L}*\\s+(?:wyrokiem|postanowieniem|decyzją)|(?:Wyrokiem|Postanowieniem|Decyzją)\\s+z\\s+(?:dnia\\s+)?\\d|(?:W ocenie|Zdaniem|Według)\\s+(?:${OTHER_BODIES}))`, "iu");

// Headings of a structured reasoning ("1. Wyrok Sądu pierwszej instancji", "2. Skarga
// kasacyjna"): the role holds over the section's paragraphs until the next heading.
const HEADING_LOWER = /^(?:(?:Wyrok|Postanowienie|Uzasadnienie\s+wyroku|Rozstrzygnięcie|Stanowisko)\s+(?:Sądu|sądu|WSA)\s+(?:pierwszej|I)\s+instancji|Decyzj\p{L}*\s+organ\p{L}*(?:\s+\p{L}+){0,3}|Zaskarżon\p{L}*\s+(?:wyrok|postanowienie|decyzja)|Postępowanie\s+(?:przed\s+)?(?:sądem|Sądem)\s+(?:pierwszej|I)\s+instancji|Dotychczasowy\s+przebieg\s+postępowania|Stan\s+sprawy)\.?$/iu;
const HEADING_PARTY = /^(?:Skarga(?:\s+kasacyjna)?|Kasacja|Zażalenie|Apelacja|Odwołanie|Sprzeciw|Odpowiedź\s+na\s+(?:skargę(?:\s+kasacyjną)?|kasację|apelację|zażalenie|odwołanie)|Stanowisk\p{L}*\s+stron\p{L}*|Zarzuty(?:\s+\p{L}+){0,3}|Pism\p{L}*\s+procesow\p{L}*(?:\s+\p{L}+){0,3})\.?$/iu;
function headingRole(line: string): PassageRole | null {
  const plain = unnumbered(line.trim());
  if (plain.length > 70) return null;
  return HEADING_LOWER.test(plain) ? LOWER : HEADING_PARTY.test(plain) ? PARTY_ROLE : null;
}

const LIST_ITEM = /^\s*(?:[•\-–—*▪]|\d{1,2}[.)]|[a-z]\)|[IVX]{1,4}\.)\s/u;
const QUOTE_OPEN = /[„“«]/gu;
const QUOTE_CLOSE = /[”»"]/gu;
const PARTY_GOES_ON = /^\s*(?:\p{L}+,?\s+){0,4}?(?:podni\p{L}*|wni\p{L}*|zarzuci\p{L}*|argumentowa\p{L}*|twierdzi\p{L}*|wywodzi\p{L}*|wywi\p{L}*|domaga\p{L}*|akcentowa\p{L}*)(?![\p{L}\p{N}])/iu;
const SENTENCE_END = /(?<=[.;!?])(?<!(?:^|[\s(])\p{Lu}\.)(?<!(?<![\p{L}\p{N}])(?:r|art|ust|pkt|poz|sygn|nr|tj|np|tzw|ok|zm|Dz|U|par|lit|godz|zł|ww|t|k|p|c|s|w|m\.in)\.)\s+/u;

export type AttributedSentence = { role: PassageRole; text: string; line: number };
export type Attribution = { sentences: AttributedSentence[]; boundary: number; level: number | null };

/** One attribution of a ruling's lines (paragraphs). The sentence rules of the semantic check
 * (party openings, endorsements, operative verbs, lower courts by level, quotations, dissent)
 * run on every line; an explicit boundary of the court's own considerations (Leksio) sets
 * where the court's voice begins: before it, what a body below held is its view and an
 * authority's verb is the reviewed body's, not the deciding court's; from it on, the court's
 * assessment is the default and a party's or a lower body's view is a recalled passage that
 * holds to the end of its paragraph. Without a boundary the sentence rules alone decide. */
/** The deciding court's level: from its name, else from the first court the text names. */
export function rulingLevel(court: string, text: string): number | null {
  return courtLevel(court) ?? issuingLevel(text);
}

const REASONING_HEADING = /^\s*(?:uzasadnienie\s*$|U\s?Z\s?A\s?S\s?A\s?D\s?N\s?I\s?E\s?N\s?I\s?E(?![\p{L}]))/iu;

/** `reasoning`: the lines are the reasoning alone (its first line the heading, if any); for a
 * whole document the part before the reasoning's heading (operative part, thesis) is never
 * read as the reviewed body's. Without such a heading in a whole document no line is. */
export function attributeLines(lines: string[], court = "", text = lines.join("\n"), reasoning = false): Attribution {
  const level = rulingLevel(court, text);
  const found = lines.findIndex((line) => REASONING_HEADING.test(line));
  const heading = reasoning ? Math.max(0, found) : found;
  const boundary = boundaryLine(lines, court, level, Math.max(0, heading));
  const out: AttributedSentence[] = [];
  let current: PassageRole = "INNE";
  let assessing = false;
  let dissent = false;
  let quoteDepth = 0;
  let quoteRole: PassageRole = "INNE";
  let carry = false;
  let quoteLines = 0;
  let section: PassageRole | null = null;
  let colon: PassageRole | null = null;
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    // Before the boundary and after the reasoning's heading: the operative part and a thesis keep their own roles.
    const pre = boundary >= 0 && (heading >= 0 || reasoning) && index > heading && index < boundary;
    if (index === boundary) {
      assessing = true;
      current = OWN;
      section = null;
      colon = null;
    }
    quoteLines = quoteDepth > 0 ? quoteLines + 1 : 0;
    if (quoteLines > 3) quoteDepth = 0;
    const continued = index > 0 && !/[.:;!?]\s*$/u.test(lines[index - 1]!) && /^\s*[\p{Ll}\d(„]/u.test(line) && !NUMBERING.test(line) && !headingRole(lines[index - 1]!);
    const headed = pre || boundary < 0 ? headingRole(line) : null;
    if (headed) {
      section = headed;
      colon = null;
    }
    const reported = current === PARTY_ROLE || current === LOWER;
    if (REASONING_HEADING.test(line) && !dissent) current = "INNE";
    if (!dissent && !continued && !carry && !LIST_ITEM.test(line) && !(current === PARTY_ROLE && PARTY_GOES_ON.test(line)) && index !== boundary) {
      if (reported || pre) current = assessing ? OWN : (colon ?? section ?? "INNE");
    }
    const parts = unnumbered(line).split(SENTENCE_END).map((sentence) => sentence.trim()).filter(Boolean);
    parts.forEach((raw, position) => {
      const sentence = raw;
      const inQuote = quoteDepth > 0;
      quoteDepth = Math.max(0, quoteDepth + (raw.match(QUOTE_OPEN)?.length ?? 0) - (raw.match(QUOTE_CLOSE)?.length ?? 0));
      if (dissent) return void out.push({ role: "ZDANIE ODRĘBNE", text: raw, line: index });
      if (inQuote) return void out.push({ role: quoteRole, text: raw, line: index });
      if (index === boundary || headed) {
        if (quoteDepth > 0) quoteRole = current;
        return void out.push({ role: headed ?? OWN, text: raw, line: index });
      }
      let marked = ROLE_MARKERS.find(([pattern]) => pattern.test(sentence))?.[1];
      if (marked === "ROZSTRZYGNIĘCIE" && (assessing || pre) && isOperative(sentence)) marked = undefined;
      if (marked === "ZDANIE ODRĘBNE") {
        dissent = true;
        return void out.push({ role: marked, text: raw, line: index });
      }
      const endorsed = marked === OWN && endorses(sentence);
      const goesOn = current === PARTY_ROLE && PARTY_GOES_ON.test(sentence);
      const pleading = PLEADING_ACT.exec(sentence);
      const bodyFirst = pre && level !== null && pleading !== null && pleading.index > 0 && lowerActorActs(sentence.slice(0, pleading.index), level);
      if (!endorsed && !goesOn && !bodyFirst && (marked === undefined || marked === OWN || (pre && marked === "INNE")) && pleading) marked = PARTY_ROLE;
      if (bodyFirst && marked === PARTY_ROLE) marked = undefined;
      if (level !== null && !endorsed && !goesOn && marked !== PARTY_ROLE) {
        if (lowerOpinion(sentence, level)) marked = LOWER;
        else if ((marked === OWN || marked === undefined) && lowerCourtView(sentence, level)) marked = LOWER;
        else if (pre && marked !== "ROZSTRZYGNIĘCIE" && marked !== "TEZA" && (LOWER_COURT_LINE.test(sentence) || lowerActorActs(sentence, level))) marked = LOWER;
      }
      if (pre) {
        if (marked === undefined && (position === 0 && PARTY_LINE.test(sentence) || PARTY_ANYWHERE.test(sentence))) marked = PARTY_ROLE;
        // The organ that brought a cassation appeal is a party ("2. Skarga kasacyjna ... Zdaniem organu").
        const actor = LOWER_ACTOR.exec(sentence.slice(0, 110))?.[0];
        if (marked === LOWER && section === PARTY_ROLE && actor && !/^(?:sąd|wojewódzk|WSA)/iu.test(actor)) marked = PARTY_ROLE;
        // An interpretation-style verdict ("stanowisko skarżącego jest nieprawidłowe") is the reviewed body's here.
        if (marked === "ROZSTRZYGNIĘCIE" && !isOperative(sentence)) marked = OWN;
        // Before the court's own considerations an authority's verb is the reviewed body's.
        if (marked === OWN) marked = section ?? colon ?? (/(?<![\p{L}])(?:sąd|organ|referendarz|izb|kolegi)/iu.test(sentence.slice(0, 120)) ? LOWER : "INNE");
        if (position === 0 && marked && marked !== section && marked !== colon && colon) colon = null;
      } else if (marked === OWN && !endorsed) assessing = true;
      if (marked) current = marked;
      if (quoteDepth > 0) quoteRole = current;
      out.push({ role: current, text: raw, line: index });
    });
    // A line that announces what follows ("zarzucając:", "Sąd Okręgowy ustalił:") carries its role.
    carry = current === PARTY_ROLE && /(?::\s*$|^\s*(?:zarzut|wniosek)\s*$)/iu.test(line);
    if (pre && current === LOWER && /:\s*$/u.test(line) && line.length <= 160) colon = LOWER;
  });
  return { sentences: out, boundary, level };
}

/** The text in sentences, each with the role of the passage it stands in. Once the
 * authority's own assessment has begun, a party marker holds to the end of its paragraph
 * (and the list items it introduces): the authority recalls a ground, then answers it.
 * A sentence inside a quotation keeps the role of the sentence that opened it. */
export function passageRoles(text: string, court = ""): Array<{ role: PassageRole; text: string }> {
  // Hard line breaks inside a sentence (SAOS, portals) and after an abbreviation join the
  // sentence back; a line that ends a sentence, a heading or a form box stays its own.
  const plain = text
    .replace(/\\[nrt]/g, "\n")
    .replace(/[ \t]*\n+[ \t]*(?=[\p{Ll}\d§(„"])/gu, (gap, at: number, all: string) => {
      const before = all.slice(Math.max(0, at - 8), at);
      const next = all.slice(at + gap.length, at + gap.length + 14);
      if (NUMBERING.test(next) && /^\d/u.test(next)) return gap;
      if (/U\s?Z\s?A\s?S\s?A\s?D\s?N\s?I\s?E\s?N\s?I\s?E\s*$/u.test(all.slice(Math.max(0, at - 24), at))) return gap;
      if (/^(?:orzeka|postanawia|oddala|uchyla|zasądza|umarza|uwzględnia|odrzuca|nakłada|nakazuje|zobowiązuje|stwierdza|zmienia|uniewinnia|odmawia)(?![\p{L}\p{N}])/u.test(next)) return gap;
      if (/[^\n.;:!?☐☒]$/u.test(before)) return " ";
      return /(?:^|[^\p{L}\p{N}])\p{L}{1,5}\.$/u.test(before) && /^[\p{Ll}\d§]/u.test(next) ? " " : gap;
    });
  return attributeLines(plain.split(/\n+/u).filter((line) => line.trim()), court, plain).sentences.map(({ role, text: sentence }) => ({ role, text: sentence }));
}

export type ParagraphRole = "own_reasoning" | "lower_court" | "party_arguments" | "unattributed";
export type ReasoningRoles = Record<ParagraphRole, string | null> & {
  /** Paragraphs of the court's own considerations that recall a party's or a lower body's view. */
  recalled: string | null;
  boundaryParagraph: number | null;
};

const PARAGRAPH_ROLE: Partial<Record<PassageRole, ParagraphRole>> = { [PARTY_ROLE]: "party_arguments", [LOWER]: "lower_court" };

/** The reasoning's paragraphs by author. From the explicit boundary on: the court's own
 * considerations (those that recall a party or a body below are also listed as recalled).
 * Before it, or without one: a paragraph whose sentences name a party or a body below goes to
 * them; nothing else is attributed to the court without a boundary. */
export function reasoningRoles(paragraphs: string[], court = ""): ReasoningRoles {
  const { sentences, boundary } = attributeLines(paragraphs, court, paragraphs.join("\n"), true);
  const byLine = new Map<number, PassageRole[]>();
  for (const sentence of sentences) byLine.set(sentence.line, [...(byLine.get(sentence.line) ?? []), sentence.role]);
  const roles: Record<ParagraphRole | "recalled", string[]> = { own_reasoning: [], lower_court: [], party_arguments: [], unattributed: [], recalled: [] };
  let previous: ParagraphRole | null = null;
  paragraphs.forEach((paragraph, index) => {
    const continued = index > 0 && previous !== null && !/[.:;]\s*$/u.test(paragraphs[index - 1]!) && /^[\p{Ll}\d(„]/u.test(paragraph) && !NUMBERING.test(paragraph) && !headingRole(paragraphs[index - 1]!);
    const first = (byLine.get(index) ?? []).find((role) => role !== "INNE" && role !== "TEZA" && role !== "ROZSTRZYGNIĘCIE");
    let role: ParagraphRole;
    if (boundary >= 0 && index >= boundary) {
      role = "own_reasoning";
      if (index > boundary && !continued && first && PARAGRAPH_ROLE[first]) roles.recalled.push(paragraph);
    } else role = continued ? previous! : (first && PARAGRAPH_ROLE[first]) || "unattributed";
    roles[role].push(paragraph);
    previous = role;
  });
  const join = (items: string[]): string | null => (items.length ? items.join("\n") : null);
  return {
    own_reasoning: join(roles.own_reasoning),
    lower_court: join(roles.lower_court),
    party_arguments: join(roles.party_arguments),
    unattributed: join(roles.unattributed),
    recalled: join(roles.recalled),
    boundaryParagraph: boundary >= 0 ? boundary + 1 : null
  };
}

/** The deciding court a signature names, for its level only ("I FSK 230/14" to NSA, "II SA/Wa 1/20"
 * to a WSA, "I ACa 198/13" to a Sąd Apelacyjny, "VIII Ca 216/13" to a Sąd Okręgowy); "" when the
 * repertory is shared by courts of two levels ("I C 12/20": Sąd Rejonowy or Okręgowy). */
export function courtOfRulingSignature(signature: string): string {
  const match = /^(?:[IVXL]{1,5}\s+)?([A-Z][A-Za-z-]{0,6})(?:\/(\p{Lu}\p{Ll}{0,2}))?\s+\d/u.exec(String(signature ?? "").normalize("NFKC").trim());
  if (!match) return "";
  const [, repertory, seat] = match as unknown as [string, string, string | undefined];
  if (seat) return "Wojewódzki Sąd Administracyjny";
  if (/^(?:OSK|FSK|GSK|OZ|FZ|GZ|OPS|FPS|GPS)$/u.test(repertory)) return "Naczelny Sąd Administracyjny";
  if (/^(?:CSKP?|CNPP?|CZP|KK|KZP|KO|PSKP?|USKP?|UZP|NSN\p{L}*|SDI|DSI)$/u.test(repertory) || courtOfSignature(signature) === "SN") return "Sąd Najwyższy";
  if (/^A(?:Ca|Cz|Ka|Kz|Ko|Kzw|Ua|Uz|Pa|Pz|Ga|Gz|Po)$/u.test(repertory)) return "Sąd Apelacyjny";
  if (/^(?:Ca|Cz|RCa|RCz|Ka|Kz|Kzw|Pa|Pz|Ua|Uz|Ga|Gz|Wz)$/u.test(repertory)) return "Sąd Okręgowy";
  return "";
}
