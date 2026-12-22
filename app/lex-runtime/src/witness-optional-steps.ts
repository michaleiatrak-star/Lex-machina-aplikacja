// The steps of the witness preparation the user orders (przesluchanie-swiadkow-v2-min90: W4 "na żądanie lub
// gdy użytkownik mówi „jutro rozprawa”", W5 "na żądanie lub przy W4", W6 in the courtroom). The application ran
// all three after the questions in every case (audit 2026-12-22): three model turns nobody asked for.
import {
  markOrderedCaseCheckpointNotApplicable,
  nextOrderedCaseCheckpoint,
  reopenOrderedCaseFrom,
  requireOrderedCaseExecutionPermit,
  type OrderedCaseWorkflowState
} from "./ordered-case-workflow-state.js";
import { continuesPipeline } from "./pleading-standard.js";
import { lastAssistantTurn, pleadingChatReply } from "./process-pleading-chat-reply.js";
import { waitsForUser } from "./workflow-wait.js";

export const OPTIONAL_WITNESS_STEPS = ["W4-REHEARSAL", "W5-BINDER", "W6-LIVE-DIRECT"] as const;
export type OptionalWitnessStep = (typeof OPTIONAL_WITNESS_STEPS)[number];

const word = (source: string) => `(?<![\\p{L}\\d-])(?:${source})(?![\\p{L}\\d])`;
// "próba ugodowa", "próbował": no rehearsal.
const NAMES: Record<OptionalWitnessStep, string> = {
  "W4-REHEARSAL": word("prób(?:a|ę|y|ie|ą)\\s+(?:generaln\\p{L}*|przesłuchani\\p{L}*|przed\\s+(?:rozpraw|przesłuch)\\p{L}*)|przećwicz\\p{L}*\\s+(?:pytani|przesłuch)\\p{L}*|W4(?:-REHEARSAL)?"),
  "W5-BINDER": word("segregator\\p{L}*|binder\\p{L}*|W5(?:-BINDER)?"),
  "W6-LIVE-DIRECT": word("wsparci\\p{L}*\\s+(?:na\\s+sali|w\\s+trakcie|podczas)|W6(?:-LIVE-DIRECT)?")
};
// Said of the hearing itself: the skill starts the rehearsal by it.
const HEARING_NEAR = /(?<![\p{L}])(?:(?:jutro|pojutrze|za\s+(?:\d+|dwa|trzy|kilka|parę)\s+dni|w\s+tym\s+tygodniu)\s+(?:(?:mam|mamy|jest|będzie)\s+)?(?:rozpraw|przesłuchani)\p{L}*|(?:rozpraw|przesłuchani)\p{L}*\s+(?:(?:mam|mamy|jest|będzie)\s+)?(?:jutro|pojutrze|za\s+(?:\d+|dwa|trzy|kilka|parę)\s+dni))(?![\p{L}])/iu;
const REFUSED = "(?:bez|nie\\s+(?:potrzebuj|chc|przygotowuj|rób|robimy|trzeba|teraz)\\p{L}*|pomiń|zrezygnuj\\p{L}*\\s+z|rezygnuj\\p{L}*\\s+z)\\s+(?:\\p{L}+\\s+){0,2}?";
// Declined as a whole, in a message of its own.
const ENOUGH = /^\s*(?:nie(?:\s*,?\s*(?:dziękuję|dzięki|trzeba|potrzebuję|teraz))?|(?:to\s+)?(?:mi\s+)?wystarczy(?:\s+(?:tyle|na\s+(?:razie|teraz)))?|to\s+wszystko|zakończ\p{L}*|koniec|tylko\s+pytania|na\s+razie\s+(?:tyle|wystarczy))(?:[\s,]+(?:dziękuję|dzięki))?[\s.!]*$/iu;

/** The optional steps the message orders ("bez próby" orders none). */
export function requestedWitnessSteps(message: string): OptionalWitnessStep[] {
  const steps = OPTIONAL_WITNESS_STEPS.filter((step) => {
    const text = message.replace(new RegExp(`${REFUSED}${NAMES[step]}`, "giu"), " ");
    return new RegExp(NAMES[step], "iu").test(text);
  });
  if (!steps.includes("W4-REHEARSAL") && HEARING_NEAR.test(message)) steps.unshift("W4-REHEARSAL");
  return steps;
}

