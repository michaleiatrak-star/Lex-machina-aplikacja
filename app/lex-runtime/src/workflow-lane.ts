import { SKILL_SELECTION_ENVELOPE_PREFIX } from "./skill-selection.js";
import { continuesPipeline } from "./pleading-standard.js";
import { asksToDraft } from "./skill-schema-catalog.js";

// A case workflow's order no longer stops a chat message (user 2026-12-16: "blokada ma być
// eliminowana, wszędzie, gdzie to jest możliwe"): the server starts what the message asks for,
// or answers it the general way without moving the workflow, and says so in the answer.
// What stays refused: privacy, access, a broken or conflicting state.

export type WorkflowLaneId =
  | "PROCESS_PLEADING_V1"
  | "COURT_ANALYSIS_V1"
  | "CHRONOLOGY_V1"
  | "CONTRACT_ANALYSIS_V1"
  | "EVIDENCE_ANALYSIS_V1"
  | "WITNESS_QUESTIONING_V1";

export type WorkflowResetOffer =
  | { kind: "process-pleading" }
  | { kind: "court-analysis" }
  | { kind: "chronology" }
  | { kind: "contract-analysis" }
  | { kind: "ordered"; workflowId: string };

export type WorkflowLane = {
  workflow: WorkflowLaneId;
  // GENERAL: answered without the workflow (its state unchanged); STARTED: the server started it.
  action: "GENERAL" | "STARTED";
  // The order the message did not meet (the former 409 code).
  reason: string;
  reset?: WorkflowResetOffer;
  processMode?: "CHECKPOINT" | "AUTO";
  contractMode?: "ANALYSIS" | "REDACTION" | "DRAFT" | "SUPPLEMENT";
};

// Skills whose workflow runs only with its case state: the general way of a turn reads none of
// them as its executive skill (the engine would bind no state and refuse, G39H/G39I binding).
export const STATEFUL_WORKFLOW_SKILLS: ReadonlySet<string> = new Set([
  "pisma-procesowe-v3",
  "analiza-sadowa-v6",
  "chronologia-sprawy-v1",
  "analizator-umow-v1",
  "analizator-dowodow-v3",
  "przesluchanie-swiadkow-v2-min90",
  "przewodnik-prawny-v2"
]);

/**
 * The message for the general way: the skill envelope keeps the user's other choices, but no
 * stateful workflow skill is pinned, chosen as the workflow or allowed as an executive skill.
 * With the model choosing the skills this is the model-selected path (LEGAL_QUERY_V1), else
 * the legal query under the turn's domain.
 */
export function generalLaneQuery(query: string, executionSkills: readonly string[]): string {
  const prefix = `${SKILL_SELECTION_ENVELOPE_PREFIX} `;
  let envelope: Record<string, unknown> = { auto: true, manual: [] };
  let body = query;
  if (query.startsWith(prefix)) {
    const end = query.indexOf("\n");
    try {
      const parsed = JSON.parse(query.slice(prefix.length, end < 0 ? undefined : end)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        envelope = parsed as Record<string, unknown>;
        body = end < 0 ? "" : query.slice(end + 1);
      }
    } catch {
      // An unreadable envelope stays in the text, as the engine reads it.
    }
  }
  const general = (value: unknown): value is string => typeof value === "string" && !STATEFUL_WORKFLOW_SKILLS.has(value);
  const manual = Array.isArray(envelope.manual) ? envelope.manual.filter(general) : [];
  const execution = (Array.isArray(envelope.execution) ? envelope.execution : executionSkills).filter(general);
  const next: Record<string, unknown> = { ...envelope, manual, execution, workflow: null };
  if (Array.isArray(envelope.caseType)) next.caseType = envelope.caseType.filter(general);
  return `${prefix}${JSON.stringify(next)}\n${body}`;
}

// A request for the pleading that asks for its steps to run without a question each.
const AUTO_REQUEST =
  /(?<![\p{L}])(?:automatyczn\p{L}*|w\s+trybie\s+auto|bez\s+(?:zatrzymywania|zatrzymań|przystanków|potwierdz\p{L}*|pytania|pytań))(?![\p{L}])/iu;

