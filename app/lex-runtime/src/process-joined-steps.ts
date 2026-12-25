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
  // How many of the case's files those are; fewer than all: the rest is estimated from their average.
  attached?: number;
};

// A small case: the whole frame (scan to the pre-draft check) in one answer after the strategy the user approves
// (2026-12-25, six one-page files: four answers of 90-210 s each for it, the chat one).
const SMALL = { files: 8, chars: 60_000, ahead: 7 };
const MEDIUM = { files: BATCHING_FILES - 1, chars: 200_000, ahead: 1 };

export function joinedStepsAhead(size: PleadingSize, setting: string | undefined = process.env.LEX_PROCESS_AHEAD): number {
  // The setting decides when given ("0": every step on its own).
  if (setting?.trim()) return Math.max(0, Math.min(SMALL.ahead, Math.floor(Number(setting)) || 0));
  const { files, attached = size.files } = size;
  if (files === undefined || attached === undefined) return 0;
  // No file with the turn: the size of the text is not known, so the case does not count as small.
  if (attached === 0 && files > 0) return files <= MEDIUM.files ? MEDIUM.ahead : 0;
  const chars = attached < files ? (size.chars / attached) * files : size.chars;
  for (const tier of [SMALL, MEDIUM]) if (files <= tier.files && chars <= tier.chars) return tier.ahead;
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
// Stage W1 and the check of the court's and the parties' data before the draft (CP-PRE-W2), informational too.
const W1 = PROCESS_PLEADING_CHECKPOINTS.slice(0, PROCESS_PLEADING_CHECKPOINTS.indexOf("CP-PRE-W2") + 1);

// The checks of the written draft (entities, quality with the sources, final audit). They no longer give the whole
// text back, only corrected places, so a small case does them in one answer (live case 2026-12-25: three model turns
// of 3-5 minutes each). The final review stays its own turn: independent reviewers read the corrected text.
const W3_CHECKS: readonly ProcessPleadingCheckpoint[] = ["CP-PODMIOT", "CP-QUALITY", "CP-AUDYT"];

/** The checkpoints of stage W1, or the checks of W3 in a small case, done in the same answer after the active one. */
export function joinedCheckpoints(
  checkpoint: ProcessPleadingCheckpoint,
  state: Pick<ProcessPleadingState, "stage" | "mode" | "checkpoints">,
  ahead: number,
  files: number | undefined
): ProcessPleadingCheckpoint[] {
  const checks = state.stage === "W3" && ahead >= W3_CHECKS.length - 1 && W3_CHECKS.includes(checkpoint);
  if ((!checks && (state.stage !== "W1" || !W1.includes(checkpoint))) || ahead <= 0) return [];
  const order = checks ? W3_CHECKS : W1;
  const stops = (item: ProcessPleadingCheckpoint) => state.mode === "CHECKPOINT" && DECISIONS.has(item);
  if (stops(checkpoint)) return [];
  const joined: ProcessPleadingCheckpoint[] = [];
  for (const item of order.slice(order.indexOf(checkpoint) + 1)) {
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
