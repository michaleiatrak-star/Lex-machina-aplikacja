import { applyDeterministicProcessApplicability, BATCHING_FILES } from "./process-pleading-applicability.js";
import { evaluateCheckpointOutput, aheadSectionVerdict, asksForStepApproval, checkpointSections, type CheckpointCaseFacts } from "./process-checkpoint-contract.js";
import { confirmProcessCheckpoint, PROCESS_PLEADING_CHECKPOINTS, type ProcessPleadingCheckpoint, type ProcessPleadingState } from "./process-pleading-state.js";
import { WAIT_FOR_USER_MARKER } from "./workflow-wait.js";

/**
 * How many checkpoints of a pleading one answer does, by the size of the case (CP-GATE §3C: informational
 * checkpoints run in one answer up to the next one the user decides). Claim of 2026-12-24, six documents of
 * one page: each of nine steps was a model turn of its own of 2-5 minutes. A larger case leaves one answer
 * less room for each report (2026-11-21: with a step joined, 10 theses against 65), so it joins fewer or none.
 */
export type PleadingSize = {
  // Files in the case; unknown: nothing is joined.
  files: number | undefined;
  // Characters of the documents sent with this turn.
  chars: number;
};

const SMALL = { files: 8, chars: 60_000, ahead: 3 };
const MEDIUM = { files: BATCHING_FILES - 1, chars: 200_000, ahead: 1 };

export function joinedStepsAhead(size: PleadingSize, setting: string | undefined = process.env.LEX_PROCESS_AHEAD): number {
  // The setting decides when given ("0": every step on its own).
  if (setting?.trim()) return Math.max(0, Math.min(SMALL.ahead, Math.floor(Number(setting)) || 0));
  if (size.files === undefined) return 0;
  for (const tier of [SMALL, MEDIUM]) if (size.files <= tier.files && size.chars <= tier.chars) return tier.ahead;
  return 0;
}

const STEP_BY_STEP = /(?<!\p{L})(?:krok\s+po\s+kroku|pełne\s+checkpointy|(?:każdy|każdego)\s+(?:krok|etap)\p{L}*\s+(?:osobno|oddzielnie))(?!\p{L})/iu;

/** "krok po kroku" / "pełne checkpointy" in any of the user's messages (CP-GATE §3C rule 5): every step on its own. */
export function asksForSingleSteps(conversation: string): boolean {
  const turns = conversation.split(/(?:^|\n\n)(?=Użytkownik: |Asystent: )/u).filter((turn) => !turn.startsWith("Asystent: "));
  return turns.some((turn) => STEP_BY_STEP.test(turn));
}

// The user decides after these (CP-GATE §3C): nothing is done past them in the same answer.
const DECISIONS: ReadonlySet<ProcessPleadingCheckpoint> = new Set<ProcessPleadingCheckpoint>(["CP-1b", "CP-PD"]);
const W1 = PROCESS_PLEADING_CHECKPOINTS.slice(0, PROCESS_PLEADING_CHECKPOINTS.indexOf("CP-W1") + 1);

/**
 * The checkpoints of stage W1 done in the same answer after the active one. The stages that write the letter
 * and check it keep an answer each: every one of them gives the whole text of the pleading.
 */
export function joinedCheckpoints(
  checkpoint: ProcessPleadingCheckpoint,
  state: Pick<ProcessPleadingState, "stage" | "mode" | "checkpoints">,
  ahead: number,
  files: number | undefined
): ProcessPleadingCheckpoint[] {
  if (state.stage !== "W1" || !W1.includes(checkpoint) || ahead <= 0) return [];
  const stops = (item: ProcessPleadingCheckpoint) => state.mode === "CHECKPOINT" && DECISIONS.has(item);
  if (stops(checkpoint)) return [];
  const joined: ProcessPleadingCheckpoint[] = [];
  for (const item of W1.slice(W1.indexOf(checkpoint) + 1)) {
    // The application itself marks batching as not applicable below its threshold.
    if (state.checkpoints[item] !== "OPEN" || (item === "CP-PD" && files !== undefined && files < BATCHING_FILES)) continue;
    if (joined.length >= ahead) break;
    joined.push(item);
    if (stops(item)) break;
  }
  return joined;
}

export type JoinedStep = { checkpoint: ProcessPleadingCheckpoint; text: string; notApplicable: string | null; waiting: boolean };

/**
 * One answer that did several checkpoints, split: the active one's own part, and the later ones that show
 * their work done, each checked on its own section. The first that does not ends the list; it runs as its own turn.
 */
export function splitJoinedAnswer(args: {
  answer: string;
  checkpoint: ProcessPleadingCheckpoint;
  ahead: readonly ProcessPleadingCheckpoint[];
  mode: string;
  factsOf: (checkpoint: ProcessPleadingCheckpoint) => CheckpointCaseFacts;
}): { own: string; closed: JoinedStep[] } | null {
  if (!args.ahead.length) return null;
  const sections = checkpointSections(args.answer, [args.checkpoint, ...args.ahead]);
  const own = sections.get(args.checkpoint);
  // The question belongs to the section that asks it: the active step waits, the later ones were not due.
  if (!own || sections.size < 2 || own.includes(WAIT_FOR_USER_MARKER)) return null;
  const closed: JoinedStep[] = [];
  for (const checkpoint of args.ahead) {
    const text = sections.get(checkpoint);
    if (!text) break;
    const facts = args.factsOf(checkpoint);
    const waiting = text.includes(WAIT_FOR_USER_MARKER);
    if (!(waiting ? asksForStepApproval(args.mode, checkpoint, text, facts) : aheadSectionVerdict(checkpoint, text, facts).closed)) break;
    closed.push({ checkpoint, text, waiting, notApplicable: evaluateCheckpointOutput(checkpoint, text, facts).notApplicable });
    if (waiting) break;
  }
  return { own, closed };
}

/** The step waiting for its confirmation closed, with the conditional ones the case's files rule out. */
export function closePendingStep(state: ProcessPleadingState, files: number | undefined): ProcessPleadingState {
  const next = state.pendingCheckpoint ? confirmProcessCheckpoint(state, state.pendingCheckpoint) : state;
  if (files === undefined || next.stage === "FINAL") return next;
  return applyDeterministicProcessApplicability(next, { fileCount: files, complete: true, source: "ENCRYPTED_CASE_UPLOADS" }).state;
}