export function asksForAutomaticSteps(message: string): boolean {
  return AUTO_REQUEST.test(message);
}

// "b) Nie — zakończ lub wyjaśnij wątpliwości" (or "nie") to INFORMACJA PRZED STARTEM: the start
// is refused (the web's declinesProcessStart reads the same).
export function declinesPleadingStart(message: string): boolean {
  return /^(?:b(?:\)|[.:,—–-]|\s|$)|nie(?![\p{L}]))/iu.test(message.trim());
}

// A reply within the running pleading: a step named ("Odpowiedzi do CP-1a", "etap"), "przejdź
// dalej", answers to the step's lettered questions ("A. … B. …"), or a change asked for.
const STEP_REFERENCE =
  /(?<![\p{L}])(?:CP-[A-Z0-9]|etap\p{L}*|krok\p{L}*|odpowied\p{L}*\s+(?:do|na)\s+(?:CP-|etap|pyta)|przejdź\s+dalej|idź\s+dalej|kontynuuj\p{L}*|pytani\p{L}*\s+[A-F](?![\p{L}]))/iu;
// "Wykonaj rundę 2 recenzji wersji 5", "Przeprowadź recenzję projektu": the pleading's own step, not a task
// of its own (live replica 2026-12-22: it was answered the general way with "wklej tekst wersji 5").
const PLEADING_STEP =
  /(?<![\p{L}])(?:rund\p{L}*\s+(?:\p{L}+\s+)?(?:\d|recenzj\p{L}*)|(?:\p{L}+\s+)?recenzj\p{L}*\s+(?:\p{L}+\s+)?(?:pism\p{L}*|projektu|wersji)|recenzj\p{L}*\s+(?:niezależn|końcow)\p{L}*|niezależn\p{L}*\s+recenzj\p{L}*|audyt\p{L}*\s+(?:końcow\p{L}*\s+)?(?:pisma|projektu)|atak\p{L}*\s+na\s+(?:projekt|pismo|draft))(?![\p{L}])(?!\s+(?:\d+\s+)?(?:umow|kontrakt|regulamin))/iu;
const LETTERED_ANSWER = /(?:^|[\n.;:]\s*|\s)(?:ad\s*)?[A-F][.):](?=\s)/gu;
const CHANGE_ASKED = /(?<![\p{L}])(?:dodaj|usuń|popraw\p{L}*|zmie[nń]\p{L}*|uzupełni\p{L}*|skróć|rozszerz\p{L}*|wpisz|uwzględnij|pomiń|porzu\p{L}*|modyfik\p{L}*)/iu;

const NOT_THE_LETTER =
  /(?<![\p{L}])(?:nie\s+(?:pisz|przygotowuj|twórz|redaguj|sporządzaj)\s+(?:\p{L}+\s+)?pism\p{L}*|bez\s+(?:pisania\s+)?pism\p{L}*|tylko\s+(?:analiz\p{L}*|ocen\p{L}*|porównani\p{L}*|wyjaśnieni\p{L}*))(?![\p{L}])/iu;

const OWN_TASK =
  /^(?:proszę\s+)?(?:znajdź|wyszukaj|poszukaj|zbuduj|ułóż|oceń|przeanalizuj|porównaj|wyjaśnij|objaśnij|sprawdź|oblicz|policz|wypisz|streść|podsumuj|zestaw|przygotuj|napisz|sporządź|stwórz|zredaguj|opracuj|przeprowadź|zrób|wykonaj)(?![\p{L}])/iu;
const DRAFT_VERB = /^(?:proszę\s+)?(?:przygotuj|napisz|sporządź|stwórz|zredaguj|opracuj)(?![\p{L}])/iu;
// The pleading itself (a reply, a statement of claim, an appeal…), or its text.
const PLEADING_OBJECT =
  /(?<![\p{L}])(?:replik\p{L}*|odpowied\p{L}*\s+na\s+(?:pozew|apelacj\p{L}*|zażaleni\p{L}*|sprzeciw\p{L}*)|pozew|pozwu|apelacj\p{L}*|zażaleni\p{L}*|sprzeciw\p{L}*|skarg\p{L}*|pism\p{L}*\s+procesow\p{L}*|(?:to|tego|ten)\s+pism\p{L}*|projekt\p{L}*\s+pism\p{L}*)(?![\p{L}])/iu;

