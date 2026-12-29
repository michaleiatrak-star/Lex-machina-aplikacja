// Kind of a document the user sent (court decision, pleading, contract, evidence...),
// recognised locally from its (pseudonymized) text and images before the model
// runs. The router chooses the skill also by what the user delivers
// (shared/ACTIVATION-MATRIX.md: "dostarcza akta / wyrok / pismo przeciwnika",
// "dostarcza dowody bez pisma"), so the application has to know it.
import { heardLabel } from "./heard-person.js";

export type DocumentCategory =
  | "ORZECZENIE"
  | "PISMO_PROCESOWE"
  | "KORESPONDENCJA"
  | "UMOWA"
  | "DOWOD"
  | "MATERIAL_PRAWNY"
  | "INNE";

export type DocumentKind = {
  kind: string;
  label: string;
  category: DocumentCategory;
  evidence: boolean;
  signals: string[];
};

type Rule = { kind: string; label: string; category: DocumentCategory; evidence: boolean; patterns: RegExp[]; minHits?: number };

// In JavaScript `\b` knows only ASCII letters: after „PROTOKÓŁ” or before „Ł…” it finds no word
// boundary, so the protocol of 16.10.2025 read as "nierozpoznany" and fell out of the fact matrix
// (2026-11-17). Every `\b` of these patterns is the same boundary over Unicode letters.
const WORD = "[\\p{L}\\p{N}_]";
const UNICODE_BOUNDARY = `(?:(?<=${WORD})(?!${WORD})|(?<!${WORD})(?=${WORD}))`;
export function unicodeWordBoundaries(pattern: RegExp): RegExp {
  const source = pattern.source.replace(/(?<!\\)((?:\\\\)*)\\b/gu, (_match, escapes: string) => `${escapes}${UNICODE_BOUNDARY}`);
  return new RegExp(source, pattern.flags.includes("u") ? pattern.flags : `${pattern.flags}u`);
}

