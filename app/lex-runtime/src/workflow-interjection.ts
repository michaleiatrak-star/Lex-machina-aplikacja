// A message the user puts between the steps of a running case workflow (user 2026-12-21): supplementary
// information ("Uzupełniam: pozwany zapłacił 5 000 zł 3 marca") or an additional instruction ("uwzględnij
// też art. 361 k.c."). Before, it only moved the workflow to its next step like "Kontynuuj": the model was
// not told it is an interjection, and after the conversation was trimmed the later steps had no trace of it.
// Now the step gets it as its own element (to take into this and every later step, saying which closed
// steps it changes), and the case's work register keeps it for the later turns.
import { continuesPipeline, startsNewMatter } from "./pleading-standard.js";
import { MAX_WORK_LABEL } from "./case-work.js";
import { answersStepQuestions } from "./workflow-lane.js";

// PYTANIE: a question between the steps ("Czy pozwany może podnieść zarzut przedawnienia?") is answered,
// not taken as the user's claim; KOREKTA: a change of facts given before ("jednak umowę zawarto 5 maja,
// nie 12 marca") replaces the earlier fact. Asking to deepen the analysis ("pogłęb", "rozwiń") is an
// instruction (user 2026-12-21: additional questions and deepening go the interjection's way too).
export type InterjectionKind = "INFORMACJA" | "POLECENIE" | "PYTANIE" | "KOREKTA";
export type WorkflowInterjection = { kind: InterjectionKind; text: string; checkpoint: string | null };

export const MAX_INTERJECTION_CHARS = 1_500;
// The chat's own messages that move a workflow (auto-advance, the pleading panel, data sent in stages).
const APP_MESSAGE = /^\s*(?:kontynuuj|dokończ\s+analiz\p{L}*|dosyłam|przejdź\s+do\s+(?:etapu|kroku))(?![\p{L}])/iu;
const INSTRUCTION =
  /(?<![\p{L}])(?:uwzględni\p{L}*|weź\s+pod\s+uwagę|zwróć\s+uwagę|pamiętaj|dodaj|dołącz|pomiń|nie\s+uwzględniaj|sprawdź|zbadaj|przeanalizuj|dopisz|wykonaj|powtórz|omów\p{L}*|uściślij|skróć|uprość|streść|znajdź|wyszukaj|poszukaj|przytocz|zacytuj|powołaj|pisz|napisz|używaj|stosuj|więcej\s+(?:szczegół|orzeczn|informacj|przykład|argument)\p{L}*|(?:dokładniej|szerzej|szczegółowiej|krócej|prościej)|oprzyj|skup\s+się|rozszerz|ogranicz|zmień|popraw|usuń|zastosuj|przyjmij|traktuj|pogłęb\p{L}*|rozwiń|rozwi[nń]\p{L}*|doprecyzuj|uszczegółów\p{L}*|wyjaśnij|opisz|oceń|porównaj|wskaż|rozważ|przygotuj|podaj|policz|oblicz|w\s+(?:dalszych|kolejnych|następnych)\s+(?:krokach|etapach))(?![\p{L}])/iu;
// A request in the first person or put politely ("chciałbym więcej o karze umownej", "czy możesz sprawdzić …?"):
// a command, not a claim about the facts (probe 2026-12-22: the step was told to treat it as the user's
// statement). "Chciałbym dodać, że pozwany zapłacił" still gives information.
const REQUEST =
  /(?:^|[.!;,]\s*)(?:proszę|prosił\p{L}*bym|chcę|chcemy|chciał\p{L}*bym|potrzebuj\p{L}*|(?:czy\s+)?(?:możesz|może\s+pan\p{L}*|mógłbyś|mogłabyś))(?![\p{L}])(?!\s+(?:dodać|zaznaczyć|wskazać|poinformować|wyjaśnić|sprostować|zauważyć|podkreślić),?\s+(?:że|iż))/iu;
const QUESTION = /\?\s*$|^\s*(?:czy|jak\p{L}*|kiedy|ile|dlaczego|czemu|kto|komu|gdzie|któr\p{L}+|co)(?![\p{L}])[^.!]*\?/imu;
const CORRECTION =
  /(?<![\p{L}])(?:korekta|chodziło\s+o|powinno\s+być|korygując\p{L}*|poprawka|sprostowanie|prostuję|pomyłk\p{L}*|pomyliłe\p{L}*|błędnie|zmiana\s+fakt\p{L}*|nie\s+\S+(?:\s+\S+)?,\s+(?:lecz|tylko|a)\s|zamiast\s+\S+.*\s+(?:było|jest)|w\s+rzeczywistości|faktycznie\s+(?:było|jest))(?![\p{L}])/iu;

// "Jednak umowę zawarto 5 maja, nie 12 marca", "15 000 zł, a nie 1 500 zł": one value in place of another.
const REPLACED_VALUE = /\d[^.!?\n]*[,–—-]\s*(?:a\s+)?nie\s+(?:\p{L}+\s+){0,3}\d/iu;