// "Sprawdź orzecznictwo SN i dodaj do pisma", "znajdź wyroki i uwzględnij je w uzasadnieniu": the result
// goes into the running pleading, not a task of its own (comparison with the chat 2026-12-21: such a
// command ran as separate research and never reached the letter).
const INTO_THE_LETTER =
  /(?<![\p{L}])(?:dodaj\p{L}*|dopisz|wstaw\p{L}*|umieść|umieszcz\p{L}*|uwzględnij\p{L}*|dołącz\p{L}*|wpisz|włącz|powołaj|wprowadź|przenieś)\s+(?:[\p{L}\d.,]+\s+){0,5}?(?:do|w)\s+(?:(?:tym|tego|naszym|naszego|treści|tekście|tekstu)\s+){0,2}(?:pism\p{L}*|piśmie|projekt\p{L}*\s+pism\p{L}*|projekcie|uzasadnieni\p{L}*|pozw\p{L}*|apelacj\p{L}*|odpowiedzi\s+na\s+pozew|replik\p{L}*|zażaleni\p{L}*|sprzeciw\p{L}*|skardze|skarg\p{L}*)(?![\p{L}])/iu;

/** The message asks for its result to go into the pleading ("…i dodaj do pisma"). */
export function intoTheLetter(message: string): boolean {
  const text = message.trim();
  return !NOT_THE_LETTER.test(text) && INTO_THE_LETTER.test(text);
}

/** The message speaks of the case's letter ("Czy w wersji 5 jest wniosek o…?"): the stored draft goes with it. */
export function mentionsTheLetter(message: string): boolean {
  return /(?<![\p{L}])(?:pism\p{L}*|piśmie|projek(?:t|tu|cie|tem|towi)|wersj\p{L}*|draft\p{L}*|replik\p{L}*|petitum|uzasadnieni\p{L}*)(?![\p{L}])/iu.test(message);
}

/**
 * A task of its own opening the message (research, an assessment, a chronology, a report, another
 * letter), not the pleading itself: "Przygotuj raport sytuacyjny" is not a request for the pleading
 * although it asks to prepare something (live CLI test 2026-12-17).
 */
export function asksForOtherTask(message: string): boolean {
  const text = message.trim();
  if (continuesPipeline(text) || STEP_REFERENCE.test(text) || PLEADING_STEP.test(text)) return false;
  return OWN_TASK.test(text) && !(DRAFT_VERB.test(text) && PLEADING_OBJECT.test(text));
}

const STAGED_WORK: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!\p{L})(?:analiz\p{L}*\s+sądow|sądow\p{L}*\s+analiz)/iu, "analiza-sadowa-v6"],
  [/(?<!\p{L})(?:chronologi\p{L}*|o[śs]\p{L}*\s+czasu)(?!\p{L})/iu, "chronologia-sprawy-v1"],
  [/(?<!\p{L})(?:analiz|oce[nń])\p{L}*\s+(?:\p{L}+\s+)?dow[oó]d/iu, "analizator-dowodow-v3"],
  [/(?<!\p{L})(?:przesłuchani\p{L}*\s+świadk|(?:pyta(?:nia|ń)|zestaw\p{L}*\s+pytań)\s+(?:do|dla)\s+świadk)/iu, "przesluchanie-swiadkow-v2-min90"]
];

/**
 * The staged work the message orders by its name ("Przeprowadź analizę sądową tej sprawy: … kara
 * umowna"): the name decides, not the subject's words, which alone chose the contract analyser (live
 * test 2026-12-22). Two names in one message decide nothing.
 */
export function namedStagedSkill(message: string): string | null {
  const named = STAGED_WORK.filter(([pattern]) => pattern.test(message)).map(([, skill]) => skill);
  return named.length === 1 ? named[0]! : null;
}

/** The message orders the staged work: by its name or as a task to carry out ("Oceń akta…"), not only by a keyword. */
export function ordersStagedSkill(message: string, skill: string): boolean {
  return namedStagedSkill(message) === skill || asksForOtherTask(message);
}