// Ordered from the most specific; the head of the document weighs most.
const RULES: Rule[] = [
  // The order's own heading or operative words; "Zaskarżam nakaz zapłaty" of a sprzeciw is not one.
  { kind: "NAKAZ_ZAPLATY", label: "nakaz zapłaty", category: "ORZECZENIE", evidence: false, patterns: [/(?:^|\n)\s*nakaz\s+zapłaty\b/iu, /\bnakazuje\s+(?:pozwan|dłużnik)\p{L}*/iu] },
  { kind: "WYROK", label: "wyrok", category: "ORZECZENIE", evidence: false, patterns: [/(?:^|\n)\s*W\s?Y\s?R\s?O\s?K\b/u, /w\s+imieniu\s+rzeczypospolitej\s+polskiej/iu, /\bsygn\.\s*akt\b/iu], minHits: 2 },
  { kind: "POSTANOWIENIE", label: "postanowienie", category: "ORZECZENIE", evidence: false, patterns: [/(?:^|\n)\s*POSTANOWIENIE\b/u, /\bsygn\.\s*akt\b/iu, /\bpostanawia\b/iu], minHits: 2 },
  { kind: "DECYZJA", label: "decyzja administracyjna", category: "ORZECZENIE", evidence: false, patterns: [/(?:^|\n)\s*DECYZJA\b/u, /\bna\s+podstawie\s+art\.\s*\d+[\s\S]{0,80}(?:k\.p\.a|kodeksu\s+postępowania\s+administracyjnego|ordynacji\s+podatkowej)/iu, /\bpouczenie\b/iu], minHits: 2 },
  // A party's reply or preparatory letter: its heading decides, not the letter it answers.
  { kind: "ODPOWIEDZ_NA_POZEW", label: "odpowiedź na pozew", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*odpowiedź\s+na\s+pozew\b/iu] },
  { kind: "ODPOWIEDZ_NA_SRODEK", label: "odpowiedź na środek zaskarżenia / pismo", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*odpowiedź\s+na\s+(?:apelację|zażalenie|skargę(?:\s+kasacyjną)?|sprzeciw|zarzuty|odwołanie|akt\s+oskarżenia|kasację)(?![\p{L}])/iu] },
  { kind: "PISMO_PRZYGOTOWAWCZE", label: "pismo przygotowawcze / replika", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*(?:pismo\s+przygotowawcze|replika|duplika)\b/iu] },
  { kind: "AKT_OSKARZENIA", label: "akt oskarżenia", category: "PISMO_PROCESOWE", evidence: false, patterns: [/\bakt\s+oskarżenia\b/iu] },
  { kind: "APELACJA", label: "apelacja", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*APELACJA\b/u, /\bwnoszę\s+apelację\b/iu] },
  { kind: "ZAZALENIE", label: "zażalenie", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*ZAŻALENIE\b/u, /\bwnoszę\s+zażalenie\b/iu] },
  { kind: "SPRZECIW", label: "sprzeciw / zarzuty", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*SPRZECIW\b/u, /\bwnoszę\s+sprzeciw\b/iu, /\bzarzuty\s+od\s+nakazu\b/iu] },
  { kind: "ODPOWIEDZ_NA_POZEW", label: "odpowiedź na pozew", category: "PISMO_PROCESOWE", evidence: false, patterns: [/\bodpowiedź\s+na\s+pozew\b/iu] },
  { kind: "POZEW", label: "pozew", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*POZEW\b/u, /\bpozew\s+o\s+\p{L}+/iu, /\bwartość\s+przedmiotu\s+sporu\b/iu] },
  // A party's report of a professional or criminal wrongdoing (zawiadomienie do ORA / rzecznika
  // dyscyplinarnego / prokuratury, skarga dyscyplinarna): the starting letter of a disciplinary
  // or criminal case, read as "nierozpoznany".
  { kind: "ZAWIADOMIENIE", label: "zawiadomienie / skarga o przewinieniu lub przestępstwie", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*(?:ZAWIADOMIENIE|SKARGA\s+DYSCYPLINARNA)\b/iu, /\bzawiadomieni\p{L}*\s+o\s+(?:podejrzeniu\s+)?(?:popełnieni\p{L}*\s+)?(?:przewinieni\p{L}*|przestępstw\p{L}*|deliktu|naruszeni\p{L}*)/iu, /\b(?:rzecznik\p{L}*\s+dyscyplinarn\p{L}*|okręgow\p{L}*\s+rad\p{L}*\s+adwokack\p{L}*|okręgow\p{L}*\s+izb\p{L}*\s+radców|prokuratur\p{L}*)/iu, /\b(?:zawiadamiam|wnoszę\s+o\s+wszczęcie)\b/iu], minHits: 2 },
  // A party's or a professional's explanations in such a case (wyjaśnienia obwinionego / adwokata).
  { kind: "WYJASNIENIA", label: "wyjaśnienia / stanowisko strony", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*WYJAŚNIENIA\b/iu, /\b(?:składam\s+(?:następujące\s+)?wyjaśnienia|w\s+odpowiedzi\s+na\s+(?:wezwanie|zawiadomienie|skargę|pismo)|wyjaśniam,?\s+że|odnosząc\s+się\s+do\s+(?:zarzut|zawiadomieni|skarg)\p{L}*)/iu, /\b(?:rzecznik\p{L}*\s+dyscyplinarn\p{L}*|zawiadomieni\p{L}*|skarg\p{L}*|zarzut\p{L}*)/iu], minHits: 2 },
  { kind: "SKARGA", label: "skarga", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*SKARGA\b/u, /\bwnoszę\s+skargę\b/iu] },
  { kind: "WNIOSEK", label: "wniosek / pismo procesowe", category: "PISMO_PROCESOWE", evidence: false, patterns: [/(?:^|\n)\s*(?:WNIOSEK|PISMO\s+PROCESOWE)\b/u, /\bwnoszę\s+o\b/iu], minHits: 2 },
  { kind: "WEZWANIE", label: "wezwanie", category: "KORESPONDENCJA", evidence: true, patterns: [/\b(?:przedsądowe\s+)?wezwanie\s+do\s+(?:zapłaty|wydania|usunięcia|zaniechania)\b/iu, /(?:^|\n)\s*WEZWANIE\b/u] },
  // Letters of a claim out of court: they repeat the sums and names of other documents.
  { kind: "ODPOWIEDZ_NA_REKLAMACJE", label: "odpowiedź na reklamację", category: "KORESPONDENCJA", evidence: true, patterns: [/(?:^|\n)\s*(?:dotyczy\s*:?\s*)?odpowiedź\s+na\s+(?:Państwa\s+|Pani\s+|Pana\s+)?reklamację\b/iu, /\bODPOWIEDŹ\s+NA\s+REKLAMACJĘ\b/u, /\bw\s+odpowiedzi\s+na\s+(?:złożoną\s+|Państwa\s+|Pani\s+|Pana\s+)?reklamację\b/iu] },
  { kind: "REKLAMACJA", label: "reklamacja", category: "KORESPONDENCJA", evidence: true, patterns: [/(?:^|\n)\s*REKLAMACJA\b/iu, /\bREKLAMACJA\b/u, /\bskładam\p{L}*\s+reklamację\b/iu] },
  // Out-of-court documents between the parties or of a company: analizator-umow-v1 (aneksy,
  // statuty i umowy spółek, uchwały organów spółek, pełnomocnictwa, RODO, oferty, oświadczenia).
  { kind: "ANEKS", label: "aneks do umowy", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*ANEKS\b/u, /\baneks\s+(?:nr\s*\S+\s+)?do\s+umowy\b/iu] },
  { kind: "STATUT", label: "statut / umowa spółki", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*(?:STATUT|UMOWA\s+SPÓŁKI|AKT\s+ZAŁOŻYCIELSKI)\b/u, /\b(?:statut\s+(?:spółki|fundacji|stowarzyszenia|spółdzielni)|umowa\s+spółki\s+(?:z\s+ograniczoną|komandytowej|jawnej|cywilnej|partnerskiej))\b/iu] },
  // A company body's resolution; a resolution of a municipal council is local law (dr-08), not this.
  { kind: "UCHWALA_SPOLKI", label: "uchwała organu spółki", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*UCHWAŁA\b/u, /\b(?:zgromadzeni\p{L}*\s+wspólników|walne\p{L}*\s+zgromadzeni\p{L}*|rad\p{L}*\s+nadzorcz\p{L}*|zarząd\p{L}*\s+spółki|akcjonariuszy|wspólnicy\s+postanawiają)\b/iu], minHits: 2 },
  { kind: "POLITYKA_RODO", label: "polityka prywatności / klauzula informacyjna RODO", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*(?:POLITYKA\s+PRYWATNOŚCI|KLAUZULA\s+INFORMACYJNA|POLITYKA\s+OCHRONY\s+DANYCH)\b/iu, /\badministratorem\s+(?:Twoich\s+|Pani\/?Pana\s+)?danych\s+osobowych\s+jest\b/iu] },
  { kind: "OFERTA", label: "oferta", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*OFERTA\b/u, /\b(?:oferujemy|ważność\s+oferty|warunki\s+(?:płatności|dostawy)|cena\s+(?:netto|brutto))\b/iu], minHits: 2 },
  { kind: "OSWIADCZENIE_WOLI", label: "oświadczenie (wypowiedzenie / odstąpienie / potrącenie)", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*(?:WYPOWIEDZENIE(?:\s+UMOWY)?|OŚWIADCZENIE\s+O\s+(?:ODSTĄPIENIU|WYPOWIEDZENIU|POTRĄCENIU|UCHYLENIU\s+SIĘ))\b/u, /\b(?:niniejszym\s+)?(?:wypowiadam\s+umowę|odstępuję\s+od\s+umowy|oświadczam\s+o\s+(?:odstąpieniu|potrąceniu|wypowiedzeniu))\b/iu] },
  // "Porozumienie stron o rozwiązaniu umowy o pracę" in mixed case, the parties named by role
  // ("Pracodawca i Pracownik zgodnie postanawiają"): read as "nierozpoznany" (user report 2026-11-06).
  { kind: "POROZUMIENIE", label: "porozumienie / ugoda", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*(?:POROZUMIENIE|UGODA)\b|(?:^|\n)\s*(?:porozumienie|ugoda)\s+(?:stron|w\s+sprawie|o\s+)/iu, /\b(?:zawart\p{L}+\s+w\s+dniu|strony\s+(?:zgodnie\s+)?(?:postanawiają|ustalają|oświadczają)|zgodnie\s+postanawiają)\b/iu], minHits: 2 },
  { kind: "REGULAMIN", label: "regulamin", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*REGULAMIN\b/u, /\bregulamin\s+(?:świadczenia|sklepu|serwisu|pracy|wynagradzania)\b/iu] },
  { kind: "UMOWA", label: "umowa", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*UMOWA\b/u, /\bzawart\p{L}*\s+(?:w\s+dniu|(?:w\s+)?[\p{Lu}][\p{L}-]+\s+(?:w\s+)?dni(?:u|a))\b|\bzawart\p{L}*\s+(?:po)?między\b/iu, /\bzwan\p{L}*\s+dalej\b/iu, /\bstrony\s+(?:zgodnie\s+)?postanawiają\b|\bstrony\s+ustalają\b/iu, /§\s*1\b/u], minHits: 2 },
  { kind: "OPINIA_BIEGLEGO", label: "opinia biegłego", category: "DOWOD", evidence: true, patterns: [/\bopinia\s+biegłego\b/iu, /\bbiegł\p{L}+\s+sądow\p{L}+/iu] },
  { kind: "PROTOKOL_PRZESLUCHANIA", label: "protokół przesłuchania / rozprawy (zeznania)", category: "DOWOD", evidence: true, patterns: [/\bprotokół\s+(?:rozprawy|przesłuchania|posiedzenia)\b|(?:^|\n)\s*PROTOKÓŁ\s+(?:ROZPRAWY|PRZESŁUCHANIA|POSIEDZENIA)\b/iu, /(?<![\p{L}])(?:świad\p{L}+|zezna\p{L}+|przesłuchan\p{L}+)/iu], minHits: 2 },
  { kind: "PROTOKOL", label: "protokół", category: "DOWOD", evidence: true, patterns: [/(?:^|\n)\s*PROTOKÓŁ\b/u, /\bprotokół\s+(?:rozprawy|przesłuchania|posiedzenia|odbioru|zdawczo|oględzin|zebrania)\b/iu] },
  { kind: "FAKTURA", label: "faktura / rachunek", category: "DOWOD", evidence: true, patterns: [/\bfaktura(?:\s+vat)?\b/iu, /\bsprzedawca\b[\s\S]{0,400}\bnabywca\b/iu, /\b(?:kwota|razem)\s+(?:brutto|do\s+zapłaty)\b/iu], minHits: 2 },
  { kind: "EMAIL", label: "wiadomość e-mail", category: "KORESPONDENCJA", evidence: true, patterns: [/(?:^|\n)\s*(?:Od|From)\s*:/u, /(?:^|\n)\s*(?:Do|To)\s*:/u, /(?:^|\n)\s*(?:Temat|Subject)\s*:/u], minHits: 2 },
  { kind: "KOMUNIKATOR", label: "SMS / komunikator", category: "KORESPONDENCJA", evidence: true, patterns: [/\b(?:SMS|WhatsApp|Messenger|Signal|Telegram)\b/u, /(?:\n.{0,40}\b\d{1,2}:\d{2}\b.*){4,}/u] },
  { kind: "ZASWIADCZENIE", label: "zaświadczenie / dokumentacja", category: "DOWOD", evidence: true, patterns: [/(?:^|\n)\s*ZAŚWIADCZENIE\b/u, /\b(?:karta\s+informacyjna|historia\s+choroby|epikryza|zaświadczeni\p{L}*\s+lekarski\p{L}*)\b/iu] },
  { kind: "OSWIADCZENIE_STRONY", label: "oświadczenie strony / świadka (pisemne)", category: "DOWOD", evidence: true, patterns: [/(?:^|\n)\s*OŚWIADCZENIE\b/iu, /\b(?:oświadczam,?\s+że|niniejszym\s+oświadczam|świadom\p{L}*\s+odpowiedzialności)\b/iu], minHits: 2 },
  { kind: "PELNOMOCNICTWO", label: "pełnomocnictwo", category: "UMOWA", evidence: false, patterns: [/(?:^|\n)\s*PEŁNOMOCNICTWO\b/u, /\budzielam\s+pełnomocnictwa\b/iu] },
  { kind: "OPINIA_PRAWNA", label: "cudza opinia / analiza prawna", category: "MATERIAL_PRAWNY", evidence: false, patterns: [/\bopinia\s+prawna\b/iu, /\bklucz\s+odpowiedzi\b/iu, /\banaliza\s+prawna\b/iu] }
];

