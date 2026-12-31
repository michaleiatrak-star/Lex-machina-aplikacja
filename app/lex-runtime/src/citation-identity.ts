import { signatureKey } from "./signature-key.js";
import { signaturesIn } from "./court-of-signature.js";
import { polishDateToIso } from "./event-date-check.js";

// The errors administrative courts named in pleadings written with AI (NSA I FZ 104/26, I OSK 590/26,
// I OSK 935/26; WSA I SA/Kr 305/26, I SA/Go 210/26): a real signature with another date, a ruling given
// by its date alone, a quotation nobody can find, "settled case law" without one ruling, an act that
// does not exist. Finding a signature in a database proves none of them right. Checked here without a model.

export type KnownDecision = { date: string; kind?: string | null };

const MONTH = "(?:stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia)";
const DATE = `(?:\\d{1,2}\\s+${MONTH}\\s+\\d{4}|\\d{1,2}\\.\\d{1,2}\\.\\d{4}|\\d{4}-\\d{2}-\\d{2})`;
// Letters outside ASCII are no word characters for \b.
const word = (body: string) => `(?<![\\p{L}])(?:${body})(?![\\p{L}])`;
const RULING = word("wyrok\\p{L}*|postanowieni\\p{L}*|uchwał\\p{L}*|orzeczeni\\p{L}*");
const OTHER_PAPER = word("skarg\\p{L}*|pism\\p{L}*|wnios\\p{L}*|decyzj\\p{L}*|poz(?:ew|w)\\p{L}*|apelacj\\p{L}*|zażaleni\\p{L}*|protok\\p{L}*|rozpraw\\p{L}*|zawiadomieni\\p{L}*|interpretacj\\p{L}*|umow\\p{L}*|ustaw\\p{L}*|rozporządzeni\\p{L}*|czyn\\p{L}*");
const COURT = word("SN|NSA|WSA|TK|Sąd\\p{L}*\\s+Najwyższ\\p{L}*|Naczeln\\p{L}*\\s+Sąd\\p{L}*\\s+Administracyjn\\p{L}*|Wojewódzk\\p{L}*\\s+Sąd\\p{L}*\\s+Administracyjn\\p{L}*|Sąd\\p{L}*\\s+Apelacyjn\\p{L}*|Trybunał\\p{L}*\\s+Konstytucyjn\\p{L}*");
const DOC_SIGNATURE = /(?<![\p{L}\d])(?:C|T)[-‑]\d{1,4}\/\d{2}(?!\d)/u;
// The application's own notes are no claims of the answer.
const APP_NOTE = /^\s*⚠️?\uFE0F?\s*Kontrola aplikacji:/u;
const MARKERS = /\s*(?:✅|⚠️?|🟨|🔗)\uFE0F?\s*\[[^\]\r\n]*\]/gu;

const iso = (value: string): string | null => polishDateToIso(value.replace(/\s+/gu, " "));
export const plDate = (value: string): string => value.split("-").reverse().join(".");

export type StatedCaseDate = { signature: string; date: string; line: number; at: number; end: number };

// Between a date and its signature: only the words that join them ("r., sygn. akt", "r. w sprawie", a court's name).
const JOIN = new RegExp(
  `^(?:[\\s,;:()*_–-]|r\\.|roku|sygn\\.?|sygnatur\\p{L}*|akt|nr|(?:w\\s+)?spraw\\p{L}*|o|${COURT}|w\\s+(?!spraw)\\p{Lu}\\p{L}+(?:\\s+(?:Wielkopolskim|Wlkp\\.|Trybunalskim))?|we\\s+\\p{Lu}\\p{L}+)*$`,
  "u"
);