/**
 * The message answers the step's own questions: "Odpowiedzi do CP-1a: A. … B. …", "Ad pytanie C: …",
 * or two lettered answers (workflow-interjection.ts: such a reply is the step's, not an interjection).
 */
export function answersStepQuestions(message: string): boolean {
  const text = message.trim();
  return (
    /^(?:odpowied\p{L}*\s+(?:do|na)\s+(?:CP-|etap|krok|pyta)|ad\s+(?:CP-|pytani)|CP-[A-Z0-9])/iu.test(text) ||
    (text.match(LETTERED_ANSWER)?.length ?? 0) >= 2
  );
}

/**
 * The message answers or moves the running pleading's step (any length: a long answer to the
 * step's questions is still the step's answer, live CLI test 2026-12-16), not a question of its own
 * ("Jaki jest termin na zażalenie?"), which is answered the general way with the pipeline as it was.
 */
/**
 * A bare acknowledgment ("tak", "ok", "dziękuję"): once a workflow has nothing left to run, the
 * application answers it itself (X P 19/26: "tak" after the closed stages ran a full model turn).
 */
export function bareAcknowledgment(message: string): boolean {
  return /^(?:tak|ok|okej|okay|dobrze|jasne|super|świetnie|rozumiem|zgoda|w porządku|dzięki|dziękuję(?: bardzo)?)[\s.!,]*(?:dzięki|dziękuję(?: bardzo)?)?[\s.!]*$/iu.test(message.trim());
}

export function answersPleadingStep(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  if (continuesPipeline(text) || STEP_REFERENCE.test(text) || (text.match(LETTERED_ANSWER)?.length ?? 0) >= 2) return true;
  // "Nie pisz pisma, tylko analiza": a request of its own outside the letter (live CLI test 2026-12-16).
  if (NOT_THE_LETTER.test(text)) return false;
  // "Sprawdź … i dodaj do pisma": research whose result goes into the letter is the pleading's.
  if (intoTheLetter(text)) return true;
  // A task of its own, opening the message: research, an assessment, a chronology, a report,
  // questions for witnesses, another letter (live CLI test 2026-12-17: "Znajdź orzecznictwo SN…"
  // went into the pleading as its step's answer and was refused).
  if (asksForOtherTask(text)) return false;
  const ownQuestion = /\?\s*$/u.test(text) && text.length <= 300 && !asksToDraft(text) && !CHANGE_ASKED.test(text);
  return !ownQuestion;
}