// Documents that set a sum, a quantity or a finding by themselves, named by their title. The PDF
// reader gives a page as one line, and a title is often in mixed case („Oferta handlowa”), so „PROTOKÓŁ
// KOŃCOWY …”, an offer, a cost estimate and a consumption table were unrecognised (report 2026-12-29).
// `title` gives the two ways a title is seen: opening a line in any case, or inside a page read as one
// line, in capitals or as a capitalised noun with its qualifier. No word of a particular trade.
const title = (noun: string, qualifier = ""): RegExp[] => {
  const capital = noun.replace(/(^|\|)(\p{Ll})/gu, (_whole, bar: string, letter: string) => bar + letter.toLocaleUpperCase("pl"));
  const upper = noun.toLocaleUpperCase("pl");
  return [
    new RegExp(`(?:^|\\n)\\s*(?:${noun})(?![\\p{L}])${qualifier ? `\\s+(?:${qualifier})` : ""}`, "iu"),
    new RegExp(`(?<![\\p{L}])(?:${upper})(?![\\p{L}])`, "u"),
    ...(qualifier ? [new RegExp(`(?<![\\p{L}])(?:${capital})\\s+(?:${qualifier})`, "u")] : [])
  ];
};
const SOURCES: Rule[] = [
  { kind: "KOSZTORYS", label: "kosztorys", category: "DOWOD", evidence: true, patterns: title("kosztorys", "do\\s|nr\\b|\\p{L}+(?:owy|czy|ski|cowy)(?![\\p{L}])") },
  { kind: "OFERTA", label: "oferta", category: "UMOWA", evidence: true, patterns: title("oferta", "handlowa|cenowa|nr\\b|na\\s|dla\\s") },
  { kind: "PROTOKOL", label: "protokół", category: "DOWOD", evidence: true, patterns: title("protokół", "(?!rozprawy|posiedzenia|przesłuchania)\\p{L}{4,}") },
  { kind: "ODCZYT_LICZNIKA", label: "odczyt licznika", category: "DOWOD", evidence: true, patterns: title("odczyt|odczyty|stan", "(?:stanu\\s+)?licznik\\p{L}*").filter((pattern) => pattern.source.includes("licznik")) },
  { kind: "POTWIERDZENIE_PLATNOSCI", label: "potwierdzenie płatności / wyciąg", category: "DOWOD", evidence: true, patterns: title("potwierdzenie|wyciąg", "(?:wykonania\\s+)?(?:przelewu|płatności|wpłaty|operacji|transakcji)|z\\s+rachunku|bankowy").filter((pattern) => pattern.source.includes("przelewu")) },
  { kind: "ZESTAWIENIE", label: "zestawienie / rozliczenie", category: "DOWOD", evidence: true, patterns: title("zestawienie|rozliczenie|ewidencja|harmonogram|specyfikacja|lista", "\\p{L}{4,}") },
  { kind: "KARTA_OGLEDZIN", label: "karta / raport z czynności", category: "DOWOD", evidence: true, patterns: title("karta|raport|notatka", "(?:z\\s+)?(?:oględzin|pomiar\\p{L}*|kontroli|przeglądu|szkody|pracy|naprawy|badania|zdarzenia|serwisow\\p{L}*)").filter((pattern) => pattern.source.includes("oględzin")) },
  { kind: "FAKTURA", label: "faktura / rachunek", category: "DOWOD", evidence: true, patterns: title("rachunek", "nr\\b|do\\s+umowy|za\\s") },
  { kind: "ZAMOWIENIE", label: "zamówienie / zlecenie", category: "DOWOD", evidence: true, patterns: title("zamówienie|zlecenie", "nr\\b|z\\s+dnia|na\\s") },
  { kind: "PARAGON", label: "paragon / dokument wydania", category: "DOWOD", evidence: true, patterns: [...title("paragon", "fiskalny|nr\\b"), ...title("wydanie", "zewnętrzne").filter((pattern) => pattern.source.includes("zewn"))] },
  { kind: "DECYZJA_UBEZPIECZYCIELA", label: "decyzja ubezpieczyciela", category: "KORESPONDENCJA", evidence: true, patterns: [/(?:^|\n)\s*decyzja(?![\p{L}])|(?<![\p{L}])DECYZJA(?![\p{L}])|\bprzyzna\p{L}+\s+(?:\p{L}+\s+){0,2}(?:odszkodowani|świadczeni)\p{L}*/iu, /\b(?:nr|numer)\s+(?:szkody|polisy)\b|\b(?:szkod|polis)\p{L}*\s+nr\b/iu, /\bubezpiecz\p{L}*|\bodszkodowani\p{L}*/iu], minHits: 3 }
];
// A letter's own words, wherever its author names an estimate or an offer: never the document itself.
const LETTER_WORDS = /(?<![\p{L}])(?:wzywam\p{L}*|żądam\p{L}*|domagam\p{L}*|reklamuj\p{L}*|odwołuj\p{L}*|kwestionuj\p{L}*|wnoszę|wnosimy|w\s+imieniu\s+(?:moj\p{L}*|klient\p{L}*|poszkodowan\p{L}*|mocodawc\p{L}*))(?![\p{L}])/iu;
// A letter no heading above names: its author demands or contests something, in the form of a letter.
const LETTER_FORM = /(?:^|\n)\s*(?:odwołanie|sprzeciw|skarga|zażalenie)\s+(?:od|na)\s|(?<![\p{L}])(?:Szanown\p{L}+\s+(?:Państwo|Pani|Panie)|z\s+poważaniem|z\s+wyrazami\s+szacunku)/iu;
const TITLE_CHARS = 700;
// A table of quantities or prices closed by a total, whatever its title: a settlement.
const TABLE_UNITS = /\[\s*(?:kWh?|MWh|GJ|m[23²³]|mb|km|kg|t|l|szt\.?|godz\.?|h|dni|zł|PLN)\s*\]|(?<![\p{L}])(?:j\.\s?m\.|cena\s+jedn\p{L}*\.?|ilość)(?![\p{L}])/iu;
const TABLE_TOTAL = /(?<![\p{L}])(?:razem|suma|ogółem|łącznie)(?![\p{L}])[^\n\d]{0,40}\d/iu;