/** The user's messages of the conversation the client sent, the newest last. */
export function userTurns(query: string): string[] {
  const turns = query.split(/\n\n(?=(?:Użytkownik|Asystent): )/u);
  if (turns.length === 1 && !/^(?:Użytkownik|Asystent): /u.test(query)) return [query];
  return turns.filter((turn) => turn.startsWith("Użytkownik: ")).map((turn) => turn.slice("Użytkownik: ".length));
}

/** What is still to be offered after the questions; nothing before them. */
export function witnessStepsRemaining(state: OrderedCaseWorkflowState): OptionalWitnessStep[] {
  if (state.workflowId !== "WITNESS_QUESTIONING_V1" || !state.closedCheckpoints.includes("W3-QUESTIONS")) return [];
  return OPTIONAL_WITNESS_STEPS.filter((step) => !state.closedCheckpoints.includes(step));
}

function passOver(input: OrderedCaseWorkflowState, until: OptionalWitnessStep | null): OrderedCaseWorkflowState {
  let state = input;
  for (let next = nextOrderedCaseCheckpoint(state); next && next !== until; next = nextOrderedCaseCheckpoint(state)) {
    state = markOrderedCaseCheckpointNotApplicable(state, requireOrderedCaseExecutionPermit(state), "krok na żądanie: użytkownik go nie zamówił", ["user-decision://not-ordered"]);
  }
  return state;
}

export type OptionalWitnessTurn =
  // No optional step is next: the workflow goes on as usual.
  | { kind: "NONE" }
  // The state whose next step is the one to run.
  | { kind: "RUN"; state: OrderedCaseWorkflowState }
  | { kind: "FINISH"; state: OrderedCaseWorkflowState }
  // The message is about something else; the preparation stays as it is.
  | { kind: "ASIDE" };

/** What the user's message does to the preparation whose questions are ready. */
export function optionalWitnessTurn(state: OrderedCaseWorkflowState, query: string): OptionalWitnessTurn {
  if (state.workflowId !== "WITNESS_QUESTIONING_V1" || !state.closedCheckpoints.includes("W3-QUESTIONS")) return { kind: "NONE" };
  const turns = userTurns(query);
  const message = turns.at(-1)?.trim() ?? "";
  const remaining = witnessStepsRemaining(state);
  const passed = (step: string) => state.history.some((event) => event.checkpoint === step && event.outcome === "NA");
  const now = requestedWitnessSteps(message);
  // Ordered now: a remaining step, or one passed over before (the later ones open with it and are offered again).
  const target = now.find((step) => remaining.includes(step) || passed(step));
  if (target) return { kind: "RUN", state: remaining.includes(target) ? passOver(state, target) : reopenOrderedCaseFrom(state, target) };
  // Ordered already: the step stays done, a message naming it is a question about it.
  if (!remaining.length) return { kind: "NONE" };
  if (ENOUGH.test(message)) return { kind: "FINISH", state: passOver(state, null) };
  if (continuesPipeline(message) || /^\s*kontynuuj(?![\p{L}])/iu.test(message)) {
    // The chat's "Kontynuuj." after the questions: the step ordered earlier in the conversation ("pytania i segregator").
    const earlier = remaining.find((step) => turns.some((turn) => requestedWitnessSteps(turn).includes(step)));
    return { kind: "RUN", state: earlier ? passOver(state, earlier) : state };
  }
  return { kind: "ASIDE" };
}

/**
 * The theses' step already asked for the approval and the user gave it: CHECKPOINT-W2 records it and the
 * questions follow. The application waited for the same approval a second time (CLI test 2026-12-22).
 */
export function thesesApproved(query: string): boolean {
  return waitsForUser(lastAssistantTurn(query)) && pleadingChatReply(userTurns(query).at(-1)?.trim() ?? "") === "ACCEPT";
}

/** What the user's approval before CHECKPOINT-W2 covers: the skill wants the theses, the model and a chronology they saw. */
export function witnessApproval(query: string): "ALL" | "THESES" | null {
  if (!thesesApproved(query)) return null;
  return /chronologi/iu.test(lastAssistantTurn(query)) ? "ALL" : "THESES";
}