const CONTINUE_WITH =
  /^\s*(?:kontynuuj|dalej|ok(?:ej)?|tak|dobrze|zgoda)[\s,.;—–-]+(?:ale|i|oraz|a|przy\s+tym|tylko|z\s+tym,?\s+że)\s+([^]+)$/iu;
const ACKNOWLEDGEMENT =
  /^(?:ok(?:ej|ay)?|dobrze|super|świetnie|jasne|zgoda|w\s+porządku|dzięki|dziękuję|rozumiem|przyjmuję|akceptuj\p{L}*|zatwierdzam|potwierdzam|dalej|jedziemy|lecimy|idziemy|możemy\s+(?:iść|przejść))(?:[\s,.!]+(?:dalej|kontynuuj|tak|ok|dzięki|proszę))*[\s.!]*$/iu;

function kindOf(text: string): InterjectionKind {
  if (CORRECTION.test(text) || (REPLACED_VALUE.test(text) && !/\?\s*$/u.test(text))) return "KOREKTA";
  if (INSTRUCTION.test(text) || REQUEST.test(text)) return "POLECENIE";
  if (QUESTION.test(text)) return "PYTANIE";
  return "INFORMACJA";
}

/** The assistant's last turn asked the user something: the message answers it, it is the step's reply. */
function lastTurnAsked(query: string): boolean {
  const parts = query.split(/\n\n(?=Użytkownik: |Asystent: )/u);
  const last = [...parts].reverse().find((part) => part.startsWith("Asystent: "));
  if (!last) return false;
  const tail = last.trim().slice(-600);
  return tail.includes("[CZEKAM NA ODPOWIEDŹ]") || /\?\s*(?:\*\*)?\s*$/u.test(tail) || /\bnapisz\s+„tak”/u.test(tail);
}

// The last answer only asked whether to go on ("Czy przejść do Przejścia II?"): a message other than a
// go-ahead is no answer to it (probe 2026-12-22: "Pogłęb wątek kary umownej" after such a question was
// dropped as the step's reply and the next step ran without it).
const GO_ON_ASKED = /(?:kontynuowa\p{L}*|kontynuuj\p{L}*|przej(?:ść|dziemy|dźmy|dę)|(?:iść|idziemy)\s+dalej|rozpocząć|zaczyna\p{L}*|wykonać\s+(?:kolejn|następn)\p{L}*)[^?\n]*\?\s*(?:\*\*)?\s*$|napisz\s+„tak”[^?]*$/iu;
function onlyGoOnAsked(query: string): boolean {
  const last = [...query.split(/\n\n(?=Użytkownik: |Asystent: )/u)].reverse().find((part) => part.startsWith("Asystent: "));
  const tail = last?.trim().slice(-600) ?? "";
  return !tail.includes("[CZEKAM NA ODPOWIEDŹ]") && GO_ON_ASKED.test(tail) && (tail.match(/\?/gu)?.length ?? 0) <= 1;
}
const DEEPEN = /(?<![\p{L}])(?:pogłęb\p{L}*|rozwi[nń]\p{L}*|uszczegółów\p{L}*|doprecyzuj)(?![\p{L}])/iu;

// The chat's step message with the interjection queued during the running step ("Kontynuuj.\n\nWtrącenie: …"):
// the step's own words stay first, so the workflow and a long letter's part are found as before.
const MARKER = "\n\nWtrącenie:";
const STEP_MESSAGE = /^\s*(?:popraw\s+cz[eę][śs][ćc]|napisz\s+cz[eę][śs][ćc])(?![\p{L}])/iu;

function capped(text: string): string {
  return text.length > MAX_INTERJECTION_CHARS ? `${text.slice(0, MAX_INTERJECTION_CHARS - 1)}…` : text;
}

/**
 * The query without the interjection the chat added to its step message, and the interjection, or null.
 * Only after the chat's own step message in the latest turn: a user's own "Wtrącenie:" stays as written.
 */
export function splitMarkedInterjection(query: string): { query: string; text: string } | null {
  const at = query.lastIndexOf(MARKER);
  if (at < 0) return null;
  const text = query.slice(at + MARKER.length).trim();
  const head = query.slice(0, at);
  const turn = head.lastIndexOf("Użytkownik: ");
  if (!text || turn < 0 || /\n\n(?:Asystent|Użytkownik): /u.test(text)) return null;
  const step = head.slice(turn + "Użytkownik: ".length).trim();
  // The answer's own paragraph "Wtrącenie: …" before the next "Kontynuuj." is no interjection of the
  // user's (test 2026-12-22: the step ran again with the answer's text as the user's correction).
  if (step.includes("\n\nAsystent: ")) return null;
  if (!(APP_MESSAGE.test(step) || continuesPipeline(step) || STEP_MESSAGE.test(step))) return null;
  return { query: head, text: capped(text) };
}

/**
 * The interjection in a running workflow's turn, or null: the chat's own continuation, a bare "tak",
 * an answer to the step's questions or to the question the last answer asked, and a new matter are
 * the workflow's ordinary moves, not interjections.
 */