for (const rule of [...RULES, ...SOURCES]) rule.patterns = rule.patterns.map(unicodeWordBoundaries);

export type DocumentProvenance = "ZRODLO" | "ROZSTRZYGNIECIE" | "PISMO" | "INNE";
const LETTERS = new Set(["PISMO_STRONY", "WEZWANIE", "REKLAMACJA", "ODPOWIEDZ_NA_REKLAMACJE", "EMAIL", "KOMUNIKATOR", "OSWIADCZENIE_STRONY", "OPINIA_PRAWNA"]);

/**
 * Where a document stands towards the facts it names: it sets them (invoice, offer, protocol), decides them
 * (ruling, decision), or states them as its author's claim (a letter, whichever side wrote it).
 */
export function documentProvenance(kind: Pick<DocumentKind, "kind" | "category">): DocumentProvenance {
  if (kind.category === "PISMO_PROCESOWE" || LETTERS.has(kind.kind)) return "PISMO";
  if (kind.category === "ORZECZENIE" || kind.kind === "DECYZJA_UBEZPIECZYCIELA") return "ROZSTRZYGNIECIE";
  return kind.category === "DOWOD" || kind.category === "UMOWA" ? "ZRODLO" : "INNE";
}

/** The same from the label the case register keeps; null for a label no rule gives. */
export function provenanceOfLabel(label: string): DocumentProvenance | null {
  if (label.startsWith("pismo strony")) return "PISMO";
  const rule = [...RULES, ...SOURCES].find((item) => item.label === label);
  return rule ? documentProvenance(rule) : null;
}

