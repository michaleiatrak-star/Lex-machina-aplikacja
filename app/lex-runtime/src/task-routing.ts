import { caseLawQuestion, conceptQuestion, differenceQuestion, statuteQuestion } from "./legal-question-kind.js";
import { asksAbout, asksToDraft, draftingSchema, matchSchema, repliesToDemand, type SchemaEntry } from "./skill-schema-catalog.js";
import { editedDocumentSkill, genericEdit, deliveredEditSkill } from "./document-edit.js";
import { provisionsForDetection } from "./legal-act-abbreviations.js";
import { politeAsCommand, requestIntent, requestOf, withoutRoutingMarkers } from "./request-intent.js";
import { COURT_FORMAL, COURT_POSITION } from "./document-kind.js";
import { activeJurisdictionPack } from "./jurisdiction.js";
import { isCourtPleading } from "./pleading-standard.js";
import { signaturesIn } from "./court-of-signature.js";

// Router KROK 2 — ROUTING [1]–[11], read from prawny-router-v3/SKILL.md: each row
// has its trigger phrases and the PRIMARY executive skill. The application uses it
// in AUTO to name the executive skill the router requires for the task, so the
// skill is loaded mechanically instead of being left to the model's choice.

export type TaskRoute = {
  id: string;
  title: string;
  phrases: string[];
  primary: string;
  secondary: string[];
};

const ROW = /^###\s+\[(\d{1,2})\]\s+(.+)$/u;