/** The date a text gives a ruling next to its signature ("wyrok NSA z dnia 31 sierpnia 2026 r., I OSK 590/26"). */
export function statedCaseDates(text: string): StatedCaseDate[] {
  const found: StatedCaseDate[] = [];
  text.split(/\r?\n/u).forEach((line, index) => {
    if (APP_NOTE.test(line)) return;
    let previousEnd = 0;
    const places = signaturesIn(line)
      .flatMap(({ signature }) => [...line.matchAll(new RegExp(`(?<![\\p{L}\\d])${signature.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+")}(?![\\p{L}\\d])`, "gu"))].map((match) => ({ signature, at: match.index, end: match.index + match[0].length })))
      .sort((a, b) => a.at - b.at);
    for (const place of places) {
      const before = line.slice(previousEnd, place.at);
      const listed = previousEnd > 0;
      previousEnd = place.end;
      const last = [...before.matchAll(new RegExp(`(?<![\\p{L}])z\\s+(?:dnia\\s+|d\\.\\s*)?(${DATE})`, "gu"))].at(-1);
      let written: string | undefined;
      if (last && JOIN.test(before.slice(last.index + last[0].length).replace(MARKERS, " "))) {
        // The paper the date belongs to: a ruling, not the complaint or the decision named nearer.
        const lead = before.slice(0, last.index);
        const ruling = [...lead.matchAll(new RegExp(RULING, "giu"))].at(-1)?.index ?? -1;
        const other = [...lead.matchAll(new RegExp(OTHER_PAPER, "giu"))].at(-1)?.index ?? -1;
        if (ruling > other || (listed && other < 0)) written = last[1];
      }
      // "I FZ 104/26 z 23 czerwca 2026 r.", "I FZ 104/26 (wyrok z 23.06.2026)".
      written ??= new RegExp(`^\\s*[,(]?\\s*(?:(?:wyrok|postanowienie|uchwała|orzeczenie)\\s+)?z\\s+(?:dnia\\s+|d\\.\\s*)?(${DATE})`, "u").exec(line.slice(place.end).replace(MARKERS, ""))?.[1];
      const date = written ? iso(written) : null;
      if (date) found.push({ signature: place.signature, date, line: index + 1, at: place.at, end: place.end });
    }
  });
  return found;
}

export type CaseDateFinding = StatedCaseDate & { problem: "OTHER_DATE" | "BEFORE_CASE" | "FUTURE"; known: KnownDecision[] };

/** The year the case was registered: no ruling of that case is older. */
function caseYear(signature: string, today: string): number | null {
  const written = /\/(\d{2}|\d{4})$/u.exec(signature)?.[1];
  if (!written) return null;
  if (written.length === 4) return Number(written);
  const year = 2000 + Number(written);
  return year > Number(today.slice(0, 4)) ? year - 100 : year;
}

const REASONS_WITHIN_DAYS = 366;
/**
 * The source gives the day the reasons were written, not the day of the judgment (the common courts' portal: "uzasadnienie
 * z 27.02.2019" of a judgment of 5.02.2019, live check 2026-12-31): an earlier day within a year does not contradict it.
 */
function reasonsOf(item: KnownDecision, stated: string): boolean {
  if (!/^uzasadnieni/iu.test(item.kind ?? "")) return false;
  const days = (Date.parse(item.date) - Date.parse(stated)) / 86_400_000;
  return days >= 0 && days <= REASONS_WITHIN_DAYS;
}

export function caseDateFindings(text: string, known: (signature: string) => KnownDecision[], today: string = new Date().toISOString().slice(0, 10)): CaseDateFinding[] {
  const findings: CaseDateFinding[] = [];
  for (const stated of statedCaseDates(text)) {
    const decisions = known(stated.signature).filter((item) => /^\d{4}-\d{2}-\d{2}$/u.test(item.date));
    if (decisions.some((item) => item.date === stated.date || reasonsOf(item, stated.date))) continue;
    const year = caseYear(stated.signature, today);
    const problem = decisions.length ? "OTHER_DATE" : year !== null && Number(stated.date.slice(0, 4)) < year ? "BEFORE_CASE" : stated.date > today ? "FUTURE" : null;
    if (problem) findings.push({ ...stated, problem, known: decisions });
  }
  return findings;
}

