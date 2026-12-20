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

for (const rule of RULES) rule.patterns = rule.patterns.map(unicodeWordBoundaries);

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
  for (const rule of RULES) {
    const hits = rule.patterns.flatMap((pattern) => {
      const match = pattern.exec(head);
      return match ? [match[0].trim().replace(/\s+/g, " ").slice(0, 40)] : [];
    });
    if (hits.length >= (rule.minHits ?? 1)) {
      return { kind: rule.kind, label: rule.label, category: rule.category, evidence: rule.evidence, signals: hits };
    }
  }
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

export type RecognisedDocument = DocumentKind & { documentId: string };

/** What the model is told about the materials, before it reads them. */
export function recognisedDocumentsPrompt(documents: RecognisedDocument[]): string {
  const evidence = documents.filter((document) => document.evidence).length;
  return [
    "# ROZPOZNANE MATERIAŁY (aplikacja, lokalnie z treści dokumentów)",
    ...documents.map(
      (document) =>
        `- ${document.documentId}: ${document.label}${document.evidence ? " — materiał dowodowy" : ""}${document.signals.length ? ` (sygnały: ${document.signals.map((signal) => `„${signal}”`).join(", ")})` : ""}`
    ),
    evidence ? `Materiałów dowodowych: ${evidence}. Każdy wymaga skanu kompletności i oceny (MOD-SKAN-DOWODOW-KOMPLETNY), nie tylko streszczenia.` : "",
    documents.some((document) => document.category === "UMOWA")
      ? "Dokument między stronami (umowa, porozumienie, ugoda, regulamin, OWU, statut, uchwała, pełnomocnictwo, polityka, oferta, oświadczenie): oceń go jako całość — CAL-GATE z analizator-umow-v1 (relacje między postanowieniami, sekcja „Relacje między postanowieniami”), niezależnie od skilla wiodącego."
      : "",
    "Rozpoznanie jest wskazówką: gdy treść dokumentu przeczy rozpoznanemu rodzajowi, powiedz to wprost i postępuj według rzeczywistego rodzaju."
  ]
    .filter(Boolean)
    .join("\n");
}
