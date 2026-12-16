import type { ResettableWorkflow, WorkflowLane } from "../../api.js";
import { N_ } from "../../i18n.js";

// What the chat offers when a case workflow stops a message before the model:
// start the pleading pipeline, or begin a new stage of a finished workflow.
// The message waits and is sent again after the user's click. The runtime now answers most such
// messages itself (workflow-lane.ts) and names the reset in the answer: laneRecovery below.
export type WorkflowRecovery =
  | { kind: "process-start"; acceptOnly: boolean }
  | { kind: "reset"; workflow: ResettableWorkflow; title: string };

const ORDERED_TITLES: Record<string, string> = {
  EVIDENCE_ANALYSIS_V1: N_("Analiza dowodów w tej sprawie jest zakończona"),
  WITNESS_QUESTIONING_V1: N_("Przygotowanie przesłuchania w tej sprawie jest zakończone")
};

const RESET_TITLES: Record<Exclude<ResettableWorkflow["kind"], "ordered">, string> = {
  "process-pleading": N_("Pismo procesowe w tej sprawie ma status FINAL"),
  "court-analysis": N_("Analiza sądowa w tej sprawie jest zakończona"),
  chronology: N_("Chronologia w tej sprawie jest zakończona"),
  "contract-analysis": N_("Analiza umowy w tej sprawie jest zakończona")
};

function resetRecovery(workflow: ResettableWorkflow): WorkflowRecovery | null {
  if (workflow.kind === "ordered") {
    const title = ORDERED_TITLES[workflow.workflowId];
    return title ? { kind: "reset", workflow, title } : null;
  }
  return { kind: "reset", workflow, title: RESET_TITLES[workflow.kind] };
}

export function workflowRecovery(code: string, reason?: string): WorkflowRecovery | null {
  if (code === "PROCESS_PLEADING_STATE_REQUIRED") return { kind: "process-start", acceptOnly: false };
  if (code === "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED") return { kind: "process-start", acceptOnly: true };
  if (code === "PROCESS_PLEADING_ALREADY_FINAL") return resetRecovery({ kind: "process-pleading" });
  if (code === "COURT_ANALYSIS_ALREADY_COMPLETE") return resetRecovery({ kind: "court-analysis" });
  if (code === "CHRONOLOGY_ALREADY_COMPLETE") return resetRecovery({ kind: "chronology" });
  if (code === "CONTRACT_ALREADY_COMPLETE") return resetRecovery({ kind: "contract-analysis" });
  if (code === "ORDERED_WORKFLOW_ALREADY_COMPLETE" && reason) return resetRecovery({ kind: "ordered", workflowId: reason });
  return null;
}

/** The reset a message answered without its finished workflow offers (the answer names it). */
export function laneRecovery(lane: WorkflowLane | undefined): WorkflowRecovery | null {
  return lane?.action === "GENERAL" && lane.reset ? resetRecovery(lane.reset) : null;
}

// "b) Nie — zakończ lub wyjaśnij wątpliwości" (or "nie") to INFORMACJA PRZED STARTEM: the pipeline
// is not started and the message is not sent again with the start's acceptance.
export function declinesProcessStart(code: string, text: string): boolean {
  return code === "PROCESS_PLEADING_START_ACCEPTANCE_REQUIRED" && /^(?:b(?:\)|[.:,—–-]|\s|$)|nie(?![\p{L}]))/iu.test(text.trim());
}