function matchRule(rules: readonly Rule[], text: string): DocumentKind | null {
  for (const rule of rules) {
    const hits = rule.patterns.flatMap((pattern) => {
      const match = pattern.exec(text);
      return match ? [match[0].trim().replace(/\s+/g, " ").slice(0, 40)] : [];
    });
    if (hits.length >= (rule.minHits ?? 1)) return { kind: rule.kind, label: rule.label, category: rule.category, evidence: rule.evidence, signals: hits };
  }
  return null;
}

function sourceDocument(head: string): DocumentKind | null {
  return LETTER_WORDS.test(head) ? null : matchRule(SOURCES, head.slice(0, TITLE_CHARS));
}

const HEAD_CHARS = 6_000;

/** The kind of a document; a hearing protocol is named by who is heard (explanations or testimony). */
export function classifyDocument(input: { text: string; images?: number }): DocumentKind {
  const found = classifyDocumentKind(input);
  if (found.kind !== "PROTOKOL_PRZESLUCHANIA") return found;
  const label = heardLabel(input.text.slice(0, HEAD_CHARS));
  return label ? { ...found, label } : found;
}

function classifyDocumentKind(input: { text: string; images?: number }): DocumentKind {
  const head = input.text.slice(0, HEAD_CHARS);
  const words = head.replace(/\[[^\]]+\]/g, " ").replace(/=== STRONA[^=]*===/g, " ").trim();
  // A photo or a scan without a text layer.
  if ((input.images ?? 0) > 0 && words.replace(/\s+/g, "").length < 200) {
    return { kind: "ZDJECIE", label: "zdjęcie / obraz", category: "DOWOD", evidence: true, signals: [`obrazy: ${input.images}`] };
  }
  // A court's own record of a hearing comes before the parties' letters it quotes (live case: a hearing
  // protocol mentioning a prosecutor and "zawiadamiam" was read as a party's complaint).
  const record = courtRecord(head);
  if (record) return record;
  const court = courtSummons(head);
  if (court) return court;
  const found = matchRule(RULES, head);
  // The titles only where the older rules see nothing or a weaker sign (an offer's terms read as an agreement).
  const source = !found || found.kind === "OFERTA" || found.kind === "UMOWA" || found.kind === "DECYZJA" ? sourceDocument(head) : null;
  if (source && !(found?.kind === "UMOWA" && source.kind !== "OFERTA") && !(found?.kind === "DECYZJA" && source.kind !== "DECYZJA_UBEZPIECZYCIELA")) return source;
  if (found) return found;
  const demand = LETTER_FORM.test(head) ? LETTER_WORDS.exec(head) : null;
  if (demand) return { kind: "PISMO_STRONY", label: "pismo strony (żądania i twierdzenia)", category: "KORESPONDENCJA", evidence: false, signals: [demand[0]] };
  const units = LETTER_WORDS.test(head) ? null : TABLE_UNITS.exec(head);
  const total = units && TABLE_TOTAL.exec(head);
  if (units && total) return { kind: "ZESTAWIENIE", label: "zestawienie / rozliczenie", category: "DOWOD", evidence: true, signals: [units[0].trim(), total[0].trim().replace(/\s+/gu, " ").slice(0, 40)] };
  return { kind: "INNE", label: "dokument (rodzaj nierozpoznany)", category: "INNE", evidence: false, signals: [] };
}