const knownText = (known: KnownDecision[]): string => [...new Set(known.map((item) => `${item.kind ? `${item.kind.toLocaleLowerCase("pl")} z ` : ""}${plDate(item.date)}`))].slice(0, 4).join(", ");

function dateReason(item: CaseDateFinding): string {
  if (item.problem === "OTHER_DATE") return `inna data niż w źródle (w źródle: ${knownText(item.known)})`;
  if (item.problem === "FUTURE") return "data z przyszłości";
  return "data wcześniejsza niż rok wpływu sprawy";
}

export const caseDateMarker = (item: CaseDateFinding): string => `⚠️ [NIEWERYFIKOWANE: ${dateReason(item)}]`;

export function caseDateCorrectionPrompt(findings: CaseDateFinding[]): string {
  return [
    "KONTROLA DATY ORZECZENIA (aplikacja, według źródła):",
    ...findings.map((item) => `- sygn. ${item.signature}: odpowiedź podaje ${plDate(item.date)}; ${dateReason(item)}.`),
    "Inna data zwykle znaczy inne orzeczenie. Sprawdź w odczytanym tekście, czy to orzeczenie mówi to, co mu przypisano: jeśli tak, popraw datę i rodzaj orzeczenia; jeśli nie, usuń to powołanie. Nie wpisuj innej sygnatury z pamięci."
  ].join("\n");
}

export const caseDateWarning = (findings: CaseDateFinding[]): string =>
  findings.map((item) => `⚠️ Kontrola aplikacji: sygn. ${item.signature}, podana data ${plDate(item.date)}: ${dateReason(item)}. Sprawdź, czy to właściwe orzeczenie.`).join("\n");

/** The warning at the signature itself, in place of the mark that said the ruling was confirmed. */
export function markWrongCaseDates(text: string, findings: readonly CaseDateFinding[]): string {
  if (!findings.length) return text;
  const lines = text.split(/\r?\n/u);
  for (const item of [...findings].sort((a, b) => b.line - a.line || b.at - a.at)) {
    const line = lines[item.line - 1] ?? "";
    const after = line.slice(item.end);
    if (after.startsWith(` ${caseDateMarker(item)}`)) continue;
    // The signature's own mark: right after it, or at the end of its clause ("…, I FZ 104/26 (zażalenie) ✅ [VER: …]").
    const next = signaturesIn(after)[0]?.signature;
    const clause = next ? after.slice(0, after.indexOf(next)) : after;
    const own = clause.replace(/\s*(?:✅\s*\[VER:[^\]\r\n]*\]|🟨\s*\[[^\]\r\n]*\])/u, "").replace(/^\s*⚠️?\uFE0F?\s*\[NIEWERYFIKOWANE[^\]\r\n]*\]/u, "");
    lines[item.line - 1] = `${line.slice(0, item.end)} ${caseDateMarker(item)}${own}${after.slice(clause.length)}`;
  }
  return lines.join("\n");
}