export function parseRoutingTable(router: string): TaskRoute[] {
  const section = /## KROK 2 — ROUTING \[1\]–\[11\][\s\S]*?(?=\n## )/u.exec(router)?.[0] ?? "";
  const routes: TaskRoute[] = [];
  let current: TaskRoute | null = null;
  let pending: string | null = null;
  const addPhrases = (raw: string) =>
    current!.phrases.push(
      ...raw
        .split(/\s+\/\s+|^\/\s+|\s+\/$/u)
        .map((phrase) => phrase.replace(/["„”`]/gu, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("pl"))
        .filter((phrase) => phrase.length >= 3)
    );
  for (const line of section.split("\n")) {
    const row = ROW.exec(line);
    if (row) {
      if (current?.primary) routes.push(current);
      current = { id: row[1]!, title: row[2]!.trim(), phrases: [], primary: "", secondary: [] };
      pending = null;
      continue;
    }
    if (!current) continue;
    const trimmed = line.trim();
    // The phrase list is one backtick span, possibly over several lines.
    if (pending !== null) {
      const end = trimmed.indexOf("`");
      if (end < 0) {
        pending += ` ${trimmed}`;
        continue;
      }
      addPhrases(`${pending} ${trimmed.slice(0, end)}`);
      pending = null;
      continue;
    }
    if (!current.phrases.length && trimmed.startsWith("`") && !trimmed.startsWith("``")) {
      const end = trimmed.indexOf("`", 1);
      if (end < 0) pending = trimmed.slice(1);
      else addPhrases(trimmed.slice(1, end));
      continue;
    }
    const primary = /→\s*PRIMARY:\s*`view\s+([a-z0-9-]+)\/SKILL\.md`/u.exec(line);
    if (primary) current.primary = primary[1]!;
    const secondary = /→\s*SECONDARY:\s*(.+)$/u.exec(line);
    if (secondary) current.secondary = [...secondary[1]!.matchAll(/`([a-z0-9-]+)`/gu)].map((match) => match[1]!);
  }
  if (current?.primary) routes.push(current);
  return routes;
}

const ARTICLE = /\bart\.?\s*\d+|§\s*\d+/iu;

function stemPhrase(phrase: string): RegExp | null {
  if (phrase === "art. x") return ARTICLE;
  if (phrase === "§ y") return null;
  // Word starts: "wyrok" matches "wyroku", "apelacja" matches "apelację";
  // a mobile "e" drops: "świadek" matches "świadka", "pozew" matches "pozwu".
  const words = phrase
    .split(/\s+/u)
    .map((word) => word.replace(/[^\p{L}\p{N}.-]/gu, ""))
    .filter(Boolean)
    .map((word) => {
      // A five-letter word ending in a consonant keeps it ("wyrok" -> "wyroku", "wyrokiem"):
      // cutting it to "wyro" also matched "wyrobić" (kartę, dowód).
      const keepsWhole = word.length === 5 && !/[aeiouyąęó]$/iu.test(word);
      const base = (word.length >= 8 ? word.slice(0, word.length - 2) : word.length >= 5 && !keepsWhole ? word.slice(0, word.length - 1) : word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const dropped = /e[^aeiouyąęó\W\d]$/iu.test(word) && word.length >= 5 ? (word.slice(0, -2) + word.slice(-1)).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : null;
      // The dropped form takes only an ending: "pozwu", "pozwem", not "pozwolenie".
      return dropped ? `(?:${base}|${dropped}\\p{L}{0,3}(?![\\p{L}]))` : base;
    });
  if (!words.length) return null;
  return new RegExp(`(?<![\\p{L}])${words.join("\\p{L}*\\s+")}`, "iu");
}

/**
 * The route whose phrases match the question best (longest matched phrases win;
 * [10] is the domain router, already in the context, and does not name an
 * executive skill). Null when no executive route matches.
 */
const EVIDENCE_MEDIA = /^(?:maile|sms|nagrania|faktury)$/u;
// Router [1]: a contract named as the matter's background ("brak zgodności towaru z umową")
// is not a contract to work on; [1] needs the contract as the object of the request.
// "Wypowiedz / rozwiąż umowę" asks for the act; "pracodawca wypowiedział mi umowę" is the other
// party's act, a dispute for the domain (measured 2026-12-19: 120k characters of the contract skill
// in a labour-law question).
const CONTRACT_NOUNS = /^(?:umowa|kontrakt|ugoda|testament)$/u;
const CONTRACT_OBJECT =
  /(?<![\p{L}])(?:(?:przeanalizuj|przeanalizować|analiz\p{L}*|sprawdź|sprawdzić|oceń|ocenić|przejrzyj|przejrzeć|zweryfikuj|zweryfikować|napisz|napisać|przygotuj|przygotować|sporządź|sporządzić|zredaguj|stwórz|negocj\p{L}*|podpis\p{L}*|zmień|zmienić|popraw\p{L}*|wypowiedz(?:ieć)?|rozwiąż|rozwiązać)\s+(?:\p{L}+\s+){0,3}(?:umow|kontrakt|ugod|testament|owu)\p{L}*|(?:umow|kontrakt|ugod|testament)\p{L}*\s+(?:\p{L}+\s+){0,4}(?:przed\s+podpisaniem|do\s+podpisu|do\s+analizy|do\s+sprawdzenia)|klauzul\p{L}*|(?:zapis|postanowieni)\p{L}*\s+(?:tej\s+|tego\s+)?umow\p{L}*|paragraf\p{L}*|aneks\p{L}*|czy\s+(?:mogę|można)\s+(?:to\s+|tę\s+|ją\s+)?podpisać)/iu;
// Router [8]: a witness or an expert told in the story is not a questioning to prepare;
// "biegły rewident" is an auditor, not a court expert.
const WITNESS_NOUNS = /^(?:świadek|biegły)$/u;
const WITNESS_WORK = /(?<![\p{L}])(?:pytani\p{L}*|przesłuch\p{L}*|przygotow\p{L}*|zezna\p{L}*|cross|rozbi\p{L}*|krzyżow\p{L}*|podważ\p{L}*)(?![\p{L}])/iu;
const EVIDENCE_INTENT = /(?<![\p{L}])(?:dow[oó]d\p{L}*|ocen\p{L}*|oceń|przeanalizuj|analiz\p{L}*|wykorzyst\p{L}*|użyć|sprawdź|zweryfikuj)(?![\p{L}])/iu;

// A question naming a provision ("art. 484 § 2 KC", "§ 7 rozporządzenia").
const PROVISION_ONLY = /(?<![\p{L}])art\.\s*\d+/iu;

// A question about evidence ("czy to wezwanie jest dowodem", "oceń materiał dowodowy").
const EVIDENCE_QUESTION = /(?<![\p{L}])(?:dow[oó]d\p{L}*|dowodow\p{L}*)(?![\p{L}])/iu;

// "Pracuję na umowie zlecenie / o pracę": the person's employment, not a contract to analyse.
const EMPLOYMENT_BASIS = /(?<![\p{L}])na\s+umowi\p{L}*\s+(?:o\s+prac\p{L}*|o\s+dzieło|zlecen\p{L}*|b2b|śmieciow\p{L}*)/giu;

/**
 * The matched phrases that name the task, not only the matter's background: a bare
 * "maile / faktury" without a question about evidence, a contract that is not the
 * object of the request, a witness or expert told in the story (router [1], [6], [8]).
 */
function taskWords(matched: string[], question: string, delivered = ""): string[] {
  const background = (phrase: string): boolean =>
    // Delivered material ("umowa", "faktura") is the object of the work, never background.
    !(delivered && stemPhrase(phrase)?.test(delivered)) &&
    ((EVIDENCE_MEDIA.test(phrase) && !EVIDENCE_INTENT.test(question)) ||
    (CONTRACT_NOUNS.test(phrase) && !CONTRACT_OBJECT.test(question)) ||
    (WITNESS_NOUNS.test(phrase) && (!WITNESS_WORK.test(question) || /biegł\p{L}*\s+rewident/iu.test(question))));
  return matched.every(background) ? [] : matched;
}

export function classifyTask(routes: TaskRoute[], rawQuestion: string, delivered = ""): { route: TaskRoute; matched: string[] } | null {
  // "233 kk" is "art. 233 KK" for the article row.
  const question = provisionsForDetection(rawQuestion).replace(EMPLOYMENT_BASIS, " ");
  let best: { route: TaskRoute; matched: string[]; score: number } | null = null;
  for (const route of routes) {
    if (route.primary === activeJurisdictionPack()) continue;
    const matched = route.phrases.filter((phrase) => stemPhrase(phrase)?.test(question));
    if (!matched.length) continue;
    // "SMS-y i śledzenie" tells the story; "czy te SMS-y są dowodem" asks about evidence.
    if (!taskWords(matched, question, delivered).length) continue;
    const score = matched.reduce((sum, phrase) => sum + phrase.length, 0);
    if (!best || score > best.score) best = { route, matched, score };
  }
  return best ? { route: best.route, matched: best.matched } : null;
}

// shared/ACTIVATION-MATRIX.md: phrase or delivered material -> PRIMARY entry point.
// Its own priority rule: a matrix row beats the router table [1]–[11].
export type MatrixRule = {
  signal: string;
  phrases: string[];
  // What the user delivers ("dostarcza akta / wyrok / pismo przeciwnika").
  delivers: string[];
  withoutPleading: boolean;
  primary: string;
  // "analiza-sadowa-v6 (W1) → pisma-procesowe-v3 (W2)": the next skill of the pipeline.
  then: string | null;
};

export function parseActivationMatrix(markdown: string): MatrixRule[] {
  const section = /## MACIERZ AKTYWACJI[\s\S]*?(?=\n## )/u.exec(markdown)?.[0] ?? "";
  const rules: MatrixRule[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 4 || !cells[2]!.includes("`")) continue;
    const signal = cells[1]!;
    const skills = [...cells[2]!.matchAll(/`([a-z0-9-]+)`/gu)].map((match) => match[1]!);
    if (!skills[0] || !/-v\d|min90/.test(skills[0])) continue;
    const quoted = [...signal.matchAll(/"([^"]+)"/gu)].map((match) => match[1]!);
    // Rows without quotes ("świadek / pytania do przesłuchania / cross-examination",
    // "chronologia / oś czasu / timeline") are phrase lists too; "dostarcza ..." and
    // "a + b" rows describe materials and combinations, not phrases.
    const plain = !quoted.length && !/dostarcz|\+/iu.test(signal) ? [signal.replace(/\(.*?\)/gu, "")] : [];
    const phrases = [...quoted, ...plain].flatMap((text) =>
      text.split(/\s*\/\s*/u).map((phrase) => phrase.trim().toLocaleLowerCase("pl")).filter((phrase) => phrase.length >= 4)
    );
    // "napisz pozew / apelację / zażalenie" in quotes is one verb with alternatives.
    const expanded = phrases.flatMap((phrase, index) => {
      const head = phrases[0]!.split(/\s+/u)[0]!;
      return index > 0 && !phrase.includes(" ") && phrases[0]!.includes(" ") ? [`${head} ${phrase}`] : [phrase];
    });
    const deliveryText = /dostarcz\p{L}*\s+([^|]+)/iu.exec(signal)?.[1] ?? (/\+\s*dostarczone\s+(\p{L}+)/iu.exec(signal)?.[1] ?? "");
    const delivers = deliveryText
      .replace(/\(.*?\)/gu, "")
      .split(/\s*\/\s*|\s+bez\s+/u)
      .map((item) => item.trim().toLocaleLowerCase("pl"))
      .filter((item) => item.length >= 3 && item !== "pisma");
    const pleadingTask = /pismo\s+procesowe\s*\+/iu.test(signal);
    rules.push({
      signal,
      phrases: expanded,
      delivers: pleadingTask ? ["akta"] : delivers,
      withoutPleading: /bez\s+pisma/iu.test(signal),
      primary: skills[0]!,
      then: skills[1] && /→/u.test(cells[2]!) ? skills[1]! : null
    });
  }
  return rules;
}

export type DeliveredMaterial = { category: string; evidence: boolean; label: string; kind?: string };

// What a delivered document counts as in the matrix's words.
function deliveryWords(material: DeliveredMaterial): string[] {
  switch (material.category) {
    case "AKTA":
      return ["akta"];
    case "ORZECZENIE":
      return ["akta", "wyrok", material.label];
    case "PISMO_PROCESOWE":
      return ["akta", "pismo przeciwnika", material.label];
    default:
      return material.evidence ? ["dowody", material.label] : [material.label];
  }
}

export type TaskDecision = {
  source: "MATRIX" | "ROUTER" | "SKILL";
  primary: string;
  then: string | null;
  reason: string;
  route?: TaskRoute;
  // Modules the decision itself requires (e.g. MOD-REDAKCJA for editing a finished pleading).
  modules?: string[];
  // Skills that serve the primary one (analiza-sadowa-v6 reading the files for a pleading).
  auxiliary?: string[];
};

const PLEADING_SKILL = "pisma-procesowe-v3";
// Outputs the user names themselves: a report, a chronology, questions for a witness.
const OWN_OUTPUTS: ReadonlySet<string> = new Set(["raport-sytuacyjny-v2", "raport-klienta-v1", "chronologia-sprawy-v1"]);
const WITNESS_QUESTIONS = /(?<![\p{L}])pyta\p{L}*/iu;

/**
 * A pleading to a court or an authority asked for ("przygotuj podważenie postanowienia",
 * "napisz zażalenie"): pisma-procesowe-v3 leads; the skill the material pointed to (analiza-sadowa-v6,
 * the witness or evidence skill) serves it. A live case (2026-11-16): the court-analysis skill led and the
 * pleading had no register, no matrix of goals and no validation of pisma-procesowe-v3.
 * A simple letter of the catalogue (pisma-proste-v2) and an explicit pipeline step keep their decision.
 */
export function pleadingFirst(decision: TaskDecision | null, question: string, known: (skill: string) => boolean): TaskDecision | null {
  if (!known(PLEADING_SKILL) || !isCourtPleading(question) || asksAbout(question)) return decision;
  if (decision && (decision.primary === PLEADING_SKILL || decision.primary === "pisma-proste-v2" || OWN_OUTPUTS.has(decision.primary))) return decision;
  if (decision?.primary === "przesluchanie-swiadkow-v2-min90" && WITNESS_QUESTIONS.test(question)) return decision;
  if (decision?.then === "pisma-proste-v2") return decision;
  const auxiliary = decision ? [decision.primary, decision.then].filter((skill): skill is string => Boolean(skill) && skill !== PLEADING_SKILL) : [];
  return {
    source: decision?.source ?? "ROUTER",
    primary: PLEADING_SKILL,
    then: null,
    reason: `pismo do sądu lub organu: prowadzi ${PLEADING_SKILL}${auxiliary.length ? `, pomocniczo ${auxiliary.join(", ")} (${decision!.reason})` : ""}`,
    ...(decision?.modules ? { modules: decision.modules } : {}),
    ...(auxiliary.length ? { auxiliary } : {})
  };
}

/**
 * pisma-procesowe-v3 KROK 0, Test A: editing an existing pleading (form, style,
 * length, tone) goes to modules/MOD-REDAKCJA.md, not W1–W3. Signals read from
 * the skill's own "Sygnały:" line.
 */
export type RedactionTest = { skill: string; module: string; signals: string[] };

export function parseRedactionTest(skillMarkdown: string, skill = "pisma-procesowe-v3"): RedactionTest | null {
  const section = /### Test A[\s\S]*?(?=\n### )/u.exec(skillMarkdown)?.[0] ?? "";
  const signalsText = /Sygnały:([\s\S]*?)(?:\n\s*\n|→)/u.exec(section)?.[1] ?? "";
  const signals = [...signalsText.matchAll(/"([^"]+)"/gu)].map((match) => match[1]!.toLocaleLowerCase("pl").split(/\s+na\s+/u)[0]!.trim()).filter(Boolean);
  const module = /`(modules\/MOD-REDAKCJA\.md)`/u.exec(section)?.[1];
  return signals.length && module ? { skill, module: `${skill}/${module}`, signals } : null;
}

// A request to analyse or assess (not to prepare or draft).
export const ANALYSIS_INTENT = /(?<![\p{L}])(?:przeanalizuj|analiz\p{L}*|oceń|ocen\p{L}*|zbadaj|całościow\p{L}*|kompleksow\p{L}*|szans\p{L}*)(?![\p{L}])/iu;
// New substance (theses, provisions, case law) is not a Test A edit.
const NEXT_STEP = /co\s+(?:mam\s+|powinien\p{L}*\s+)?(?:zrobić|robić)|co\s+dalej|od\s+czego\s+zacząć/iu;
const NEW_SUBSTANCE = /(?<![\p{L}])(?:dodaj|dopisz|nowy\s+zarzut|nowe\s+zarzuty|nowe\s+przepisy|orzeczni\p{L}*|argument\p{L}*)(?![\p{L}])/iu;
// "mój sprzeciw", "moje pismo", "naszą odpowiedź na pozew" — not "moje dane osobowe".
const OWN_DOCUMENT =
  /(?<![\p{L}])(?:(?:m[oó]j|moj\p{L}*|nasz\p{L}*|własn\p{L}*)(?:\s+\p{L}+){0,2}?\s+(?:pism\p{L}*|sprzeciw\p{L}*|skarg\p{L}*|wnios\p{L}*|pozew|pozw\p{L}*|wezwani\p{L}*|odwołani\p{L}*|zażaleni\p{L}*|apelacj\p{L}*|projekt\p{L}*|odpowied\p{L}*|zarzut\p{L}*|dokument\p{L}*|tekst\p{L}*|wersj\p{L}*|draft\p{L}*|oświadczeni\p{L}*|umow\p{L}*)|to\s+pismo|ten\s+(?:pozew|projekt)|(?:ten|nasz|m[oó]j)\s+wzór)(?![\p{L}])/iu;
const OWN_CONTRACT =
  /(?<![\p{L}])(?:m[oó]j\p{L}*|moj\p{L}*|nasz\p{L}*|t[eę]j|t[aąę]|ten|tego)(?:\s+\p{L}+){0,2}?\s+(?:umow\p{L}*|aneks\p{L}*|regulamin\p{L}*|porozumieni\p{L}*|polis\p{L}*|kontrakt\p{L}*)(?![\p{L}])/iu;

// A reply to another party's or the court's document ("odpowiedź na pozew", "odpowiedz na
// pismo przygotowawcze", "replika", "ustosunkuj się do apelacji"): a new letter, not an edit.
export const REPLY_REQUEST =
  /(?<![\p{L}])(?:(?:odpowied\p{L}*|replik\p{L}*|ripost\p{L}*|duplik\p{L}*)\s+(?:na|do)\s+(?:\p{L}+\s+){0,3}?(?:pozew|pozw\p{L}*|apelacj\p{L}*|zażaleni\p{L}*|skarg\p{L}*|pism\p{L}*|akt\p{L}*\s+oskarżenia|wezwani\p{L}*|sprzeciw\p{L}*|zarzut\p{L}*|odpowied\p{L}*|zarządzeni\p{L}*|odwołani\p{L}*|wnios\p{L}*|kasacj\p{L}*)|ustosunkuj\p{L}*\s+się\s+do|replik\p{L}*|ripost\p{L}*)(?![\p{L}])/iu;
// Documents between the parties (contracts, agreements, demands and the letters about them)
// are analysed by the contract skill (ACTIVATION-MATRIX "Dokument + wezwanie").
const DOCUMENT_ANALYSIS = "analizator-umow-v1";
// "Odpowiedz na ten dokument", "przygotuj odpowiedź", "odpisz im" with a demand delivered.
export const DEMAND_REPLY = /(?<![\p{L}])(?:odpowiedz|odpowiedź|odpowiedzi|odpowiedzieć|odpisz|odpisać)(?![\p{L}])/iu;
// "Wygeneruj dokument", "generuj pismo", "przygotuj dokument" (the reply to the delivered demand).
const GENERATE_DOCUMENT =
  /(?<![\p{L}])(?:(?:wy)?generuj\p{L}*|przygotuj|napisz|sporządź|zredaguj)\s+(?:\p{L}+\s+){0,2}?(?:dokument\p{L}*|pism\p{L}*|odpowied\p{L}*)(?![\p{L}])/iu;
// "ten dokument", "to wezwanie", "tego pisma": the delivered file named.
const DOCUMENT_REF = /(?<![\p{L}])(?:ten|to|tego|tym|tej|tę|załączon\p{L}*|dołączon\p{L}*)\s+(?:dokument\p{L}*|wezwani\p{L}*|pism\p{L}*)(?![\p{L}])/iu;
// The reply is the user's own text already ("popraw moją odpowiedź", "odpowiedź, którą napisałem").
const OWN_REPLY =
  /(?<![\p{L}])(?:(?:m[oó]j\p{L}*|moj\p{L}*|nasz\p{L}*|własn\p{L}*)\s+(?:\p{L}+\s+){0,2}?(?:odpowied|replik|ripost|projekt|pism|sprzeciw|wersj|draft|tekst)\p{L}*|któr\p{L}*\s+(?:już\s+)?(?:napisał|przygotował|sporządził|zredagował)\p{L}*|to\s+pismo|ten\s+projekt|tę\s+odpowiedź|tej\s+odpowiedzi)(?![\p{L}])/iu;
// A delivered reply or preparatory letter is the user's own draft of that kind.
const REPLY_KINDS = new Set(["ODPOWIEDZ_NA_POZEW", "ODPOWIEDZ_NA_SRODEK", "PISMO_PRZYGOTOWAWCZE", "SPRZECIW"]);
// A court's summons or order named in the message ("wezwanie sądu", "zarządzenie przewodniczącego").
const COURT_SUMMONS_TEXT =
  /(?<![\p{L}])(?:(?:wezwani\p{L}*|zarządzeni\p{L}*|zobowiązani\p{L}*)\s+(?:\p{L}+\s+){0,2}?(?:sądu|sąd\p{L}*|przewodnicząc\p{L}*|referendarz\p{L}*)|(?:sąd|przewodnicząc\p{L}*|referendarz\p{L}*)\s+(?:mnie\s+|nas\s+)?(?:wezwał|zobowiązał|zarządził)\p{L}*)(?![\p{L}])/iu;
const ANSWER_WANTED =
  /(?<![\p{L}])(?:odpowied\p{L}*|odpis\p{L}*|co\s+(?:mam\s+|powinien\p{L}*\s+)?(?:napisać|złożyć|zrobić))(?![\p{L}])/iu;
// A pleading named as what to produce, and "use these documents in the claim".
const PLEADING_NOUN =
  /(?<![\p{L}])(?:pozew|pozw\p{L}*|odpowied\p{L}*\s+na|(?:odpowied|stanowisk|wyjaśnieni|ustosunkowani)\p{L}*\s+(?:\p{L}+\s+){0,2}?do\s+s[ąa]du|apelacj\p{L}*|zażaleni\p{L}*|skarg\p{L}*|replik\p{L}*|pism\p{L}*\s+(?:procesow|przygotowawcz)\p{L}*|wnios\p{L}*\s+dowodow\p{L}*|sprzeciw\p{L}*|zarzut\p{L}*\s+od|odwołani\p{L}*|kasacj\p{L}*|skarg\p{L}*\s+kasacyjn\p{L}*)(?![\p{L}])/iu;
const USE_IN_PLEADING =
  /(?<![\p{L}])(?:wykorzystaj|użyj|powołaj|dołącz|załącz)\p{L}*\s+(?:\p{L}+\s+){0,4}?(?:w|do)\s+(?:\p{L}+\s+)?(?:pozw|odpowiedzi|apelacj|pism|zażaleni|skarg)\p{L}*/iu;

/**
 * pisma-procesowe-v3 MODUŁY-MAPA "opponent-attack-v9 — aktywny gdy: mamy pismo przeciwnika DO
 * OBALENIA": a reply to a delivered pleading names that condition in the words of the skill's
 * module map, so the engine and its checklist are loaded with the stage's modules.
 */
export function opponentPleadingTrigger(question: string, materials: DeliveredMaterial[]): string {
  return REPLY_REQUEST.test(question) && !OWN_REPLY.test(question) && materials.some((material) => material.category === "PISMO_PROCESOWE")
    ? "analiza pisma przeciwnika: pismo przeciwnika do obalenia (odpowiedź na nie)"
    : "";
}

/**
 * Entry point for the task: the activation matrix first (phrases of the question
 * and the materials delivered), then the router table on the question and the
 * kinds of the delivered documents.
 */
// What the matrix means by its rows, said differently: a whole-case analysis is
// "akta" (analiza-sadowa-v6), preparing for a hearing is the hearing skill, a
// report with no addressee is "raport ogólny".
const IMPLIED_ROWS: Array<{ pattern: RegExp; primary: string; row: string }> = [
  {
    pattern: /(?<![\p{L}])(?:(?:całościow|kompleksow)\p{L}*\s+(?:\p{L}+\s+)?analiz|analiz\p{L}*\s+(?:całościow|kompleksow|(?:całej\s+)?sprawy))/iu,
    primary: "analiza-sadowa-v6",
    row: "dostarcza akta / wyrok / pismo przeciwnika (analiza całościowa sprawy)"
  },
  {
    pattern: /(?<![\p{L}])(?:przygot\p{L}*|pytani\p{L}*)(?:\s+\p{L}+){0,4}\s+(?:do|na|przed)\s+(?:\p{L}+\s+)?przesłuchani\p{L}*/iu,
    primary: "przesluchanie-swiadkow-v2-min90",
    row: "świadek / pytania do przesłuchania / cross-examination (przygotowanie do przesłuchania)"
  },
  { pattern: /(?<![\p{L}])raport\p{L}*(?![\p{L}])/iu, primary: "raport-sytuacyjny-v2", row: "\"stan sprawy\" / \"aktualny status\" / raport ogólny" }
];

// Case law asked for ("orzecznictwo do art. 233 KK", "jak sądy interpretują",
// "linia orzecznicza", "podaj wyroki SN", "sprawdź sygnaturę").
const CASE_LAW =
  /(?<![\p{L}])(?:orzecznictw\p{L}*|orzecznicz\p{L}*|precedens\p{L}*|sygnatur\p{L}*|(?:wyrok\p{L}*|uchwał\p{L}*|postanowieni\p{L}*|orzecze\p{L}*|orzeczeń)\s+(?:SN|NSA|WSA|TK|TSUE|ETPC\p{L}*|SA|sąd\p{L}*|Trybunał\p{L}*|Sąd\p{L}*)|(?:podaj|znajdź|wskaż|przytocz|wyszukaj|szukaj|poszukaj|szukam)\s+(?:\p{L}+,?\s+){0,4}(?:wyrok\p{L}*|orzecze\p{L}*|orzeczeń|uchwał\p{L}*)|(?:inn\p{L}*|kolejn\p{L}*|podobn\p{L}*)\s+(?:\p{L}+\s+)?(?:wyrok\p{L}*|orzecze\p{L}*|orzeczeń|uchwał\p{L}*)|jak\s+(?:to\s+)?(?:sądy|SN|NSA)\s+(?:interpretuj\p{L}*|rozumi\p{L}*|stosuj\p{L}*|orzekaj\p{L}*|wykładaj\p{L}*|ocenia\p{L}*))(?![\p{L}])/iu;
// Substantive defences of a letter (sprzeciw, zarzuty). pisma-proste-v2, "Kiedy eskalować do
// pisma-procesowe-v3 (obowiązkowo)": more than one legal basis to analyse; router v3 [4]:
// not for more than one thread. One defence (przedawnienie alone) stays a simple letter.
const DEFENCES = [
  /przedawni/u,
  /potrac/u,
  /legitymacj/u,
  /niewaznos|niewazn\w* (?:umow|czynnos|klauzul)/u,
  /niewymagaln/u,
  /abuzywn|niedozwolon\w* (?:postanowi|klauzul)/u,
  /razaco wygorowan|miarkowani/u,
  /(?:zakwestionow|kwestionuj|kwestionow|zaprzecz)\w* (?:\p{L}+ ){0,2}(?:wysokos|istnieni|zasadnos|podstaw)/u,
  /rekojm|wad\w* (?:towar|rzecz|uslug|robot)/u,
  /uchyl\w* sie od skutkow/u
];

// Terminating a contract: "wypowiedz", "napisz wypowiedzenie", "chcę wypowiedzieć".
const TERMINATION = /(?<![\p{L}])(?:wypowiedz|wypowiedzenie|wypowiedzieć|wypowiadam|wypowiedzi\p{L}*)(?![\p{L}])/iu;

const DRAFT_NOUN = /(?<![\p{L}])(?:przygotowani\p{L}*|napisani\p{L}*|sporządzeni\p{L}*|zredagowani\p{L}*)(?![\p{L}])/iu;

export function defenceCount(question: string): number {
  const text = question.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/gu, "l");
  return DEFENCES.filter((defence) => defence.test(text)).length;
}

const PASSING_DOCUMENT_ROWS = new Set(["analizator-umow-v1", "pisma-procesowe-v3", "pisma-proste-v2"]);
const QUESTION_ONLY = /\?\s*$|(?:^|[.!?]\s+)(?:chcę|chciał\p{L}*)\s+(?:zrozumieć|wiedzieć|się\s+dowiedzieć)(?![\p{L}])/iu;
const REVIEW_REQUEST = /(?<![\p{L}])(?:przeanalizuj|przejrzyj|oceń|sprawdź|zweryfikuj|przeczytaj|popraw|zbadaj|zapis\p{L}*|klauzul\p{L}*|co\s+(?:oznacza\p{L}*|znacz\p{L}*)|m(?:ój|oja|oje|ojej|ojego)\s+(?:umow|polis|regulamin|aneks)\p{L}*)(?![\p{L}])/iu;
const CASE_LAW_LOOKUP =
  /(?<![\p{L}])(?:(?:szukam|szukaj|poszukaj|potrzebuj\p{L}*|chc\p{L}*|prosił\p{L}*|znajdź|wyszukaj|podaj|wskaż|przytocz)\s+(?:\p{L}+,?\s+){0,4}(?:wyrok\p{L}*|orzecze\p{L}*|orzeczeń|orzecznictw\p{L}*|uchwał\p{L}*|sygnatur\p{L}*)|(?:inn\p{L}*|kolejn\p{L}*|podobn\p{L}*)\s+(?:\p{L}+\s+)?(?:wyrok\p{L}*|orzecze\p{L}*|orzeczeń|uchwał\p{L}*)|sygnatur\p{L}*[^.?!]{0,60}?(?:istnieje|potwierdź|czego dotyczy)|(?:sprawdź|zweryfikuj|potwierdź)\p{L}*[^.?!]{0,40}?sygnatur\p{L}*)/iu;
// "Wyrok ETPCz w sprawie Xero Flor przeciwko Polsce, co orzekł?": what a named court said in
// someone else's case, with no judgment delivered, is looked up (router [5]), not analysed.
const NAMED_JUDGMENT =
  /(?<![\p{L}])(?:co\s+(?:\p{L}+\s+){0,3}(?:orzekł\p{L}*|orzekła|rozstrzygnął|rozstrzygnęł\p{L}*|stwierdził\p{L}*|uznał\p{L}*)|o\s+czym\s+(?:jest|był|mówi|traktuje)|czego\s+dotyczy(?:ł)?|przeciwko\s+Polsce|C-\d+\/\d{2})(?![\p{L}])/iu;
// A Supreme Court or NSA case number in the question ("co orzekł SN w III CZP 25/22?"); the
// repertories of common courts ("I C 900/26") are the user's own proceedings.
const TOP_COURT_SIGNATURE =
  // The disciplinary repertories of the SN have no division numeral ("SDI 9/12", "SNO 11/16"; live
  // test 2026-11-15) or one before DSI ("I DSI 3/24").
  /(?<![\p{L}])(?:[IVX]{1,4}\s+(?:CZP|CSK|CSKP|CNP|CNPP|CZ|CO|KZP|KK|KO|KS|KZ|PK|UK|UZP|PZP|PSK|PSKP|USK|USKP|NSNc|NSNk|NSNp|OSK|FSK|GSK|OPS|OPK|FPS|GPS|DSI|DSK)|SDI|SNO|SDU)\s+\d+\/\d{2}(?![\p{L}\d])/u;
const namesTopCourtRuling = (question: string): boolean =>
  TOP_COURT_SIGNATURE.test(question) ||
  signaturesIn(question).some((item) => /^[IVXL]+\s/u.test(item.signature) && item.court === "SN");
// An analysis of the provision itself, besides the case law.
const PROVISION_ANALYSIS =
  /(?<![\p{L}])(?:różnic\p{L}*|porówna\p{L}*|porównaj|wykaż|przesłank\p{L}*|znamion\p{L}*|wykładni\p{L}*|omów|wyjaśnij|przeanalizuj|analiz\p{L}*|co\s+mówi)(?![\p{L}])/iu;

/**
 * ACTIVATION-MATRIX: "CEL: znaleźć / zweryfikować orzeczenie (sygnatura,
 * precedens, linia) → orzeczenia-sadowe-v2 jako PRIMARY"; with an analysis of
 * the provision as well, analizator-przepisow-v2 is the entry point and the case
 * law its next step ("kombinacja PRIMARY+SECONDARY zawsze dopuszczalna").
 */
const NAMED_OUTPUTS: ReadonlySet<string> = new Set([
  "raport-sytuacyjny-v2",
  "raport-klienta-v1",
  "chronologia-sprawy-v1",
  "przesluchanie-swiadkow-v2-min90"
]);

// The clause a court or an office puts on its own decision (wykonalności, prawomocności, ostateczności) is no
// clause of a contract: a question about it went to analizator-umow-v1 (benchmark 02 run, 2026-12-31).
const COURT_CLAUSE = /(?<!\p{L})klauzul\p{L}*(?=[^.?!]{0,60}?(?<!\p{L})(?:wykonalno[sś]ci|prawomocno[sś]ci|ostateczno[sś]ci)(?!\p{L}))/giu;
/** The letter itself, named or asked for ("Wniosek o klauzulę wykonalności"). */
const CLAUSE_LETTER = /(?<!\p{L})wnios\p{L}*\s+o\s+(?:\p{L}+\s+){0,2}klauzul/iu;
const REVIEWED_CONTRACT = /(?<!\p{L})(?:um[oó]w|aneks|regulamin)\p{L}*/iu;

export function decideTask(
  routes: TaskRoute[],
  matrix: MatrixRule[],
  rawQuestion: string,
  materials: DeliveredMaterial[] = [],
  redaction: RedactionTest | null = null,
  simpleLetters: { skill: string; entries: SchemaEntry[] } | null = null
): TaskDecision | null {
  rawQuestion = politeAsCommand(rawQuestion).replace(COURT_CLAUSE, (clause: string) => (asksToDraft(rawQuestion) || CLAUSE_LETTER.test(rawQuestion) || REVIEWED_CONTRACT.test(rawQuestion) ? clause : "stwierdzenie"));
  const decision = guideOnlyOnRequest(decideTaskOnce(routes, matrix, rawQuestion, materials, redaction, simpleLetters), rawQuestion);
  const guideKnown = routes.some((route) => route.primary === GUIDE) || matrix.some((rule) => rule.primary === GUIDE || rule.then === GUIDE);
  if (!GUIDE_CALLED.test(rawQuestion) || !guideKnown || decision?.primary === GUIDE) return decision;
  // The user called the guide by name: it leads, the skill the task picked follows.
  return { source: "ROUTER", primary: GUIDE, then: decision?.primary ?? null, reason: "użytkownik wywołał przewodnik prawny" };
}

// przewodnik-prawny-v2 only when the user calls it (user 2026-12-13: "Przewodnik prawny to tylko na
// wywołanie użytkownika, nic więcej"): pinned in the mechanical mode or named in the message. A row
// that would lead with it gives way to its next step ("co to znaczy" -> analizator-przepisow-v2), else
// to the plain answer of the domain.
const GUIDE = "przewodnik-prawny-v2";
const GUIDE_NAMED = /przewodnik/iu;
const GUIDE_CALLED = /przewodnik\p{L}*\s+prawn/iu;
function guideOnlyOnRequest(decision: TaskDecision | null, rawQuestion: string): TaskDecision | null {
  if (!decision || GUIDE_NAMED.test(rawQuestion)) return decision;
  const rest: TaskDecision = decision.auxiliary ? { ...decision, auxiliary: decision.auxiliary.filter((skill) => skill !== GUIDE) } : decision;
  if (decision.primary !== GUIDE) return decision.then === GUIDE ? { ...rest, then: null } : rest;
  if (!decision.then || decision.then === GUIDE) return null;
  return { ...rest, primary: decision.then, then: null, reason: `${decision.reason}; ${GUIDE} tylko na wywołanie użytkownika` };
}

function decideTaskOnce(
  routes: TaskRoute[],
  matrix: MatrixRule[],
  rawQuestion: string,
  materials: DeliveredMaterial[] = [],
  redaction: RedactionTest | null = null,
  simpleLetters: { skill: string; entries: SchemaEntry[] } | null = null
): TaskDecision | null {
  const decision = decideTaskByRows(routes, matrix, rawQuestion, materials, redaction, simpleLetters);
  if (explicitHandoff(rawQuestion, () => true)) return decision;
  const known = (skill: string) => routes.some((route) => route.primary === skill) || matrix.some((rule) => rule.primary === skill || rule.then === skill);
  const request = requestOf(withoutRoutingMarkers(rawQuestion));
  const simple = simpleLetterFirst(evidenceAnalysisFirst(decision, request, known), request, materials, simpleLetters);
  const decided = contractEditFirst(lawQuestionFirst(pleadingFirst(simple, request, known), request, materials, known), request, known);
  return namedWorkFirst(decided, request, materials, known, redaction);
}

// The work the message itself names wins over what the delivered files suggest (routing benchmark
// 2026-12-11: "uporządkuj formę tej apelacji" -> court analysis, "oceń tę umowę" with an e-mail
// attached -> evidence, "znajdź orzeczenia" with the pozew -> court analysis).
const FORM_ONLY =
  /(?<![\p{L}])(?:uporz[aą]dkuj\s+form|wyg[lł]ad[zź]|popraw\p{L}*\s+(?:\p{L}+\s+)?(?:styl|j[eę]zyk|redakc|interpunkc|liter[oó]wk)|przeredaguj|skr[oó][cć](?![\p{L}])|redakcyjn)/iu;
const NEW_ARGUMENT = /(?<![\p{L}])(?:zarzut|argument|orzeczni|orzecze[nń]|przepis|roszcze|twierdze)\p{L}*/iu;
const OTHER_OBJECT = /(?<![\p{L}])(?:raport|umow|aneks|regulamin|chronologi|streszczeni)/iu;
const CASE_LAW_SEARCH =
  /(?<![\p{L}])(?:(?:znajd[zź]|wyszukaj|poszukaj)\s+(?:\p{L}+\s+){0,2}(?:orzecz|orzeczni|wyrok[oó]w|judykat)|jakie\s+(?:s[aą]|jest)\s+(?:\p{L}+\s+){0,2}(?:orzeczeni|orzecznictw))/iu;
const CLIENT_REPORT = /(?<![\p{L}])raport\p{L}*\s+dla\s+(?:\p{L}+\s+){0,2}klient/iu;
const STATUTE_ANALYSIS = /(?<![\p{L}])(?:analiz\p{L}*|przeanalizuj)\s+przepis/iu;
const NAMED_SIMPLE_LETTER =
  /(?<![\p{L}])(?:napisz|przygotuj|sporz[aą]d[zź]|zredaguj|opracuj)\s+(?:(?:mi|nam|prosz[eę])\s+)?(?:(?:przeds[aą]dowe|ostateczne)\s+)?(?:wezwanie\s+do\s+(?:zap[lł]aty|usuni[eę]cia|wykonania|zaprzestania)|(?:o[sś]wiadczenie\s+o\s+)?(?:wypowiedzeni|odst[aą]pieni)|reklamacj)/iu;
const CONTRACT_REVIEW =
  /(?<![\p{L}])(?:oce[nń]|zweryfikuj|sprawd[zź]|przejrzyj|przeanalizuj|zaopiniuj)\s+(?:\p{L}+\s+){0,2}(?:umow[eęy]|aneks|regulamin)(?![\p{L}]*\s+dowod)/iu;

// A payment order is what the court gives on a statement of claim (KPC art. 480¹–505): "przygotuj
// nakaz zapłaty", "chcę uzyskać nakaz zapłaty" ask for the pozew, not for the analysis of an order.
const PAYMENT_ORDER_SOUGHT =
  /(?<![\p{L}])(?:napisz|przygotuj|sporz[aą]d[zź]|zredaguj|opracuj|wygeneruj|stw[oó]rz|zr[oó]b|potrzebuj\p{L}*|uzyska\p{L}*|wyst[aą]pi\p{L}*|z[lł]o[zż]y\p{L}*|wnie[sś]\p{L}*|pro(?:s|ś)[bz]\p{L}*)[^.?!]{0,60}?(?<![\p{L}])nakaz(?:u|em)?\s+zap[lł]aty/iu;
const PAYMENT_ORDER_HELD =
  /(?<![\p{L}])(?:od|sprzeciw\p{L}*|zarzut\p{L}*|klauzul\p{L}*|wykonalno\p{L}*|odpis\p{L}*|egzekucj\p{L}*|dor[eę]cz\p{L}*|uchyleni\p{L}*|uzasadnieni\p{L}*|analiz\p{L}*|streszczeni\p{L}*|opini\p{L}*|dosta[lł]\p{L}*|otrzyma[lł]\p{L}*|przeciw(?:ko)?\s+mnie)(?![\p{L}])/iu;
const PLEADING_BY_NAME = /(?<![\p{L}])(?:akt\p{L}*\s+oskar[zż]eni|skarg\p{L}*\s+(?:do\s+(?:etpc|europejskiego\s+trybuna)|o\s+wznowienie))/iu;
const LETTER_BY_NAME = /(?<![\p{L}])(?:pro[sś]b[eęay]|list(?:u|y|em)?\s+do|wniosek\s+o\s+zabezpieczenie|odwo[lł]anie\s+(?:\p{L}+\s+){0,3}(?:ubezpieczyciel|zak[lł]adu\s+ubezpiecze[nń]))/iu;
// Documents the contract skill generates or checks (its SKILL.md: GENEROWANIE DOKUMENTÓW, CAL-GATE).
const AGREEMENT_BY_NAME =
  /(?<![\p{L}])(?:uchwa[lł]|protok[oó][lł]|og[oó]ln\p{L}*\s+warunk|porozumieni|deklaracj\p{L}*\s+wekslow|weksel|ofert|term\s*sheet|statut|zgod[eę]\s+na)/iu;

const AGREEMENT_DRAFTED = /(?<![\p{L}])(?:napisz|przygotuj|sporz[aą]d[zź]|zredaguj|opracuj|wygeneruj|stw[oó]rz|zr[oó]b)\s+(?:(?:mi|nam)\s+)?(?:projekt\s+)?(?:umow|ugod|aneks|porozumieni)/iu;

export function namedWorkFirst(
  decision: TaskDecision | null,
  question: string,
  materials: DeliveredMaterial[],
  known: (skill: string) => boolean,
  redaction: RedactionTest | null
): TaskDecision | null {
  const to = (primary: string, reason: string, modules?: string[]): TaskDecision | null =>
    decision?.primary === primary && !modules
      ? decision
      : known(primary)
        ? { source: decision?.source ?? "ROUTER", primary, then: null, reason: `prośba użytkownika: ${reason}`, ...(modules ? { modules } : {}) }
        : decision;
  if (redaction && FORM_ONLY.test(question) && !OTHER_OBJECT.test(question) && !NEW_SUBSTANCE.test(question) && materials.some((material) => material.category === "PISMO_PROCESOWE")) {
    return to(redaction.skill, "redakcja formy gotowego pisma", [redaction.module]);
  }
  if (CASE_LAW_SEARCH.test(question) && !asksToDraft(question)) return to("orzeczenia-sadowe-v2", "wyszukanie orzecznictwa");
  if (CLIENT_REPORT.test(question)) return to("raport-klienta-v1", "raport dla klienta");
  if (STATUTE_ANALYSIS.test(question) && !materials.length) return to("analizator-przepisow-v2", "analiza przepisów");
  if (PAYMENT_ORDER_SOUGHT.test(question) && !PAYMENT_ORDER_HELD.test(question)) return to(PLEADING_SKILL, "pozew o wydanie nakazu zapłaty");
  // An edit of a document the message names; with files delivered their kind decides (editsDelivered).
  const edited = materials.length ? undefined : editedDocumentSkill(question);
  if (edited) return to(edited, "zmiana dokumentu nazwanego w poleceniu");
  // The user's own document came to be corrected or completed ("uzupełnij braki" + the pozew went to the
  // court analysis as the opponent's letter, 2026-12-29). An assessment or a reply asked for stays as routed.
  const own = materials.length && !ANALYSIS_INTENT.test(question) && !REPLY_REQUEST.test(question) && !asksToDraft(question) ? deliveredEditSkill(question, materials) : null;
  // New charges, arguments or law for one's pleading keep the analysis before the pleading; data to put in do not.
  const analysisFirst = own === PLEADING_SKILL && decision?.then === own && NEW_ARGUMENT.test(question);
  if (own && own !== decision?.primary && !analysisFirst) {
    const form = redaction && own === redaction.skill && !NEW_SUBSTANCE.test(question) ? [redaction.module] : undefined;
    return to(own, "zmiana dostarczonego dokumentu", form);
  }
  if (asksToDraft(question)) {
    if (PLEADING_BY_NAME.test(question) && !REPLY_REQUEST.test(question)) return to(PLEADING_SKILL, "pismo procesowe nazwane w poleceniu");
    if (LETTER_BY_NAME.test(question) && !/(?<![\p{L}])(?:pozew|pozw|apelacj|za[zż]aleni)/iu.test(question) && (!decision || !materials.length) && defenceCount(question) < 2) return to("pisma-proste-v2", "pismo proste nazwane w poleceniu");
    if ((!decision && AGREEMENT_BY_NAME.test(question)) || (decision?.primary === "analiza-sadowa-v6" && AGREEMENT_DRAFTED.test(question))) return to("analizator-umow-v1", "dokument z katalogu skilla umów");
  }
  if (NAMED_SIMPLE_LETTER.test(question) && defenceCount(question) < 2) return to("pisma-proste-v2", "pismo proste nazwane w poleceniu");
  if (CONTRACT_REVIEW.test(question) && !asksToDraft(question)) return to("analizator-umow-v1", "przegląd umowy");
  return decision;
}

// Asked to assess the evidence ("przeanalizuj materiał dowodowy", "które dowody wspierają powoda",
// "jakie są luki dowodowe"): the evidence skill, not the court analysis the delivered files point to
// (live test 2026-11-27, Sonnet: analiza-sadowa-v6 answered).
const EVIDENCE_ANALYSIS =
  /(?<![\p{L}])(?:(?:przeanalizuj|analiz\p{L}*|oceń|ocen\p{L}*|zbadaj|sprawdź|zestaw\p{L}*|porównaj)\s+(?:\p{L}+\s+){0,2}(?:materia\p{L}*\s+dowodow\p{L}*|dowod\p{L}*|dowód)|materia\p{L}*\s+dowodow\p{L}*|któr\p{L}*\s+dowod\p{L}*|luk\p{L}*\s+(?:w\s+)?dowod\p{L}*|luk\p{L}*\s+dowodow\p{L}*|sił\p{L}*\s+dowod\p{L}*)/iu;
export function evidenceAnalysisFirst(decision: TaskDecision | null, question: string, known: (skill: string) => boolean): TaskDecision | null {
  const skill = "analizator-dowodow-v3";
  if (!known(skill) || !EVIDENCE_ANALYSIS.test(question) || asksToDraft(question) || WITNESS_QUESTIONS.test(question) && /świad/iu.test(question)) return decision;
  if (decision && decision.primary !== "analiza-sadowa-v6") return decision;
  return { source: decision?.source ?? "ROUTER", primary: skill, then: null, reason: `prośba użytkownika: ocena materiału dowodowego${decision ? ` (zamiast ${decision.primary})` : ""}` };
}

// A letter of the simple catalogue asked for ("napisz wniosek o odroczenie rozprawy") stays with
// pisma-proste-v2 when the case's files are on: the delivered pleadings named the court analysis and
// then the pleading pipeline, which waited for its state (409, live test 2026-11-27). Substantive
// defences still escalate (decideTaskByRows).
export function simpleLetterFirst(
  decision: TaskDecision | null,
  question: string,
  materials: DeliveredMaterial[],
  simpleLetters: { skill: string; entries: SchemaEntry[] } | null
): TaskDecision | null {
  if (!simpleLetters || !materials.length || !asksToDraft(question)) return decision;
  // Evidence or a contract in the files is the motion's material ("napisz wniosek o odroczenie rozprawy" with a
  // medical certificate went to the pleading, 2026-12-27).
  const material = ["analiza-sadowa-v6", "analizator-dowodow-v3", PLEADING_SKILL, ...(/(?<![\p{L}])wnios(?:ek|ku)\s+o(?![\p{L}])/iu.test(question) ? ["analizator-umow-v1"] : [])];
  if (decision && !material.includes(decision.primary)) return decision;
  // A reply to a delivered letter or decision, an appeal, a complaint: the pleading pipeline.
  if (defenceCount(question) >= 2 || PLEADING_NOUN.test(question) || REPLY_REQUEST.test(question) || /odpowied\p{L}*/iu.test(question)) return decision;
  const named = requestIntent(question, (skill) => skill === simpleLetters.skill);
  if (named?.primary !== simpleLetters.skill) return decision;
  return { source: "ROUTER", primary: simpleLetters.skill, then: null, reason: `prośba użytkownika: pismo proste z katalogu ${simpleLetters.skill}${decision ? ` (zamiast ${decision.primary})` : ""}` };
}

// Editing a contract's clause ("Popraw § 5 tej umowy", "zmień karę umowną w umowie") is the contract
// skill's redaction, not the statute analysis a "§" picks (probe 2026-11-26).
const CONTRACT_EDIT = /(?<![\p{L}])(?:popraw|zmień|zmien|przeredaguj|zredaguj|dodaj|dopisz|usuń|usun|skreśl|wykreśl|uzupełnij|doprecyzuj)\p{L}*/iu;
const POWER_OF_ATTORNEY = /(?<![\p{L}])(?:pełnomocnictw|pelnomocnictw|prokur(?:ę|e|y)(?![\p{L}]))/iu;
const CONTRACT_WORD = /(?<![\p{L}])(?:umow|aneks|porozumieni|regulamin)\p{L}*/iu;
// przewodnik-prawny-v2 keeps "co to znaczy" and explanations (ACTIVATION-MATRIX: przewodnik, then analizator-przepisow-v2).
const CONCEPT_YIELDS: ReadonlySet<string> = new Set(["pisma-proste-v2", "analizator-umow-v1"]);

const LAW_ABOUT_CHANGE = /(?:^|[.!?]\s+)czy\s+(?!mo[zż]esz|mog[lł])[^.!?]*\?\s*$/iu;

export function contractEditFirst(decision: TaskDecision | null, question: string, known: (skill: string) => boolean): TaskDecision | null {
  if (decision && decision.primary !== "analizator-przepisow-v2") return decision;
  // "Czy pracodawca może zmienić umowę bez mojej zgody?" asks about law.
  if (LAW_ABOUT_CHANGE.test(question)) return decision;
  // "wypowiedzenie zmieniające" is a notion, not an edit verb.
  if (conceptQuestion(question)) return decision;
  // "przygotuj pełnomocnictwo/prokurę": the contract skill's corporate documents (its SKILL.md, Ścieżka C).
  if (!decision && POWER_OF_ATTORNEY.test(question) && asksToDraft(question) && known("analizator-umow-v1")) {
    return { source: "ROUTER", primary: "analizator-umow-v1", then: null, reason: "prośba użytkownika: pełnomocnictwo lub prokura" };
  }
  if (!CONTRACT_EDIT.test(question) || !CONTRACT_WORD.test(question) || !known("analizator-umow-v1")) return decision;
  return { source: decision?.source ?? "ROUTER", primary: "analizator-umow-v1", then: null, reason: `redakcja postanowienia umowy${decision ? ` (zamiast ${decision.primary})` : ""}` };
}

// Skills a question about the law or case law is taken from when it has no document of its own:
// the court-analysis, evidence and witness skills and a pleading named in a question (live probe
// 2026-11-26: "Sprawdź, czy wyrok TK K 1/20 obowiązuje" -> analiza-sadowa-v6, "Jak sądy oceniają
// zeznania świadka…" -> the witness skill, "Podaj przepisy dotyczące terminu na odwołanie" -> the
// pleading pipeline, "Jaka jest podstawa prawna…" -> no skill).
const YIELDS_TO_LAW_QUESTION: ReadonlySet<string> = new Set(["analiza-sadowa-v6", "analizator-dowodow-v3", "przesluchanie-swiadkow-v2-min90", "pisma-procesowe-v3"]);

const AGREEMENT_POINT = /§\s*\d+[a-z]?(?:\s*(?:ust|pkt|lit)\.\s*[\da-z]+)*\s+(?:\p{L}+\s+){0,2}(?:umow|aneks|regulamin|kontrakt|porozumieni)\p{L}*|(?<![\p{L}])(?:umow|aneks|regulamin|kontrakt|porozumieni)\p{L}*[^.?!]{0,30}?§\s*\d/iu;

export function lawQuestionFirst(
  decision: TaskDecision | null,
  question: string,
  materials: DeliveredMaterial[],
  known: (skill: string) => boolean
): TaskDecision | null {
  if (materials.length) return decision;
  // "Co oznacza § 7 ust. 2 umowy?": a point of the user's agreement, not of an act.
  if (AGREEMENT_POINT.test(question) && !/(?<![\p{L}])art\.|kodeks|ustaw|(?<![\p{L}])k\.?\s?c(?![\p{L}])/iu.test(question) && known("analizator-umow-v1")) {
    return !decision || YIELDS_TO_LAW_QUESTION.has(decision.primary) || CONCEPT_YIELDS.has(decision.primary)
      ? { source: decision?.source ?? "ROUTER", primary: "analizator-umow-v1", then: null, reason: "pytanie o postanowienie umowy" }
      : decision;
  }
  // A request to draft or for questions to a witness keeps its skill.
  if (decision?.primary === "pisma-procesowe-v3" && !asksAbout(question) && /(?<![\p{L}])(?:napisz|przygotuj|sporządź|zredaguj|opracuj)/iu.test(question)) return decision;
  if (decision?.primary === "przesluchanie-swiadkow-v2-min90" && WITNESS_QUESTIONS.test(question) && /(?<![\p{L}])(?:przygotuj|ułóż|napisz)/iu.test(question)) return decision;
  // Explaining a notion or a difference (conceptQuestion): no letter, no contract to review (probe
  // 2026-11-27: "różnica między rozwiązaniem umowy a odstąpieniem" -> pisma-proste-v2, "czym różni się
  // wypowiedzenie zmieniające od porozumienia" -> analizator-umow-v1, most others -> no skill).
  const concept = conceptQuestion(question) && !caseLawQuestion(question);
  if (decision && !YIELDS_TO_LAW_QUESTION.has(decision.primary) && !(concept && CONCEPT_YIELDS.has(decision.primary))) return decision;
  // One notion explained ("co to jest", "co oznacza pojęcie"): the guide, then the statute skill
  // (ACTIVATION-MATRIX "co to znaczy" / wyjaśnienie); a comparison of notions: the statute skill.
  if (concept && !statuteQuestion(question) && !differenceQuestion(question) && known("przewodnik-prawny-v2")) {
    return { source: decision?.source ?? "ROUTER", primary: "przewodnik-prawny-v2", then: known("analizator-przepisow-v2") ? "analizator-przepisow-v2" : null, reason: "wyjaśnienie pojęcia prawnego (macierz aktywacji: przewodnik, potem analiza przepisów)" };
  }
  const target = caseLawQuestion(question) ? "orzeczenia-sadowe-v2" : statuteQuestion(question) || concept ? "analizator-przepisow-v2" : null;
  if (!target || !known(target)) return decision;
  return {
    source: decision?.source ?? "ROUTER",
    primary: target,
    then: null,
    reason: `${target === "orzeczenia-sadowe-v2" ? "pytanie o orzecznictwo" : "pytanie o przepisy"}${decision ? ` (zamiast ${decision.primary})` : ""}`
  };
}

function decideTaskByRows(
  routes: TaskRoute[],
  matrix: MatrixRule[],
  rawQuestion: string,
  materials: DeliveredMaterial[] = [],
  redaction: RedactionTest | null = null,
  simpleLetters: { skill: string; entries: SchemaEntry[] } | null = null
): TaskDecision | null {
  // A full case description: the closing request decides, without pasted routing markers.
  let intent: { primary: string; reason: string } | null = null;
  if (!explicitHandoff(rawQuestion, () => true)) {
    rawQuestion = requestOf(withoutRoutingMarkers(rawQuestion));
    const known = (skill: string) => routes.some((route) => route.primary === skill) || matrix.some((rule) => rule.primary === skill);
    const named = requestIntent(rawQuestion, known);
    // With delivered files the matrix row of the material decides, except for an output the
    // user names ("raport sytuacyjny tej sprawy" + akta is the report, not the court analysis).
    if (!materials.length || (named && NAMED_OUTPUTS.has(named.primary))) intent = named;
  }
  const matrixDecision = decideTaskByMatrix(routes, matrix, rawQuestion, materials, redaction, simpleLetters);
  // The table's own decision when it names the same skill (it carries the letter's schema).
  const decision =
    intent && matrixDecision?.primary !== intent.primary
      ? { source: "ROUTER" as const, primary: intent.primary, then: null, reason: `prośba użytkownika: ${intent.reason}` }
      : matrixDecision;
  if (decision?.primary === "pisma-proste-v2" && (asksToDraft(rawQuestion) || DRAFT_NOUN.test(rawQuestion)) && defenceCount(rawQuestion) >= 2) {
    return {
      source: "ROUTER",
      primary: "pisma-procesowe-v3",
      then: null,
      reason: "kilka zarzutów merytorycznych: obowiązkowa eskalacja z pisma-proste-v2 (więcej niż jedna podstawa prawna)"
    };
  }
  const caseLaw = "orzeczenia-sadowe-v2";
  const known = routes.some((route) => route.primary === caseLaw) || matrix.some((rule) => rule.primary === caseLaw);
  const question = provisionsForDetection(rawQuestion);
  if (!known || !(CASE_LAW.test(question) || (!materials.length && namesTopCourtRuling(question))) || explicitHandoff(rawQuestion, () => true)) return decision;
  // "Szukam wyroków NSA o...", "Sprawdź, czy sygnatura I CSK 123/18 istnieje": a lookup, not the analysis of a judgment the user has.
  if (decision?.primary === "analiza-sadowa-v6" && (CASE_LAW_LOOKUP.test(question) || (!materials.length && (NAMED_JUDGMENT.test(question) || namesTopCourtRuling(question))))) {
    return { source: "MATRIX", primary: caseLaw, then: null, reason: "macierz aktywacji: cel — znaleźć / zweryfikować orzeczenie (wyszukanie, nie analiza posiadanego)" };
  }
  if (!decision) {
    return { source: "MATRIX", primary: caseLaw, then: null, reason: "macierz aktywacji: cel — znaleźć / zweryfikować orzeczenie (sygnatura, precedens, linia)" };
  }
  if (decision.primary !== "analizator-przepisow-v2" || decision.then) return decision;
  return PROVISION_ANALYSIS.test(question)
    ? { ...decision, then: caseLaw, reason: `${decision.reason}; orzecznictwo do przepisu → ${caseLaw}` }
    : { ...decision, primary: caseLaw, reason: `macierz aktywacji: cel — orzecznictwo do przepisu (${decision.reason})` };
}

// Test A, "Użytkownik dostarczył treść GOTOWEGO pisma": an editing verb of the skill's signals
// aimed at the delivered letter ("popraw styl tego sprzeciwu", "przeredaguj wezwanie na bardziej
// stanowcze"). "zredaguj" also drafts anew, so it needs a pointer to the delivered text;
// "sprawdź" alone is a review, not an edit.
const DELIVERED_REF = /(?<![\p{L}])(?:ten|tego|tej|tę|to|tym|tą|powyższ\p{L}*|załączon\p{L}*|dołączon\p{L}*)(?![\p{L}])/iu;

function editsDelivered(question: string, materials: DeliveredMaterial[], redaction: RedactionTest | null): string | undefined {
  if (!redaction || !materials.length) return undefined;
  const verbs = [...new Set(redaction.signals.map((phrase) => phrase.split(/\s+/u)[0]!))].filter((verb) => !/^sprawd/u.test(verb));
  const verb = verbs.find((candidate) => stemPhrase(candidate)?.test(question));
  return verb && (!/^zredag/u.test(verb) || DELIVERED_REF.test(question)) ? verb : undefined;
}

function decideTaskByMatrix(
  routes: TaskRoute[],
  matrix: MatrixRule[],
  rawQuestion: string,
  materials: DeliveredMaterial[] = [],
  redaction: RedactionTest | null = null,
  simpleLetters: { skill: string; entries: SchemaEntry[] } | null = null
): TaskDecision | null {
  // The user pressed "continue" on a pipeline step: that skill, explicitly.
  const known = new Set([...routes.map((route) => route.primary), ...matrix.flatMap((rule) => [rule.primary, rule.then ?? ""])]);
  const handoff = explicitHandoff(rawQuestion, (skill) => known.has(skill));
  if (handoff) return { source: "MATRIX", primary: handoff, then: null, reason: "następny etap pipeline'u wskazany przez użytkownika" };
  const question = provisionsForDetection(rawQuestion);
  // One's own simple letter to check or improve ("sprawdź mój sprzeciw od nakazu"):
  // pisma-proste-v2 with that letter's schema, not the pleading redaction of Test A.
  const editVerb = editsDelivered(question, materials, redaction);
  const ownSimple = simpleLetters && (OWN_DOCUMENT.test(question) || editVerb) ? matchSchema(simpleLetters.entries, question) : null;
  // The delivered letter may be that simple letter itself ("sprawdź mój sprzeciw" + the sprzeciw).
  if (ownSimple && simpleLetters && !materials.some((material) => material.category === "PISMO_PROCESOWE" && material.kind !== "SPRZECIW")) {
    return {
      source: "SKILL",
      primary: simpleLetters.skill,
      then: null,
      reason: `sprawdzenie własnego pisma prostego (${ownSimple.why}; M8 lista kontrolna)`,
      modules: ownSimple.resources
    };
  }
  // A court summons or order (router R-3.54-b): the letter follows from what it demands.
  const summons =
    materials.find((material) => material.kind?.startsWith("WEZWANIE_SADU"))?.kind ??
    (COURT_SUMMONS_TEXT.test(question)
      ? COURT_POSITION.test(question)
        ? "WEZWANIE_SADU_STANOWISKO"
        : COURT_FORMAL.test(question)
          ? "WEZWANIE_SADU_BRAKI"
          : "WEZWANIE_SADU"
      : null);
  if (summons && simpleLetters && (asksToDraft(question) || REPLY_REQUEST.test(question) || ANSWER_WANTED.test(question))) {
    return summons === "WEZWANIE_SADU_STANOWISKO"
      ? {
          source: "SKILL",
          primary: "pisma-procesowe-v3",
          then: null,
          reason: "odpowiedź na wezwanie / zarządzenie sądu żądające stanowiska, twierdzeń lub wniosków dowodowych (router R-3.54-b)"
        }
      : {
          source: "SKILL",
          primary: simpleLetters.skill,
          then: null,
          reason:
            summons === "WEZWANIE_SADU_BRAKI"
              ? "odpowiedź na wezwanie sądu do uzupełnienia braku formalnego lub złożenia dokumentu (router R-3.54-b)"
              : "odpowiedź na wezwanie sądu: odczytaj jego treść — żądanie stanowiska, twierdzeń lub dowodów to pisma-procesowe-v3 (router R-3.54-b)"
        };
  }
  // A demand between the parties delivered (przedsądowe wezwanie do zapłaty): ACTIVATION-MATRIX
  // "Dokument + wezwanie" -> analizator-umow-v1 assesses the document and what it rests on
  // (umowa, porozumienie, kara umowna); a reply asked for in any words ("odpowiedz na ten
  // dokument", "wygeneruj dokument") is its next stage, the letter of pisma-proste-v2.
  const demand = materials.some((material) => material.kind === "WEZWANIE");
  const documentSkill = known.has(DOCUMENT_ANALYSIS) ? DOCUMENT_ANALYSIS : "analizator-dowodow-v3";
  const replyWanted =
    repliesToDemand(question) ||
    // "Odpowiedź na to pismo" names the delivered demand; "popraw to pismo" is one's own text.
    (demand && (REPLY_REQUEST.test(question) || (!OWN_REPLY.test(question) && (DEMAND_REPLY.test(question) || GENERATE_DOCUMENT.test(question)))));
  if (simpleLetters && replyWanted) {
    return {
      source: "SKILL",
      primary: demand ? documentSkill : simpleLetters.skill,
      then: demand ? simpleLetters.skill : null,
      reason: demand
        ? "odpowiedź na otrzymane wezwanie (dokument między stronami): najpierw analiza wezwania i jego podstawy (macierz: Dokument + wezwanie), potem pismo (bez schematu wezwania wierzyciela SPE)"
        : "odpowiedź na wezwanie do zapłaty (pismo proste, bez schematu wezwania wierzyciela SPE)"
    };
  }
  // The demand itself assessed ("przeanalizuj ten dokument", "czy ta kara umowna jest zasadna"):
  // a document between the parties, not evidence without a letter. "Co mam zrobić" stays the guide.
  if (
    demand &&
    !NEXT_STEP.test(question) &&
    // One's own letter ("popraw to pismo", "sprawdź moje wezwanie") stays with the letter skills.
    !OWN_DOCUMENT.test(question) &&
    materials.every((material) => material.kind === "WEZWANIE" || material.category === "UMOWA") &&
    // "Wyjaśnij art. 484 § 2 KC" asks about the provision, not the demand (analizator-przepisow-v2).
    !(PROVISION_ONLY.test(question) && !DOCUMENT_REF.test(question) && !ANALYSIS_INTENT.test(question)) &&
    (ANALYSIS_INTENT.test(question) || REVIEW_REQUEST.test(question) || asksAbout(question) || DOCUMENT_REF.test(question))
  ) {
    return {
      source: "MATRIX",
      primary: documentSkill,
      then: null,
      reason: "macierz aktywacji: Dokument + wezwanie (analiza dokumentu między stronami i jego podstawy)"
    };
  }
  // Test A: a finished pleading delivered (or "my letter") and a request about its form.
  // A new reply to the delivered pleading ("zredaguj odpowiedź na ten pozew") is not one.
  const newReply =
    REPLY_REQUEST.test(question) && !OWN_REPLY.test(question) && !materials.some((material) => REPLY_KINDS.has(material.kind ?? ""));
  // "Popraw to pismo" with nothing delivered or pasted: no text whose kind Test A could judge.
  const unseenText = !materials.length && question.length < 200 && genericEdit(question);
  if (redaction && !NEW_SUBSTANCE.test(question) && !newReply && !unseenText) {
    // "Popraw zapisy w mojej umowie": the user's own contract is redacted by analizator-umow-v1
    // (REDACTION mode), not by the pleading redaction of Test A.
    const ownContract = OWN_CONTRACT.test(question) && !materials.some((material) => material.category === "PISMO_PROCESOWE");
    const ownPleading =
      !ownContract && (materials.some((material) => material.category === "PISMO_PROCESOWE") || OWN_DOCUMENT.test(question));
    // The skill's signals, and their verbs ("popraw", "zredaguj", "skróć"...) for the user's own letter.
    const verbs = [...new Set(redaction.signals.map((phrase) => phrase.split(/\s+/u)[0]!))];
    const signal =
      redaction.signals.find((phrase) => stemPhrase(phrase)?.test(question)) ??
      (OWN_DOCUMENT.test(question) ? verbs.find((verb) => stemPhrase(verb)?.test(question)) : editVerb);
    if (signal && ownPleading) {
      return {
        source: "SKILL",
        primary: redaction.skill,
        then: null,
        reason: `redakcja istniejącego pisma (${redaction.skill}, KROK 0 Test A: „${signal}”)`,
        modules: [redaction.module]
      };
    }
  }
  // A simple letter of the catalogue (pisma-proste-v2 SCHEMATY PISM: sprzeciw, zarzuty,
  // klauzula, egzekucja, wezwanie, uzasadnienie, zabezpieczenie, SPH...): that skill with
  // that one schema, unless the request is a full pleading ("napisz pozew / apelację").
  if (simpleLetters) {
    const schema = draftingSchema(simpleLetters.entries, question, { demand: materials.some((material) => material.kind === "WEZWANIE") });
    const fullPleading = matrix.some(
      (rule) => rule.primary === "pisma-procesowe-v3" && rule.phrases.some((phrase) => stemPhrase(phrase)?.test(question))
    );
    // "Napisz wypowiedzenie tej umowy" with the contract delivered: the kind of contract is in the
    // file, not the message; the catalogue's notice-of-termination row (pisma-proste-v2 SPN) drafts it.
    const termination =
      !schema && materials.some((material) => material.category === "UMOWA") && TERMINATION.test(question) && !asksAbout(question)
        ? simpleLetters.entries.find((entry) => /^wypowiedz/iu.test(entry.label))
        : undefined;
    if (termination) {
      return {
        source: "SKILL",
        primary: simpleLetters.skill,
        then: null,
        reason: `wypowiedzenie dostarczonej umowy (schemat ${termination.code}: rodzaj umowy z dokumentu)`,
        modules: termination.resources
      };
    }
    if (schema && !fullPleading) {
      const decisionDelivered = materials.some((material) => material.category === "ORZECZENIE");
      if (decisionDelivered && ANALYSIS_INTENT.test(question)) {
        return { source: "SKILL", primary: "analiza-sadowa-v6", then: simpleLetters.skill, reason: `analiza dostarczonego orzeczenia, potem pismo proste (${schema.why})` };
      }
      return {
        source: "SKILL",
        primary: simpleLetters.skill,
        then: null,
        reason: `pismo proste z katalogu ${simpleLetters.skill} (${schema.why})`,
        modules: schema.resources
      };
    }
  }
  const delivered = new Set(materials.flatMap(deliveryWords));
  const pleadingDelivered = materials.some((material) => material.category === "ORZECZENIE" || material.category === "PISMO_PROCESOWE");
  const routerPick = classifyTask(routes, rawQuestion);
  const pleadingTask = routerPick?.route.primary === "pisma-procesowe-v3";
  let best: { rule: MatrixRule; score: number; why: string[] } | null = null;
  for (const rule of matrix) {
    const phrases = taskWords(rule.phrases.filter((phrase) => stemPhrase(phrase)?.test(question)), question, materials.map((material) => material.label).join(" / "));
    const deliveredHits = rule.delivers.filter((word) => delivered.has(word));
    if (rule.withoutPleading && pleadingDelivered) continue;
    // "Oceń szanse skargi do WSA": an assessment, not drafting ("napisz", "przygotuj").
    if (/^pisma-/.test(rule.primary) && asksAbout(question)) continue;
    // ACTIVATION-MATRIX, nakładania: "pismo + dowody + »co zrobić dalej«" -> analiza-sadowa-v6, not the guide.
    if (pleadingDelivered && rule.primary === "przewodnik-prawny-v2" && NEXT_STEP.test(question)) continue;
    // "pismo procesowe + dostarczone akta": a pleading task with case files.
    // A question about the delivered pleading ("wyjaśnij mi ten pozew") is not drafting one.
    if (/pismo\s+procesowe\s*\+/iu.test(rule.signal) && (!(pleadingTask && deliveredHits.length) || asksAbout(question))) continue;
    if (!phrases.length && !deliveredHits.length) continue;
    // What the user asks for (a phrase of the question) outranks what was delivered;
    // a single generic word ("świadek") weighs less than a phrase, and a request to
    // analyse puts the delivered material first ("przeanalizuj protokół").
    const analysis = ANALYSIS_INTENT.test(question);
    const score =
      phrases.reduce((sum, phrase) => sum + (phrase.includes(" ") ? 100 : 40) + phrase.length, 0) +
      deliveredHits.length * (analysis ? 50 : 25) +
      (rule.then ? 30 : 0);
    if (!best || score > best.score) {
      best = { rule, score, why: [...phrases.map((phrase) => `fraza „${phrase}”`), ...deliveredHits.map((word) => `dostarczono: ${word}`)] };
    }
  }
  // Only out-of-court documents delivered (umowa, aneks, regulamin, porozumienie, statut, uchwała
  // spółki, pełnomocnictwo, polityka RODO, oferta, oświadczenie, wezwanie) and the question names
  // no other skill's phrase ("jakie mam szanse", "znajdź orzeczenie", "co mam zrobić"): the
  // document is assessed by analizator-umow-v1 (ACTIVATION-MATRIX "analiza umowy", "Dokument +
  // wezwanie"). A demand is evidence only when the question asks about evidence.
  const outOfCourt =
    materials.length > 0 &&
    known.has(DOCUMENT_ANALYSIS) &&
    materials.every((material) => material.category === "UMOWA" || material.kind === "WEZWANIE") &&
    !OWN_DOCUMENT.test(question);
  if (outOfCourt && (!best || !best.why.some((reason) => reason.startsWith("fraza")))) {
    // "Czy ta umowa może być dowodem?": the evidence row ("czy ten dowód jest mocny").
    const evidence = EVIDENCE_QUESTION.test(question) && known.has("analizator-dowodow-v3");
    return {
      source: "MATRIX",
      primary: evidence ? "analizator-dowodow-v3" : DOCUMENT_ANALYSIS,
      then: null,
      reason: evidence
        ? `macierz aktywacji: ocena dokumentu jako dowodu (${materials.map((material) => material.label).join(", ")})`
        : `macierz aktywacji: analiza dokumentu pozasądowego (${materials.map((material) => material.label).join(", ")})`
    };
  }
  if (best) {
    // Asked to draft from a delivered decision / opponent's pleading ("napisz apelację" + wyrok):
    // the delivery row comes first and hands over to the drafting skill.
    const first = matrix.find(
      (rule) => rule !== best!.rule && rule.then === best!.rule.primary && rule.delivers.some((word) => delivered.has(word))
    );
    if (first && !best.rule.delivers.some((word) => delivered.has(word))) {
      return {
        source: "MATRIX",
        primary: first.primary,
        then: best.rule.primary,
        reason: `macierz aktywacji: ${first.signal} → ${best.rule.signal} (${best.why.join(", ")})`
      };
    }
    // The material's row comes first, but the user asked for a pleading too ("przeanalizuj
    // pozew i przygotuj odpowiedź", "przygotuj pozew na podstawie faktur"): the letter is the
    // next stage, as in "pismo procesowe + dostarczone akta".
    const letter =
      !best.rule.then && ["analiza-sadowa-v6", "analizator-dowodow-v3"].includes(best.rule.primary) && PLEADING_NOUN.test(question) && !asksAbout(question) &&
      (asksToDraft(question) || DRAFT_NOUN.test(question) || REPLY_REQUEST.test(question) || USE_IN_PLEADING.test(question))
        ? simpleLetters && draftingSchema(simpleLetters.entries, question) && defenceCount(question) < 2
          ? simpleLetters.skill
          : "pisma-procesowe-v3"
        : null;
    return {
      source: "MATRIX",
      primary: best.rule.primary,
      then: best.rule.then ?? letter,
      reason: `macierz aktywacji: ${best.rule.signal} (${best.why.join(", ")})${letter ? `; pismo jako następny etap (${letter})` : ""}`
    };
  }
  // Matrix rows the question names in other words.
  const implied = IMPLIED_ROWS.find((row) => row.pattern.test(question) && known.has(row.primary));
  if (implied) return { source: "MATRIX", primary: implied.primary, then: null, reason: `macierz aktywacji: ${implied.row}` };
  // No matrix row: the router table on the question and the kinds of the documents.
  const byDocuments = routerPick ?? classifyTask(routes, `${rawQuestion}\n${materials.map((material) => material.label).join(" / ")}`, materials.map((material) => material.label).join(" / "));
  // The router row names a letter ("wezwanie do zapłaty"), but the user asks about one
  // ("dostałem wezwanie, czy muszę płacić?"): an explanation, not drafting.
  if (byDocuments && /^pisma-/.test(byDocuments.route.primary) && asksAbout(question) && known.has("przewodnik-prawny-v2")) {
    return {
      source: "ROUTER",
      primary: "przewodnik-prawny-v2",
      then: null,
      reason: `pytanie o pismo, nie prośba o jego napisanie (routing [${byDocuments.route.id}] wskazywał ${byDocuments.route.primary})`
    };
  }
  // A question that names a document only in passing ("Czy wykonawca, z którym gmina rozwiązała
  // umowę, może startować w przetargu?", "Skargę składa się do wojewody, prawda?"): the router row
  // matched one noun of the story; no request to draft, review or assess, so a plain answer.
  if (byDocuments && !materials.length && PASSING_DOCUMENT_ROWS.has(byDocuments.route.primary) && QUESTION_ONLY.test(question) && !asksToDraft(question) && !REVIEW_REQUEST.test(question)) return null;
  return byDocuments
    ? { source: "ROUTER", primary: byDocuments.route.primary, then: null, reason: `routing [${byDocuments.route.id}] ${byDocuments.route.title} (${byDocuments.matched.join(", ")})`, route: byDocuments.route }
    : null;
}

// ACTIVATION-MATRIX "KOMBINACJE SKILLI (entry point → pipeline)".
export type SkillCombination = { matter: string; entry: string; next: string[] };

export function parseCombinations(markdown: string): SkillCombination[] {
  const section = /## KOMBINACJE SKILLI[\s\S]*?(?=\n## |$)/u.exec(markdown)?.[0] ?? "";
  const rows: SkillCombination[] = [];
  for (const line of section.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (cells.length < 4 || !cells[2] || !/[a-z]-v\d|min90/.test(cells[2])) continue;
    const entry = /([a-z0-9-]+-v\d+(?:-min90)?)/u.exec(cells[2])?.[1];
    // "→ a → b": the following skills; "← x (źródło)" is a data source, not a next step.
    const next = cells[3]!.trim().startsWith("→")
      ? [...cells[3]!.matchAll(/([a-z0-9-]+-v\d+(?:-min90)?)/gu)].map((match) => match[1]!)
      : [];
    if (entry) rows.push({ matter: cells[1]!, entry, next });
  }
  return rows;
}

export const PIPELINE_HANDOFF = "Następny etap pipeline'u:";

// The parts of a combination ("Przepis + pismo") that name another skill's subject
// must be in the case; the others describe the entry skill's own material.
const COMBINATION_PARTS: Array<{ part: RegExp; present: (question: string, materials: DeliveredMaterial[]) => boolean }> = [
  {
    part: /^pism/iu,
    present: (question, materials) =>
      asksToDraft(question) || /(?<![\p{L}])pism\p{L}*/iu.test(question) || materials.some((material) => material.category === "PISMO_PROCESOWE")
  },
  { part: /^orzecznictw/iu, present: (question) => CASE_LAW.test(question) },
  { part: /^wezwani/iu, present: (question, materials) => /(?<![\p{L}])wezwani\p{L}*/iu.test(question) || materials.some((material) => material.kind === "WEZWANIE") },
  { part: /^ripost/iu, present: (question) => /(?<![\p{L}])(?:ripost\p{L}*|odpowied\p{L}*\s+na)(?![\p{L}])/iu.test(question) },
  // "Dowody + terminy + koszty": deadlines and costs are a subject of the case only when named.
  { part: /^termin/iu, present: (question) => /(?<![\p{L}])(?:termin\p{L}*|do\s+kiedy|przedawni\p{L}*)/iu.test(question) },
  { part: /^koszt/iu, present: (question) => /(?<![\p{L}])(?:koszt\p{L}*|opłat\p{L}*|ile\s+(?:to\s+)?kosztuj\p{L}*)/iu.test(question) }
];

export function combinationApplies(matter: string, question: string, materials: DeliveredMaterial[]): boolean {
  return matter
    .split("+")
    .map((part) => part.trim())
    .every((part) => COMBINATION_PARTS.find((item) => item.part.test(part))?.present(question, materials) ?? true);
}

/**
 * The next skill after this one: the matrix's own "→", else the first combination
 * it enters whose parts are in the case (no "Przepis + pismo" without a letter).
 */
export function pipelineNext(
  skill: string,
  then: string | null,
  combinations: SkillCombination[],
  context?: { question: string; materials: DeliveredMaterial[] }
): { skill: string; reason: string } | null {
  if (then && stageFitsMaterials(then, context?.materials)) return { skill: then, reason: "macierz aktywacji (wejście → następny etap)" };
  const combination = combinations.find(
    (row) =>
      row.entry === skill &&
      row.next.length &&
      stageFitsMaterials(row.next[0]!, context?.materials) &&
      (!context || combinationApplies(row.matter, provisionsForDetection(context.question), context.materials))
  );
  return combination ? { skill: combination.next[0]!, reason: `kombinacja skilli: ${combination.matter}` } : null;
}

// Stages that work on court proceedings (the case file, a judgment, the opponent's pleading,
// hearing records): offered only when such material is in the case, never after an out-of-court
// document alone (a contract, an agreement, a demand between the parties).
const COURT_STAGE = /^(?:analiza-sadowa|przesluchanie-swiadkow)/u;
const COURT_MATERIAL = new Set(["AKTA", "ORZECZENIE", "PISMO_PROCESOWE"]);
const COURT_RECORD = new Set(["PROTOKOL_PRZESLUCHANIA", "PROTOKOL", "OPINIA_BIEGLEGO"]);

export function stageFitsMaterials(skill: string, materials: DeliveredMaterial[] | undefined): boolean {
  if (!COURT_STAGE.test(skill) || !materials?.length) return true;
  return materials.some((material) => COURT_MATERIAL.has(material.category) || COURT_RECORD.has(material.kind ?? ""));
}

/**
 * How demanding the letter is, out of court: pisma-procesowe-v3 also writes complex letters
 * that go to no court (a reasoned reply with several provisions, case law, many documents),
 * pisma-proste-v2 the short ones. Court material keeps the skill the matrix names.
 */
export function letterComplexity(context: { question: string; materials: DeliveredMaterial[]; answer?: string }): "SIMPLE" | "COMPLEX" {
  const answer = (context.answer ?? "").split(/⚖️|\bWażna informacja:/u)[0] ?? "";
  const provisions = new Set(
    [...answer.matchAll(/\bart\.\s*\d+[a-z]?(?:\s*§\s*\d+)?(?:\s*(?:ust\.|pkt)\s*\d+)?\s+(?:[A-ZŁŚŻ]{1,5}\b|\p{L}+(?:\s+\p{L}+){0,3})/gu)].map((match) =>
      match[0].toLocaleLowerCase("pl").replace(/\s+/gu, " ")
    )
  ).size;
  const asked = /\b(?:szczegółow|kompleksow|rozbudowan|wyczerpując|z\s+uzasadnieniem\s+prawnym|z\s+orzecznictwem|z\s+powołaniem\s+(?:przepisów|orzeczeń))/iu.test(context.question);
  return asked || provisions >= 4 || answer.replace(/\s+/gu, " ").length > 7000 || context.materials.length >= 3 ? "COMPLEX" : "SIMPLE";
}

function letterSkillFor(candidate: string, context?: { question: string; materials: DeliveredMaterial[]; answer?: string }): string {
  if (!context || !/^pisma-(?:proste|procesowe)-/u.test(candidate)) return candidate;
  if (context.materials.some((material) => COURT_MATERIAL.has(material.category))) return candidate;
  return letterComplexity(context) === "COMPLEX" ? "pisma-procesowe-v3" : "pisma-proste-v2";
}

/** One option offered after a result: draft the document, or one more stage of analysis. */
export type NextChoice = {
  skill: string;
  // CONTINUE: the answer announced a step (a verification) it did not do; the user goes on.
  kind: "DOCUMENT" | "ANALYSIS" | "CONTINUE";
  reason: string;
  // The file of this very result (a pleading of pisma-procesowe-v3, a contract redacted or
  // drafted by analizator-umow-v1), made by that skill's own pipeline and its HYBRID-VAL.
  own?: true;
  // The pipeline's step register at this point (pleading checkpoints): done, skipped with
  // the reason, still open. A file with an open or unexplained step is a draft.
  steps?: StepSummary;
  // DOCUMENT of a long letter written in parts: the file renders these joined parts.
  longDocumentId?: string;
  // ...of the parts written so far: a working file, next to "Kontynuuj" (the next part).
  partial?: true;
};

export type StepSummary = {
  done: number;
  total: number;
  skipped: Array<{ checkpoint: string; reason?: string }>;
  open: string[];
};

/** The register of a pipeline's checkpoints, summed up for the user before a file. */
export function stepSummary(register: ReadonlyArray<{ checkpoint: string; status: string; reason?: string }>): StepSummary {
  return {
    done: register.filter((entry) => entry.status === "CLOSED").length,
    total: register.length,
    skipped: register
      .filter((entry) => entry.status === "NA")
      .map((entry) => ({ checkpoint: entry.checkpoint, ...(entry.reason?.trim() ? { reason: entry.reason.trim().slice(0, 300) } : {}) })),
    open: register.filter((entry) => entry.status === "OPEN" || entry.status === "PENDING_CONFIRMATION").map((entry) => entry.checkpoint)
  };
}

const DRAFTING_SKILL = /^pisma-/u;

/**
 * What the user may do after this skill's result, never started on its own: generate the
 * document when the result is satisfactory (one drafting skill), or go on with a further stage
 * of analysis. The matrix's "→" first, then the combinations this skill enters whose parts are
 * in the case. Out of court the letter skill follows the letter's complexity (letterComplexity).
 */
export function nextChoices(
  skill: string,
  then: string | null,
  combinations: SkillCombination[],
  context?: { question: string; materials: DeliveredMaterial[]; answer?: string },
  options: { ownDocument?: boolean; steps?: StepSummary } = {}
): NextChoice[] {
  const own: NextChoice[] = options.ownDocument
    ? [{ skill, kind: "DOCUMENT", reason: "plik z tego wyniku", own: true, ...(options.steps ? { steps: options.steps } : {}) }]
    : [];
  const found: NextChoice[] = [];
  const add = (candidate: string, reason: string) => {
    // Out of court the letter skill follows the letter's complexity (a demand between the parties
    // is usually a simple reply; a reasoned, many-sided one goes to pisma-procesowe-v3).
    const next = letterSkillFor(candidate, context);
    if (next === skill || found.some((choice) => choice.skill === next)) return;
    if (!stageFitsMaterials(next, context?.materials)) return;
    found.push({ skill: next, kind: DRAFTING_SKILL.test(next) ? "DOCUMENT" : "ANALYSIS", reason });
  };
  if (then) add(then, "macierz aktywacji (wejście → następny etap)");
  for (const row of combinations) {
    if (row.entry !== skill || !row.next.length) continue;
    if (context && !combinationApplies(row.matter, provisionsForDetection(context.question), context.materials)) continue;
    for (const next of row.next) add(next, `kombinacja skilli: ${row.matter}`);
  }
  // One document to generate (the first drafting skill), and the analyses after it.
  const document = own[0] ?? found.find((choice) => choice.kind === "DOCUMENT");
  return [...(document ? [document] : []), ...found.filter((choice) => choice.kind === "ANALYSIS").slice(0, 2)];
}

/** "Następny etap pipeline'u: <skill>" sent by the app's own continue button. */
export function explicitHandoff(question: string, known: (skill: string) => boolean): string | null {
  const skill = new RegExp(`${PIPELINE_HANDOFF.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*([a-z0-9-]+)`, "u").exec(question)?.[1];
  return skill && known(skill) ? skill : null;
}

/**
 * A reply to a delivered document (a demand, a letter, a pleading): who writes to whom. A
 * model left without it addressed the reply to its own sender ("Szanowna Osobo <the user>").
 */
export function replyRolesPrompt(query: string, materials: DeliveredMaterial[]): string | null {
  if (!(REPLY_REQUEST.test(query) || DEMAND_REPLY.test(query))) return null;
  if (!materials.some((material) => ["KORESPONDENCJA", "UMOWA", "PISMO_PROCESOWE", "ORZECZENIE"].includes(material.category))) return null;
  return [
    "# ODPOWIEDŹ NA DOSTARCZONE PISMO — ROLE",
    "- Nadawcą odpowiedzi jest ADRESAT dostarczonego pisma (użytkownik albo osoba, w której imieniu działa); adresatem odpowiedzi jest NADAWCA tego pisma, a gdy pismo wysłał pełnomocnik — ten pełnomocnik (kancelaria) z oznaczeniem mocodawcy.",
    "- Ustal obie strony z treści pisma (kto wzywa, w czyim imieniu, do kogo) i wpisz je w nagłówku: nadawca, adresat, „Dotyczy:”.",
    "- Zwrot grzecznościowy kieruj do adresata odpowiedzi („Szanowni Państwo,” wobec kancelarii lub spółki); nigdy do osoby, w której imieniu piszesz.",
    "- Pisz w pierwszej osobie nadawcy odpowiedzi („kwestionuję”, „wzywam”), a o nadawcy dostarczonego pisma w trzeciej osobie lub przez „Państwa”."
  ].join("\n");
}