// A court's summons or order to a party (zarządzenie / wezwanie with the case number or the
// judge's words). prawny-router-v3 R-3.54-b: its content decides the letter — a demand for a
// position, statements or evidence is a pleading, a formal defect or a document is a simple one.
const COURT_HEADING = unicodeWordBoundaries(/(?:^|\n)\s*(?:ZARZĄDZENIE|WEZWANIE)\b/u);
const COURT_MARK = unicodeWordBoundaries(/\bsygn\.\s*akt\b|przewodnicząc\p{L}*|referendarz\p{L}*|\bzarządza\b|\bsąd\s+wzywa\b|\bwzywa\s+(?:się\s+)?(?:pełnomocnik|stron|pozwan|powod|uczestnik|wnioskodawc)\p{L}*/iu);
export const COURT_POSITION = unicodeWordBoundaries(/odpowiedzi?\s+na\s+(?:pozew|apelację|zażalenie|skargę|sprzeciw|zarzuty|pismo)|ustosunkowa\p{L}*|zajęci\p{L}*\s+stanowisk\p{L}*|stanowisk\p{L}*\s+(?:w\s+sprawie|co\s+do)|twierdze\p{L}*|wniosk\p{L}*\s+dowodow\p{L}*|wskazani\p{L}*\s+(?:wszystkich\s+)?(?:twierdzeń|dowodów)|pism\p{L}*\s+przygotowawcz\p{L}*|art\.\s*205/iu);
export const COURT_FORMAL = unicodeWordBoundaries(/brak\p{L}*\s+formaln\p{L}*|uzupełni\p{L}*|pełnomocnictw\p{L}*|opłat\p{L}*|uiszcz\p{L}*|\bPESEL\b|adres\p{L}*|podpis\p{L}*|odpis\p{L}*/iu);