/** Dates of rulings in texts read from a court's database ("I FZ 104/26 - Postanowienie NSA z 2026-06-23", a hit's fields). */
export function decisionDatesInSource(source: string): Array<{ signature: string } & KnownDecision> {
  const found: Array<{ signature: string } & KnownDecision> = [];
  const add = (signature: string, date: unknown, kind?: unknown) => {
    const day = typeof date === "string" ? date.slice(0, 10) : "";
    if (/^\d{4}-\d{2}-\d{2}$/u.test(day)) for (const item of signaturesIn(signature)) found.push({ signature: item.signature, date: day, ...(typeof kind === "string" && kind ? { kind } : {}) });
  };
  for (const match of source.matchAll(/([IVXL]{1,5}\s+[A-Z]{1,5}(?:\/\p{Lu}\p{Ll}{1,2})?\s+\d{1,6}\/\d{2,4})\s*[-–]\s*(Wyrok|Postanowienie|Uchwała|Orzeczenie)[^\r\n]{0,60}?\sz\s+(?:dnia\s+)?(\d{4}-\d{2}-\d{2})/gu)) add(match[1]!, match[3], match[2]);
  let parsed: unknown;
  try {
    parsed = /^\s*[[{]/u.test(source) ? JSON.parse(source) : null;
  } catch {
    parsed = null;
  }
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== "object" || depth > 8) return;
    if (Array.isArray(value)) return value.forEach((item) => visit(item, depth + 1));
    const item = value as Record<string, unknown>;
    const signature = [item.signature, item.normalizedSignature, item.sygnatura].find((field): field is string => typeof field === "string");
    if (signature) add(signature, item.judgmentDate ?? item.date ?? item.data ?? item.data_orzeczenia, item.form ?? item.kind ?? item.rodzaj);
    for (const child of Object.values(item)) visit(child, depth + 1);
  };
  visit(parsed, 0);
  return found;
}

// The date in a VERIFIED record's own description ("Sąd Najwyższy · III CZP 25/11 · 2011-07-06 · uchwała").
export function decisionDatesInEvidence(evidence: string | undefined): KnownDecision[] {
  if (!evidence || evidence.length > 600) return [];
  return [...evidence.matchAll(new RegExp(DATE, "gu"))].map((match) => iso(match[0])).filter((date): date is string => Boolean(date)).map((date) => ({ date }));
}

/** Rulings held in the application's own databases (set when the server starts). */
let oracle: ((signature: string) => KnownDecision[]) | null = null;
const remembered = new Map<string, { at: number; decisions: KnownDecision[] }>();
export function setDecisionOracle(next: typeof oracle): void {
  oracle = next;
  remembered.clear();
}
export function heldDecisions(signature: string): KnownDecision[] {
  if (!oracle) return [];
  const key = signatureKey(signature);
  const last = remembered.get(key);
  // One turn asks for the same signature many times; the database may grow meanwhile.
  if (last && Date.now() - last.at < 60_000) return last.decisions;
  let decisions: KnownDecision[] = [];
  try {
    decisions = oracle(signature);
  } catch {
    // the database is optional
  }
  if (remembered.size > 500) remembered.clear();
  remembered.set(key, { at: Date.now(), decisions });
  return decisions;
}

export type UnsourcedClaim = { kind: "RULING_WITHOUT_SIGNATURE" | "QUOTE_WITHOUT_SOURCE" | "SETTLED_WITHOUT_RULING" | "COURT_WITHOUT_RULING"; text: string; line: number };

const hasSignature = (value: string): boolean => signaturesIn(value).length > 0 || DOC_SIGNATURE.test(value);
const squeeze = (value: string): string => value.normalize("NFKC").toLocaleLowerCase("pl").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// The ruling under appeal and the proceeding's own history are facts of the case, not authority.
const OWN_PROCEEDING = /zaskarżon\p{L}*|skarżon\p{L}*|w\s+niniejszej\s+sprawie|w\s+(?:tej|przedmiotowej)\s+sprawie|pierwszej\s+instancji|uchylon\p{L}*|od\s+(?:wyroku|postanowienia)/iu;
const SETTLED = /(?<![\p{L}])(?:utrwalon|ugruntowan|jednolit|konsekwentn|dominując)\p{L}*\s+(?:\p{L}+\s+){0,3}?(?:orzecznictw\p{L}*|judykatur\p{L}*|lini\p{L}*\s+orzecznicz\p{L}*)|(?<![\p{L}])lini\p{L}*\s+orzecznicz\p{L}*\s+(?:jest|pozostaje)\s+(?:jednolita|utrwalona|ugruntowana)/giu;
const DENIED = /(?<![\p{L}])(?:nie|brak\p{L}*|bez|czy|niejednolit\p{L}*)(?:\s+\p{L}+){0,3}\s*$/iu;
const VERB = word("wskaza\\p{L}*|wskazuj\\p{L}*|stwierdzi\\p{L}*|stwierdza|podkreśl\\p{L}*|uzna\\p{L}*|przyją\\p{L}*|przyję\\p{L}*|wyjaśni\\p{L}*|orzek\\p{L}*|zauważy\\p{L}*|podniós\\p{L}*|podnios\\p{L}*|zaakcentowa\\p{L}*");
// "NSA wskazał, że „…”" and "jak wskazał NSA: „…”".
const SAYS = new RegExp(`(?:${COURT}[^„”"\\r\\n.;]{0,120}?${VERB}|${VERB}[^„”"\\r\\n.;]{0,40}?${COURT})[^„”"\\r\\n;]{0,60}[„"]([^„”"\\r\\n]{30,})[”"]`, "gu");

