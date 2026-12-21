// A message the user puts between the steps of a running case workflow (user 2026-12-21): supplementary
// information ("Uzupełniam: pozwany zapłacił 5 000 zł 3 marca") or an additional instruction ("uwzględnij
// też art. 361 k.c."). Before, it only moved the workflow to its next step like "Kontynuuj": the model was
// not told it is an interjection, and after the conversation was trimmed the later steps had no trace of it.
// Now the step gets it as its own element (to take into this and every later step, saying which closed
// steps it changes), and the case's work register keeps it for the later turns.
import { continuesPipeline, startsNewMatter } from "./pleading-standard.js";
import { answersStepQuestions } from "./workflow-lane.js";

export type InterjectionKind = "INFORMACJA" | "POLECENIE";
export type WorkflowInterjection = { kind: InterjectionKind; text: string; checkpoint: string | null };

export const MAX_INTERJECTION_CHARS = 1_500;
// The chat's own messages that move a workflow (auto-advance, the pleading panel, data sent in stages).
const APP_MESSAGE = /^\s*(?:kontynuuj|dokończ\s+analiz\p{L}*|dosyłam|przejdź\s+do\s+(?:etapu|kroku))(?![\p{L}])/iu;
const INSTRUCTION =
  /(?<![\p{L}])(?:uwzględni\p{L}*|weź\s+pod\s+uwagę|zwróć\s+uwagę|pamiętaj|dodaj|dołącz|pomiń|nie\s+uwzględniaj|sprawdź|zbadaj|przeanalizuj|oprzyj|skup\s+się|rozszerz|ogranicz|zmień|popraw|usuń|zastosuj|przyjmij|traktuj|w\s+(?:dalszych|kolejnych|następnych)\s+(?:krokach|etapach))(?![\p{L}])/iu;

/** The assistant's last turn asked the user something: the message answers it, it is the step's reply. */
function lastTurnAsked(query: string): boolean {
  const parts = query.split(/\n\n(?=Użytkownik: |Asystent: )/u);
  const last = [...parts].reverse().find((part) => part.startsWith("Asystent: "));
  if (!last) return false;
  const tail = last.trim().slice(-600);
  return tail.includes("[CZEKAM NA ODPOWIEDŹ]") || /\?\s*(?:\*\*)?\s*$/u.test(tail) || /\bnapisz\s+„tak”/u.test(tail);
}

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
  if (!text || turn < 0 || text.includes("\n\nAsystent: ")) return null;
  const step = head.slice(turn + "Użytkownik: ".length).trim();
  if (!(APP_MESSAGE.test(step) || continuesPipeline(step) || STEP_MESSAGE.test(step))) return null;
  return { query: head, text: capped(text) };
}

/**
 * The interjection in a running workflow's turn, or null: the chat's own continuation, a bare "tak",
 * an answer to the step's questions or to the question the last answer asked, and a new matter are
 * the workflow's ordinary moves, not interjections.
 */
export function workflowInterjection(latest: string, query: string, checkpoint: string | null, marked: string | null = null): WorkflowInterjection | null {
  if (marked) return { kind: INSTRUCTION.test(marked) ? "POLECENIE" : "INFORMACJA", text: capped(marked), checkpoint };
  const text = latest.trim();
  if (!text || continuesPipeline(text) || APP_MESSAGE.test(text) || startsNewMatter(text)) return null;
  if (answersStepQuestions(text) || lastTurnAsked(query)) return null;
  return {
    kind: INSTRUCTION.test(text) ? "POLECENIE" : "INFORMACJA",
    text: capped(text),
    checkpoint
  };
}

/** The block the step's prompt gets: the interjection as an element of its own between the steps. */
export function interjectionBlock(interjection: WorkflowInterjection, workflowName: string): string {
  const what = interjection.kind === "POLECENIE" ? "DODATKOWE POLECENIE" : "INFORMACJA UZUPEŁNIAJĄCA";
  return [
    `# WTRĄCENIE UŻYTKOWNIKA MIĘDZY KROKAMI ŚCIEŻKI „${workflowName}” — ${what}`,
    `Użytkownik wtrącił między krokami${interjection.checkpoint ? ` (przed krokiem ${interjection.checkpoint})` : ""}:`,
    `„${interjection.text}”`,
    "",
    "Zasady:",
    "1. Najpierw, w osobnym akapicie zaczynającym się od „Wtrącenie:”, potwierdź krótko, co przyjmujesz (informację albo polecenie) i jak wpływa na pracę.",
    interjection.kind === "POLECENIE"
      ? "2. Wykonaj polecenie w tym kroku, o ile mieści się w jego zakresie; jeśli należy do innego kroku, wskaż, w którym kroku zostanie wykonane. Polecenie obowiązuje także w dalszych krokach."
      : "2. Uwzględnij informację w tym kroku i w dalszych krokach jako twierdzenie użytkownika (źródło: wtrącenie w czacie, nie dokument sprawy) — nie przedstawiaj jej jako ustalenia z dokumentu.",
    "3. Jeśli zmienia wynik kroków już zamkniętych, wymień je i napisz, co się zmienia; nie powtarzaj ich w całości.",
    "4. Potem wykonaj bieżący krok ścieżki jak zwykle."
  ].join("\n");
}

/** Its line in the case's work register (case-work.ts), kept for the later turns. */
export function interjectionLabel(interjection: WorkflowInterjection, workflowName: string): string {
  const what = interjection.kind === "POLECENIE" ? "polecenie wtrącone" : "informacja uzupełniająca wtrącona";
  return `${what} w „${workflowName}”${interjection.checkpoint ? ` przed krokiem ${interjection.checkpoint}` : ""}: ${interjection.text}`.slice(0, 300);
}