function courtSummons(head: string): DocumentKind | null {
  const heading = COURT_HEADING.exec(head);
  if (!heading || !COURT_MARK.test(head)) return null;
  const signals = [heading[0].trim(), COURT_MARK.exec(head)![0].trim()];
  if (COURT_POSITION.test(head)) {
    return { kind: "WEZWANIE_SADU_STANOWISKO", label: "wezwanie / zarządzenie sądu do zajęcia stanowiska (odpowiedź, twierdzenia, dowody)", category: "ORZECZENIE", evidence: false, signals: [...signals, COURT_POSITION.exec(head)![0].trim()] };
  }
  if (COURT_FORMAL.test(head)) {
    return { kind: "WEZWANIE_SADU_BRAKI", label: "wezwanie sądu do uzupełnienia braków formalnych / złożenia dokumentu", category: "ORZECZENIE", evidence: false, signals: [...signals, COURT_FORMAL.exec(head)![0].trim()] };
  }
  return { kind: "WEZWANIE_SADU", label: "wezwanie / zarządzenie sądu", category: "ORZECZENIE", evidence: false, signals };
}

// The court's record of a hearing or sitting: the heading "Protokół" on its own line (any case, as
// courts print it, after line numbers of a text layer) and one formal mark of the record — the
// clerk, the recording, the opening or closing of the hearing.
const RECORD_HEADING = /(?:^|\n)[\s\d|]*(?:PROTOKÓŁ|Protokół)(?:\s+(?:ROZPRAWY|POSIEDZENIA|PRZESŁUCHANIA|rozprawy|posiedzenia|przesłuchania))?[\s:]*(?:\n|$)/u;
const RECORD_MARK = /protokolant\p{L}*\s*:|uruchomiono\s+rejestrację|rozpraw\p{L}*\s+rozpoczęto|zakończono\s+rejestrację|zamknięto\s+o\s+godzinie|w\s+składzie\s*:/iu;
const RECORD_TESTIMONY = /(?<![\p{L}])(?:świad\p{L}+|zezna\p{L}+|przesłuchan\p{L}+)/iu;