// "Sąd Najwyższy wielokrotnie wskazywał, że …", "w orzecznictwie przyjmuje się, że …": the courts' view with no ruling.
const COURT_VIEW = new RegExp(
  `${COURT}\\s+(?:\\p{L}+\\s+){0,2}?(?:wielokrotnie|niejednokrotnie|konsekwentnie|stale|zgodnie|jednolicie|od\\s+lat)\\s+(?:\\p{L}+\\s+){0,2}?(?:wskaz|podkreśl|przyj|stwierdz|uzna|wyjaśni|orzek|zauważ)\\p{L}*|(?<![\\p{L}])[Ww]\\s+orzecznictwie\\s+(?:[^.;„”]{0,60}?\\s)?(?:przyjmuje|wskazuje|podkreśla|uznaje|akcentuje)\\s+się`,
  "gu"
);

/** Case-law claims a reader could not check: no signature, a quotation found in no text read. */
export function unsourcedCaseClaims(text: string, readTexts: readonly string[] = []): UnsourcedClaim[] {
  const claims: UnsourcedClaim[] = [];
  const lines = text.split(/\r?\n/u);
  const dated = new Set(statedCaseDates(text).map((item) => item.date));
  let read: string[] | null = null;
  // The neighbouring paragraph names the ruling a sentence speaks of.
  const filled = lines.map((line, index) => ({ line, index })).filter((item) => item.line.trim());
  const near = (index: number): string => {
    const at = filled.findIndex((item) => item.index === index);
    return filled.slice(Math.max(0, at - 1), at + 2).map((item) => item.line).join("\n");
  };
  lines.forEach((line, index) => {
    if (APP_NOTE.test(line) || !line.trim()) return;
    for (const match of line.matchAll(new RegExp(`${RULING}[^.;\\r\\n]{0,80}?z\\s+(?:dnia\\s+|d\\.\\s*)?(${DATE})`, "giu"))) {
      const span = match[0];
      const rest = line.slice(match.index + span.length, match.index + span.length + 90);
      const court = new RegExp(COURT, "u");
      if (!court.test(span) && !court.test(line.slice(Math.max(0, match.index - 40), match.index)) && !court.test(rest.slice(0, 40))) continue;
      const date = iso(match[1]!);
      if (!date || dated.has(date) || hasSignature(line.slice(Math.max(0, match.index - 40), match.index + span.length) + rest)) continue;
      // "### 1. Uchwała SN z 27.07.2021 r." with "sygn. III CZP 17/21" under the heading (live 2026-12-30).
      if (/^\s*(?:#{1,6}\s|\*\*)/u.test(line) && filled.slice(filled.findIndex((item) => item.index === index) + 1).slice(0, 2).some((item) => !/^\s*#/u.test(item.line) && hasSignature(item.line))) continue;
      if (OWN_PROCEEDING.test(line.slice(Math.max(0, match.index - 60), match.index + span.length + 30))) continue;
      claims.push({ kind: "RULING_WITHOUT_SIGNATURE", text: span.replace(/\s+/gu, " ").trim(), line: index + 1 });
    }
    for (const match of line.matchAll(SAYS)) {
      const quote = match[1]!.trim();
      if (quote.split(/\s+/u).length < 6 || hasSignature(near(index))) continue;
      read ??= readTexts.map(squeeze);
      const wanted = squeeze(quote);
      if (read.some((item) => item.includes(wanted))) continue;
      claims.push({ kind: "QUOTE_WITHOUT_SOURCE", text: quote.slice(0, 120), line: index + 1 });
    }
    for (const match of line.matchAll(SETTLED)) {
      if (DENIED.test(line.slice(Math.max(0, match.index - 40), match.index)) || hasSignature(near(index))) continue;
      claims.push({ kind: "SETTLED_WITHOUT_RULING", text: match[0].replace(/\s+/gu, " "), line: index + 1 });
    }
    for (const match of line.matchAll(COURT_VIEW)) {
      if (hasSignature(near(index)) || claims.some((claim) => claim.line === index + 1)) continue;
      claims.push({ kind: "COURT_WITHOUT_RULING", text: match[0].replace(/\s+/gu, " "), line: index + 1 });
    }
  });
  return claims;
}

export function unsourcedClaimTexts(claims: readonly UnsourcedClaim[]): string[] {
  const list = (kind: UnsourcedClaim["kind"]) => [...new Set(claims.filter((item) => item.kind === kind).map((item) => item.text))].slice(0, 5);
  const rulings = list("RULING_WITHOUT_SIGNATURE");
  const quotes = list("QUOTE_WITHOUT_SOURCE");
  const settled = [...list("SETTLED_WITHOUT_RULING"), ...list("COURT_WITHOUT_RULING")];
  return [
    ...(rulings.length ? [`orzeczenie bez sygnatury, nie do sprawdzenia: ${rulings.join("; ")}`] : []),
    ...(quotes.length ? [`cytat przypisany sądowi bez sygnatury i bez źródła: ${quotes.map((item) => `„${item}”`).join("; ")}`] : []),
    ...(settled.length ? [`powołanie na „${settled[0]}” bez wskazania orzeczenia`] : [])
  ];
}

export const unsourcedWarning = (claims: readonly UnsourcedClaim[]): string => unsourcedClaimTexts(claims).map((item) => `⚠️ Kontrola aplikacji: ${item}.`).join("\n");

export function unsourcedCorrectionPrompt(claims: readonly UnsourcedClaim[]): string {
  return [
    "KONTROLA POWOŁAŃ BEZ ŹRÓDŁA (aplikacja):",
    ...unsourcedClaimTexts(claims).map((item) => `- ${item}.`),
    "Podaj sygnaturę orzeczenia odczytanego w tej turze albo usuń powołanie; nie dopisuj sygnatury z pamięci."
  ].join("\n");
}

export type NamedAct = { type: "Ustawa" | "Rozporządzenie"; date: string; title: string; written: string };

const NOT_CITED = /(?<!\p{L})(?:brak\p{L}*|nie\s+(?:ma|istnieje|było|weszł\p{L}*)|projekt\p{L}*)(?!\p{L})[^.;]*$/iu;

/** Acts named by date and title ("ustawa z dnia 17 czerwca 2004 r. o …"); EU acts have their own check. */
export function actsNamedByTitle(text: string): NamedAct[] {
  const found = new Map<string, NamedAct>();
  const pattern = new RegExp(`(?<![\\p{L}])(ustaw(?!odaw)\\p{L}*|rozporządzeni\\p{L}*)([^.;:()\\r\\n„”]{0,90}?)\\s+z\\s+(?:dnia\\s+)?(${DATE})(?:\\s*r\\.|\\s*roku)?\\s*[–-]?\\s*((?:o|w\\s+sprawie|Prawo|Kodeks|Ordynacja|Przepisy)\\s[^,.;:()\\[\\]\\r\\n„”✅⚠🟨]{4,200})`, "gu");
  for (const line of text.split(/\r?\n/u)) {
    if (APP_NOTE.test(line)) continue;
    for (const match of line.matchAll(pattern)) {
      const regulation = match[1]!.startsWith("rozporz");
      if (regulation ? !/Ministr|Rady\s+Ministrów|Prezes/u.test(match[2]!) || /Parlament|\(U?E|WE\)/u.test(match[2]!) : match[2]!.trim()) continue;
      const date = iso(match[3]!);
      if (!date || date < "1918-01-01") continue;
      // "brak odrębnej ustawy z … o …", a bill, a title in the text's own shorthand ("o zmianie PrRestr"): not a claim ELI can judge.
      if (NOT_CITED.test(line.slice(Math.max(0, match.index - 80), match.index)) || /(?<!\p{L})\p{L}*\p{Lu}\p{L}*\p{Lu}/u.test(match[4]!.split(/\s+/u).slice(0, 5).join(" "))) continue;
      const act: NamedAct = { type: regulation ? "Rozporządzenie" : "Ustawa", date, title: match[4]!.trim(), written: match[0].replace(/\s+/gu, " ").trim() };
      const key = `${act.type}|${date}|${squeeze(act.title).slice(0, 40)}`;
      if (!found.has(key)) found.set(key, act);
    }
  }
  return [...found.values()];
}

const titleStems = (value: string): string[] => squeeze(value).split(" ").filter((item) => item.length > 3).map((item) => item.slice(0, 5));

/** The act's title begins with the words given; the sentence may go on after them ("… o pomocy społecznej przez organ"). */
function sameTitle(written: string, official: string): boolean {
  const wanted = titleStems(written).slice(0, 5);
  const have = titleStems(official.replace(/^.*?\d{4}\s*r\.\s*[–-]?\s*/u, ""));
  if (!wanted.length || !have.length) return false;
  const compared = Math.min(wanted.length, have.length);
  const hits = wanted.slice(0, compared).filter((stem) => have.includes(stem)).length;
  return hits / compared >= 0.6;
}

/** Enough of the title to search it by: up to its second word of substance. */
function leadWords(title: string): string {
  const words = title.split(/\s+/u);
  for (let count = 1; count <= words.length; count += 1) if (titleStems(words.slice(0, count).join(" ")).length >= 2) return words.slice(0, count).join(" ");
  return title;
}

/** Every word agrees as far as both go: "… pomocy społecznej" is not the act on "… pomocy publicznej". */
function wholeTitle(written: string, official: string): boolean {
  const wanted = titleStems(written);
  const have = titleStems(official);
  const compared = Math.min(wanted.length, have.length, 8);
  return compared >= 2 && wanted.slice(0, compared).every((stem, index) => stem === have[index]);
}

export type ActExistence = NamedAct & { status: "FOUND" | "NOT_FOUND" | "OTHER_DAY" | "UNCHECKED"; sameDay: string[]; realDate?: string };
export type ActFetch = (url: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/** Whether ELI has an act of that day and title. A failed request decides nothing. */
export async function checkNamedActs(acts: readonly NamedAct[], fetcher: ActFetch): Promise<ActExistence[]> {
  const days = new Map<string, Promise<string[] | null>>();
  const list = (key: string) => {
    if (!days.has(key)) {
      days.set(
        key,
        (async () => {
          try {
            const response = await fetcher(`https://api.sejm.gov.pl/eli/acts/search?publisher=DU&${key}&limit=500`);
            if (!response.ok) return null;
            const items = ((await response.json()) as { items?: Array<{ title?: string }> })?.items;
            return Array.isArray(items) ? items.map((item) => item.title ?? "").filter(Boolean) : null;
          } catch {
            return null;
          }
        })()
      );
    }
    return days.get(key)!;
  };
  return Promise.all(
    acts.slice(0, 12).map(async (act) => {
      const found = await list(`date=${act.date}&type=${encodeURIComponent(act.type)}`);
      if (!found) return { ...act, status: "UNCHECKED" as const, sameDay: [] };
      if (found.some((title) => sameTitle(act.title, title))) return { ...act, status: "FOUND" as const, sameDay: [] };
      const sameDay = found.slice(0, 3);
      // The title is known under another day, or only from the acts that amended it: ELI shows an act under
      // its present title (Dz.U. 2004 nr 69 poz. 625 was "o ochronie zdrowia zwierząt …" until it was renamed).
      const words = leadWords(act.title);
      if (titleStems(words).length < 2) return { ...act, status: "UNCHECKED" as const, sameDay };
      const titled = await list(`title=${encodeURIComponent(words)}`);
      if (!titled) return { ...act, status: "UNCHECKED" as const, sameDay };
      const own = titled.map((title) => /^[^\d]{0,140}?z\s+dnia\s+(\d{1,2}\s+\p{L}+\s+\d{4})\s*r\.\s*[–-]?\s*(.*)$/u.exec(title)).find((match) => match && wholeTitle(act.title, match[2]!));
      const realDate = own ? iso(own[1]!) : null;
      if (realDate) return { ...act, status: "OTHER_DAY" as const, sameDay, realDate };
      const amended = titled.some((title) => title.split(/ustaw\p{L}*\s+/u).slice(1).some((part) => wholeTitle(act.title, part)));
      return { ...act, status: amended ? ("UNCHECKED" as const) : ("NOT_FOUND" as const), sameDay };
    })
  );
}

const actProblem = (item: ActExistence): string => item.realDate ? `akt „${item.written.slice(0, 160)}” ma w ELI inną datę: ${plDate(item.realDate)}` : `w ELI nie ma aktu „${item.written.slice(0, 160)}” (${item.sameDay.length ? `z tego dnia są m.in.: ${item.sameDay.map((title) => title.slice(0, 120)).join("; ")}` : `żadna pozycja tego rodzaju nie nosi daty ${plDate(item.date)}`})`;
export const missingActWarning = (items: readonly ActExistence[]): string => items.map((item) => `⚠️ Kontrola aplikacji: ${actProblem(item)}.`).join("\n");
export const missingActCorrectionPrompt = (items: readonly ActExistence[]): string =>
  ["KONTROLA ISTNIENIA AKTU (aplikacja, według ELI):", ...items.map((item) => `- ${actProblem(item)}.`), "Popraw datę i tytuł według ELI albo usuń ten akt; nie podawaj aktu z pamięci."].join("\n");

// One turn checks its text up to three times; a day's list of past acts does not change.
let actFetch: ActFetch | null = null;
export function setActExistenceFetch(next: ActFetch | null): void {
  const lists = new Map<string, unknown>();
  actFetch = next
    ? async (url) => {
        if (lists.has(url)) return { ok: true, json: async () => lists.get(url) };
        const response = await next(url);
        if (!response.ok) return response;
        const body = await response.json();
        if (lists.size > 200) lists.clear();
        lists.set(url, body);
        return { ok: true, json: async () => body };
      }
    : null;
}
export async function missingActs(text: string): Promise<{ missing: ActExistence[]; checked: number; unchecked: number }> {
  const acts = actFetch ? actsNamedByTitle(text) : [];
  if (!acts.length || !actFetch) return { missing: [], checked: 0, unchecked: 0 };
  const checked = await checkNamedActs(acts, actFetch);
  return { missing: checked.filter((item) => item.status === "NOT_FOUND" || item.status === "OTHER_DAY"), checked: checked.length, unchecked: checked.filter((item) => item.status === "UNCHECKED").length };
}