export const LANE_NOTICES = {
  pleadingStarted: (mode: "CHECKPOINT" | "AUTO"): string =>
    mode === "AUTO"
      ? "Rozpoczęto przygotowanie pisma procesowego etapami w trybie automatycznym, o który prosisz: etapy przechodzą bez pytania, kontrola końcowa przed plikiem zostaje."
      : "Rozpoczęto przygotowanie pisma procesowego etapami, z potwierdzaniem wyniku: po każdym etapie napisz „tak”, aby przejść dalej, albo co poprawić. Jeśli wolisz tryb automatyczny (etapy bez pytania, kontrola końcowa przed plikiem zostaje), dopisz „automatycznie” do prośby o kolejne pismo.",
  pleadingStartAccepted:
    "Twoja prośba o pismo rozpoczyna jego przygotowanie (start zaakceptowany).",
  pleadingNotRequested:
    "Odpowiadam bez rozpoczynania pisma procesowego. Jeśli chcesz, żebym przygotował je etapami, napisz o to wprost (np. „Przygotuj odpowiedź na pozew”).",
  pleadingStartPending:
    "Przygotowanie pisma procesowego w tej sprawie czeka na akceptację startu: napisz „tak”, aby je rozpocząć, albo „nie”. Na tę wiadomość odpowiadam bez przechodzenia etapów pisma.",
  pleadingConfirmationPending: (checkpoint: string): string =>
    `Etap ${checkpoint} pisma procesowego czeka na potwierdzenie: napisz „tak”, aby przejść dalej, albo co poprawić. Ta odpowiedź nie zmienia etapów pisma.`,
  pleadingInProgress: (checkpoint: string): string =>
    `Pismo procesowe w tej sprawie jest w toku (następny etap: ${checkpoint}). Na to pytanie odpowiadam bez przechodzenia etapów pisma; aby przejść dalej, napisz „kontynuuj” albo odpowiedz na pytania etapu.`,
  // Every stage closed: a FINAL pleading, or a DRAFT the user chose to take as it is (CP-PEER "a",
  // X P 19/26: "ma już wersję końcową" over a DRAFT said the opposite of the panel).
  courtesyReply: "Nie uruchamiam nowej analizy ani zmiany pisma. Napisz, co mam zrobić dalej w tej sprawie.",
  pleadingFinal: (documentStatus: "DRAFT" | "FINAL" = "FINAL"): string =>
    documentStatus === "DRAFT"
      ? "Etapy pisma procesowego w tej sprawie są zamknięte, pismo ma status projektu (DRAFT) z polami do uzupełnienia. Plik pobierzesz w panelu pisma („Generuj projekt” albo „Pobierz szkic (.docx)”). Odpowiadam bez zmiany pisma; nowe pismo rozpoczniesz przyciskiem „Rozpocznij nowy etap” pod odpowiedzią albo w panelu pisma („Nowe pismo w tej sprawie”)."
      : "Pismo procesowe w tej sprawie ma już wersję końcową. Odpowiadam bez zmiany pisma; nowe pismo rozpoczniesz przyciskiem „Rozpocznij nowy etap” pod odpowiedzią albo w panelu pisma („Nowe pismo w tej sprawie”).",
  workflowComplete: (name: string): string =>
    `Etap „${name}” w tej sprawie jest zakończony. Odpowiadam bez kolejnych kroków tego etapu; nowy rozpoczniesz przyciskiem „Rozpocznij nowy etap” pod odpowiedzią.`,
  witnessQuestionsReady:
    "Pytania do świadka są gotowe, więc odpowiadam bez kolejnych kroków. Próbę przesłuchania, segregator na rozprawę albo wsparcie na sali przygotuję na Twoją prośbę; przygotowanie dla kolejnego świadka rozpoczniesz przyciskiem „Rozpocznij nowy etap” pod odpowiedzią.",
  caseRequired: (name: string): string =>
    `Etap „${name}” prowadzę tylko w jednej sprawie, a tej wiadomości nie powiązano z żadną (albo z kilkoma). Odpowiadam bez zapisywania postępu; aby pracować etapami, otwórz sprawę albo dołącz pliki z jednej sprawy.`,
  serviceUnavailable: (name: string): string =>
    `Uwaga: zapis postępu etapu „${name}” jest teraz niedostępny. Odpowiadam bez zapisywania postępu; spróbuj ponownie później albo uruchom aplikację ponownie.`,
  withoutWorkflowState:
    "Uwaga: wybrana ścieżka pracy wymaga zapisanego stanu sprawy, którego w tej rozmowie nie ma (np. wiadomość bez otwartej sprawy). Odpowiadam w zwykłym trybie, bez zapisywania postępu; aby pracować etapami, otwórz sprawę i wyślij wiadomość ponownie.",
  contractModeSet: (label: string): string =>
    `Ustawiono tryb pracy z umową dla tej sprawy: „${label}” (rozpoznany z Twojej prośby). Inny tryb wybierzesz pod odpowiedzią — wiadomość zostanie wtedy wysłana ponownie.`
} as const;

export const WORKFLOW_NAMES: Record<WorkflowLaneId, string> = {
  PROCESS_PLEADING_V1: "Pismo procesowe",
  COURT_ANALYSIS_V1: "Analiza sądowa",
  CHRONOLOGY_V1: "Chronologia sprawy",
  CONTRACT_ANALYSIS_V1: "Analiza umowy",
  EVIDENCE_ANALYSIS_V1: "Analiza dowodów",
  WITNESS_QUESTIONING_V1: "Przygotowanie przesłuchania"
};

/** The answer with the notices at its head (each its own paragraph). */
export function withNotices(answer: string | undefined, notices: readonly string[]): string {
  const head = notices.filter(Boolean).join("\n\n");
  if (!head) return answer ?? "";
  return `${head}\n\n${answer ?? ""}`.trimEnd();
}