// The app's PDF reader gives a page as one line: "Sygn. akt: XI P 27/26 PROTOKÓŁ Dnia 13 listopada
// 2026 r. Sąd Okręgowy..." (real11, 2026-11-25: both hearing records read as "nierozpoznany").
const RECORD_HEADING_INLINE = /(?<![\p{L}])PROTOKÓŁ(?:\s+(?:ROZPRAWY|POSIEDZENIA|PRZESŁUCHANIA))?\s+(?:Dnia|z\s+dnia|z\s+rozprawy|z\s+posiedzenia)\s/u;

function courtRecord(head: string): DocumentKind | null {
  const heading = RECORD_HEADING.exec(head) ?? RECORD_HEADING_INLINE.exec(head);
  const mark = RECORD_MARK.exec(head);
  if (!heading || !mark) return null;
  const signals = [heading[0].trim().slice(0, 40), mark[0].trim()];
  return RECORD_TESTIMONY.test(head)
    ? { kind: "PROTOKOL_PRZESLUCHANIA", label: "protokół przesłuchania / rozprawy (zeznania)", category: "DOWOD", evidence: true, signals }
    : { kind: "PROTOKOL", label: "protokół", category: "DOWOD", evidence: true, signals };
}

export type RecognisedDocument = DocumentKind & { documentId: string; figures?: ReadonlyArray<{ text: string; value: string; unit: string }> };

/** What the model is told about the materials, before it reads them. */
export function recognisedDocumentsPrompt(documents: RecognisedDocument[]): string {
  const evidence = documents.filter((document) => document.evidence).length;
  return [
    "# ROZPOZNANE MATERIAŁY (aplikacja, lokalnie z treści dokumentów)",
    ...documents.map(
      (document) =>
        `- ${document.documentId}: ${document.label}${documentProvenance(document) === "PISMO" ? " — pismo (twierdzenia autora)" : document.evidence ? " — materiał dowodowy" : ""}${document.figures?.length ? `; w dokumencie: ${document.figures.map((figure) => figure.text).join(", ")}` : ""}${document.signals.length ? ` (sygnały: ${document.signals.map((signal) => `„${signal}”`).join(", ")})` : ""}`
    ),
    evidence ? `Materiałów dowodowych: ${evidence}. Każdy wymaga skanu kompletności i oceny (MOD-SKAN-DOWODOW-KOMPLETNY), nie tylko streszczenia.` : "",
    documents.some((document) => document.category === "UMOWA")
      ? "Dokument między stronami (umowa, porozumienie, ugoda, regulamin, OWU, statut, uchwała, pełnomocnictwo, polityka, oferta, oświadczenie): oceń go jako całość — CAL-GATE z analizator-umow-v1 (relacje między postanowieniami, sekcja „Relacje między postanowieniami”), niezależnie od skilla wiodącego."
      : "",
    documents.some((document) => document.figures?.length) && documents.some((document) => documentProvenance(document) === "PISMO")
      ? "Kwotę, datę i nazwę dokumentu bierz z dokumentu, który je ustanawia, nie z pisma, które go streszcza (shared/FAKTY_v2.md, F1B); w wykazie roszczeń uwzględnij każdy dokument z kwotą lub ilością albo podaj powód pominięcia."
      : "",
    "Rozpoznanie jest wskazówką: gdy treść dokumentu przeczy rozpoznanemu rodzajowi, powiedz to wprost i postępuj według rzeczywistego rodzaju."
  ]
    .filter(Boolean)
    .join("\n");
}