export function workflowInterjection(latest: string, query: string, checkpoint: string | null, marked: string | null = null): WorkflowInterjection | null {
  if (marked) return { kind: kindOf(marked), text: capped(marked), checkpoint };
  const text = latest.trim();
  // "Kontynuuj, ale pogłęb wątek kary umownej": the step goes on and the rest is the interjection
  // (before, the leading "kontynuuj" dropped the instruction).
  const tail = CONTINUE_WITH.exec(text)?.[1]?.trim();
  if (tail && (INSTRUCTION.test(tail) || QUESTION.test(tail) || CORRECTION.test(tail) || tail.length >= 20)) return { kind: kindOf(tail), text: capped(text), checkpoint };
  // "dobrze", "jedziemy dalej", "dzięki": a plain go-ahead, no interjection.
  if (!text || continuesPipeline(text) || APP_MESSAGE.test(text) || ACKNOWLEDGEMENT.test(text) || startsNewMatter(text)) return null;
  if (answersStepQuestions(text)) return null;
  // An answer to what the step asked stays the step's reply; the user's own question, a request to deepen,
  // or anything said to a bare "go on?" is an interjection also then.
  if (lastTurnAsked(query) && !onlyGoOnAsked(query) && !DEEPEN.test(text) && !/\?\s*$/u.test(text)) return null;
  return {
    kind: kindOf(text),
    text: capped(text),
    checkpoint
  };
}

const WHAT: Record<InterjectionKind, string> = {
  INFORMACJA: "INFORMACJA UZUPEŁNIAJĄCA",
  POLECENIE: "DODATKOWE POLECENIE",
  PYTANIE: "DODATKOWE PYTANIE",
  KOREKTA: "ZMIANA FAKTÓW"
};
const RULE: Record<InterjectionKind, string> = {
  INFORMACJA:
    "2. Uwzględnij informację w tym kroku i w dalszych krokach jako twierdzenie użytkownika (źródło: wtrącenie w czacie, nie dokument sprawy) — nie przedstawiaj jej jako ustalenia z dokumentu.",
  POLECENIE:
    "2. Wykonaj polecenie w tym kroku, o ile mieści się w jego zakresie (prośbę o pogłębienie analizy — pogłębiając wskazany wątek w tym kroku); jeśli należy do innego kroku, wskaż, w którym kroku zostanie wykonane. Polecenie obowiązuje także w dalszych krokach.",
  PYTANIE:
    "2. To pytanie, nie twierdzenie o faktach: odpowiedz na nie w tym akapicie zwięźle, na podstawie akt i zweryfikowanych źródeł (czego nie wiadomo — „do ustalenia”); jeśli odpowiedź wymaga pracy kolejnego kroku, wskaż, w którym kroku zostanie rozwinięta. Nie zapisuj treści pytania jako faktu sprawy.",
  KOREKTA:
    "2. To zmiana faktów podanych wcześniej: wskaż, który wcześniejszy fakt zastępuje (dotychczas → teraz), stosuj od tej chwili nowe brzmienie (źródło: wtrącenie w czacie, nie dokument sprawy); jeśli niczego wcześniejszego nie zastępuje, potraktuj ją jak informację uzupełniającą. Jeśli dokument sprawy mówi inaczej niż korekta, zaznacz sprzeczność zamiast ją rozstrzygać."
};

/** The block the step's prompt gets: the interjection as an element of its own between the steps. */
export function interjectionBlock(interjection: WorkflowInterjection, workflowName: string): string {
  const what = WHAT[interjection.kind];
  return [
    `# WTRĄCENIE UŻYTKOWNIKA MIĘDZY KROKAMI ŚCIEŻKI „${workflowName}” — ${what}`,
    `Użytkownik wtrącił między krokami${interjection.checkpoint ? ` (przed krokiem ${interjection.checkpoint})` : ""}:`,
    `„${interjection.text}”`,
    "",
    "Zasady:",
    "1. Najpierw, w osobnym akapicie zaczynającym się od „Wtrącenie:”, potwierdź krótko, co przyjmujesz i jak wpływa na pracę.",
    RULE[interjection.kind],
    "3. Jeśli zmienia wynik kroków już zamkniętych, wymień je i napisz, co się zmienia; nie powtarzaj ich w całości.",
    "4. Potem wykonaj bieżący krok ścieżki jak zwykle."
  ].join("\n");
}

/** Its line in the case's work register (case-work.ts), kept for the later turns. */
export function interjectionLabel(interjection: WorkflowInterjection, workflowName: string): string {
  const what = { INFORMACJA: "informacja uzupełniająca wtrącona", POLECENIE: "polecenie wtrącone", PYTANIE: "pytanie wtrącone", KOREKTA: "zmiana faktów wtrącona" }[interjection.kind];
  return `${what} w „${workflowName}”${interjection.checkpoint ? ` przed krokiem ${interjection.checkpoint}` : ""}: ${interjection.text}`.slice(0, MAX_WORK_LABEL);
}
