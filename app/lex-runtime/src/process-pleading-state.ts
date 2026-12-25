import { activeCountry, activeJurisdictionPack, type HeldJurisdiction } from "./jurisdiction.js";

export const PROCESS_PLEADING_CHECKPOINTS = [
  "CP-1a",
  "CP-1b",
  "CP-1c-skan",
  "CP-PD",
  "CP-FSL-D",
  "CP-1c-macierz",
  "CP-1c-lancuch",
  "CP-1d-anomalie",
  "CP-1d",
  "CP-W1",
  "CP-PRE-W2",
  "CP-ATAK",
  "CP-PODMIOT",
  "CP-QUALITY",
  "CP-AUDYT",
  "CP-PEER"
] as const;

export type ProcessPleadingCheckpoint =
  typeof PROCESS_PLEADING_CHECKPOINTS[number];

export type ProcessPleadingCheckpointStatus =
  | "OPEN"
  | "PENDING_CONFIRMATION"
  | "CLOSED"
  | "NA";

export type ProcessPleadingStage =
  | "CG_ACCEPTANCE"
  | "W1"
  | "PRE_W2"
  | "W2"
  | "W3"
  | "FINAL";

export type ProcessPleadingMode =
  | "CHECKPOINT"
  | "AUTO";

export type ProcessPleadingStateEvent = {
  sequence: number;
  at: string;
  type:
    | "INITIALIZED"
    | "START_ACCEPTED"
    | "CHECKPOINT_READY"
    | "CHECKPOINT_CONFIRMED"
    | "CHECKPOINT_NA"
    | "STAGE_ADVANCED"
    | "FINALIZED"
    | "CHECKPOINT_REVISION_REQUESTED"
    | "DRAFT_REOPENED";
  checkpoint?: ProcessPleadingCheckpoint;
  fromStage?: ProcessPleadingStage;
  toStage?: ProcessPleadingStage;
  reason?: string;
};

export type ProcessPleadingState = {
  schemaVersion: 1;
  workflowId: "PROCESS_PLEADING_V1";
  caseId: string;
  mode: ProcessPleadingMode;
  revision: number;
  stage: ProcessPleadingStage;
  documentStatus: "DRAFT" | "FINAL";
  startAccepted: boolean;
  pendingCheckpoint: ProcessPleadingCheckpoint | null;
  checkpoints: Record<
    ProcessPleadingCheckpoint,
    ProcessPleadingCheckpointStatus
  >;
  history: ProcessPleadingStateEvent[];
  createdAt: string;
  updatedAt: string;
  /** The legal system the pleading was started in (absent in states written before 2026-12-25). */
  jurisdiction?: HeldJurisdiction;
};

const CASE_ID = /^case_[a-f0-9]{32}$/;
const ISO_DATE_MAX = 64;
const HISTORY_MAX = 256;

export const CHECKPOINT_STAGE:
  Readonly<Record<
    ProcessPleadingCheckpoint,
    Exclude<
      ProcessPleadingStage,
      "CG_ACCEPTANCE" | "FINAL"
    >
  >> = {
    "CP-1a": "W1",
    "CP-1b": "W1",
    "CP-1c-skan": "W1",
    "CP-PD": "W1",
    "CP-FSL-D": "W1",
    "CP-1c-macierz": "W1",
    "CP-1c-lancuch": "W1",
    "CP-1d-anomalie": "W1",
    "CP-1d": "W1",
    "CP-W1": "W1",
    "CP-PRE-W2": "PRE_W2",
    "CP-ATAK": "W2",
    "CP-PODMIOT": "W3",
    "CP-QUALITY": "W3",
    "CP-AUDYT": "W3",
    "CP-PEER": "W3"
  };

const ORDERED_STAGE_CHECKPOINTS:
  Readonly<Record<
    Exclude<
      ProcessPleadingStage,
      "CG_ACCEPTANCE" | "FINAL"
    >,
    readonly ProcessPleadingCheckpoint[]
  >> = {
    W1: [
      "CP-1a",
      "CP-1b",
      "CP-1c-skan",
      "CP-PD",
      "CP-FSL-D",
      "CP-1c-macierz",
      "CP-1c-lancuch",
      "CP-1d-anomalie",
      "CP-1d",
      "CP-W1"
    ],
    PRE_W2: ["CP-PRE-W2"],
    W2: ["CP-ATAK"],
    W3: [
      "CP-PODMIOT",
      "CP-QUALITY",
      "CP-AUDYT",
      "CP-PEER"
    ]
  };

const MAIN_STAGE_CHECKPOINTS:
  Readonly<Record<
    Exclude<ProcessPleadingStage, "CG_ACCEPTANCE" | "FINAL">,
    readonly ProcessPleadingCheckpoint[]
  >> = {
    W1: ["CP-W1"],
    PRE_W2: ["CP-PRE-W2"],
    W2: ["CP-ATAK"],
    W3: [
      "CP-PODMIOT",
      "CP-QUALITY",
      "CP-AUDYT",
      "CP-PEER"
    ]
  };

function validIso(value: string): boolean {
  return (
    value.length > 0 &&
    value.length <= ISO_DATE_MAX &&
    !Number.isNaN(Date.parse(value))
  );
}

function cloneState(
  state: ProcessPleadingState
): ProcessPleadingState {
  return {
    ...state,
    checkpoints: {
      ...state.checkpoints
    },
    history: state.history.map(
      (event) => ({ ...event })
    )
  };
}

function pushEvent(
  state: ProcessPleadingState,
  event: Omit<
    ProcessPleadingStateEvent,
    "sequence" | "at"
  >,
  at: string
): void {
  state.revision += 1;
  state.history.push({
    sequence:
      (state.history.at(-1)?.sequence ?? 0) + 1,
    at,
    ...event
  });
  state.history =
    state.history.slice(-HISTORY_MAX);
  state.updatedAt = at;
}

function advanceStageIfReady(
  state: ProcessPleadingState,
  at: string
): void {
  const previous = state.stage;
  if (
    previous === "CG_ACCEPTANCE" ||
    previous === "FINAL"
  ) {
    return;
  }

  const stageResolved =
    ORDERED_STAGE_CHECKPOINTS[
      previous
    ].every(
      (checkpoint) =>
        state.checkpoints[checkpoint] ===
          "CLOSED" ||
        state.checkpoints[checkpoint] ===
          "NA"
    );
  if (!stageResolved) return;

  const next: ProcessPleadingStage =
    previous === "W1"
      ? "PRE_W2"
      : previous === "PRE_W2"
        ? "W2"
        : previous === "W2"
          ? "W3"
          : "FINAL";

  state.stage = next;
  pushEvent(
    state,
    {
      type:
        next === "FINAL"
          ? "FINALIZED"
          : "STAGE_ADVANCED",
      fromStage: previous,
      toStage: next
    },
    at
  );
  if (next === "FINAL") {
    state.documentStatus = "FINAL";
  }
}

export function createProcessPleadingState(
  caseId: string,
  mode: ProcessPleadingMode = "CHECKPOINT",
  at = new Date().toISOString()
): ProcessPleadingState {
  if (!CASE_ID.test(caseId)) {
    throw new Error(
      "PROCESS_PLEADING_CASE_ID_INVALID"
    );
  }
  if (!validIso(at)) {
    throw new Error(
      "PROCESS_PLEADING_TIMESTAMP_INVALID"
    );
  }

  const checkpoints =
    Object.fromEntries(
      PROCESS_PLEADING_CHECKPOINTS.map(
        (checkpoint) => [
          checkpoint,
          "OPEN" as const
        ]
      )
    ) as ProcessPleadingState["checkpoints"];

  return {
    schemaVersion: 1,
    workflowId:
      "PROCESS_PLEADING_V1",
    caseId,
    mode,
    revision: 1,
    stage: "CG_ACCEPTANCE",
    documentStatus: "DRAFT",
    startAccepted: false,
    pendingCheckpoint: null,
    checkpoints,
    history: [
      {
        sequence: 1,
        at,
        type: "INITIALIZED"
      }
    ],
    createdAt: at,
    updatedAt: at,
    jurisdiction: { pack: activeJurisdictionPack(), country: activeCountry() }
  };
}

export function validateProcessPleadingState(
  input: ProcessPleadingState
): ProcessPleadingState {
  if (
    input.schemaVersion !== 1 ||
    input.workflowId !==
      "PROCESS_PLEADING_V1" ||
    !CASE_ID.test(input.caseId) ||
    !["CHECKPOINT", "AUTO"].includes(
      input.mode
    ) ||
    !Number.isSafeInteger(
      input.revision
    ) ||
    input.revision < 1 ||
    ![
      "CG_ACCEPTANCE",
      "W1",
      "PRE_W2",
      "W2",
      "W3",
      "FINAL"
    ].includes(input.stage) ||
    !["DRAFT", "FINAL"].includes(
      input.documentStatus
    ) ||
    typeof input.startAccepted !==
      "boolean" ||
    !validIso(input.createdAt) ||
    !validIso(input.updatedAt) ||
    (input.jurisdiction !== undefined &&
      (typeof input.jurisdiction.pack !== "string" || !/^[a-z0-9-]*$/u.test(input.jurisdiction.pack) || !/^[A-Z]{2}$/u.test(input.jurisdiction.country))) ||
    !Array.isArray(input.history) ||
    input.history.length < 1 ||
    input.history.length > HISTORY_MAX
  ) {
    throw new Error(
      "PROCESS_PLEADING_STATE_INVALID"
    );
  }

  if (
    input.pendingCheckpoint !== null &&
    !PROCESS_PLEADING_CHECKPOINTS.includes(
      input.pendingCheckpoint
    )
  ) {
    throw new Error(
      "PROCESS_PLEADING_STATE_INVALID"
    );
  }

  for (
    const checkpoint
    of PROCESS_PLEADING_CHECKPOINTS
  ) {
    if (
      ![
        "OPEN",
        "PENDING_CONFIRMATION",
        "CLOSED",
        "NA"
      ].includes(
        input.checkpoints?.[checkpoint]
      )
    ) {
      throw new Error(
        "PROCESS_PLEADING_STATE_INVALID"
      );
    }
  }

  const pending = PROCESS_PLEADING_CHECKPOINTS
    .filter(
      (checkpoint) =>
        input.checkpoints[checkpoint] ===
          "PENDING_CONFIRMATION"
    );
  if (
    pending.length > 1 ||
    (
      pending.length === 1 &&
      input.pendingCheckpoint !==
        pending[0]
    ) ||
    (
      pending.length === 0 &&
      input.pendingCheckpoint !== null
    )
  ) {
    throw new Error(
      "PROCESS_PLEADING_STATE_INVALID"
    );
  }

  if (
    input.stage === "CG_ACCEPTANCE" &&
    input.startAccepted
  ) {
    throw new Error(
      "PROCESS_PLEADING_STATE_INVALID"
    );
  }
  if (
    input.stage !== "CG_ACCEPTANCE" &&
    !input.startAccepted
  ) {
    throw new Error(
      "PROCESS_PLEADING_STATE_INVALID"
    );
  }
  if (
    input.stage === "FINAL" &&
    (
      input.documentStatus !== "FINAL" ||
      input.checkpoints["CP-PEER"] !==
        "CLOSED" ||
      PROCESS_PLEADING_CHECKPOINTS.some(
        (checkpoint) =>
          input.checkpoints[checkpoint] !==
            "CLOSED" &&
          input.checkpoints[checkpoint] !==
            "NA"
      ) ||
      input.pendingCheckpoint !== null
    )
  ) {
    throw new Error(
      "PROCESS_PLEADING_FINAL_INVALID"
    );
  }
  if (
    input.stage !== "FINAL" &&
    input.documentStatus !== "DRAFT"
  ) {
    throw new Error(
      "PROCESS_PLEADING_DRAFT_REQUIRED"
    );
  }

  let previousSequence = 0;
  for (const event of input.history) {
    if (
      !Number.isInteger(event.sequence) ||
      event.sequence <= previousSequence ||
      !validIso(event.at) ||
      (
        event.type === "CHECKPOINT_NA" || event.type === "DRAFT_REOPENED"
          ? (
              typeof event.reason !== "string" ||
              event.reason.length < 3 ||
              event.reason.length > 500
            )
          : event.reason !== undefined
      )
    ) {
      throw new Error(
        "PROCESS_PLEADING_HISTORY_INVALID"
      );
    }
    previousSequence = event.sequence;
  }

  return cloneState(input);
}

export function acceptProcessPleadingStart(
  input: ProcessPleadingState,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state =
    validateProcessPleadingState(input);
  if (
    state.stage !== "CG_ACCEPTANCE" ||
    state.startAccepted
  ) {
    throw new Error(
      "PROCESS_PLEADING_START_TRANSITION_INVALID"
    );
  }
  state.startAccepted = true;
  state.stage = "W1";
  pushEvent(
    state,
    {
      type: "START_ACCEPTED",
      fromStage: "CG_ACCEPTANCE",
      toStage: "W1"
    },
    at
  );
  return validateProcessPleadingState(
    state
  );
}

export function nextRequiredProcessCheckpoint(
  input: ProcessPleadingState
): ProcessPleadingCheckpoint | null {
  const state =
    validateProcessPleadingState(input);
  if (
    state.stage === "CG_ACCEPTANCE" ||
    state.stage === "FINAL" ||
    state.pendingCheckpoint !== null
  ) {
    return null;
  }
  const required =
    ORDERED_STAGE_CHECKPOINTS[
      state.stage
    ];
  return (
    required.find(
      (checkpoint) =>
        state.checkpoints[checkpoint] ===
          "OPEN"
    ) ?? null
  );
}

export function markProcessCheckpointReady(
  input: ProcessPleadingState,
  checkpoint: ProcessPleadingCheckpoint,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state =
    validateProcessPleadingState(input);
  if (
    state.stage === "CG_ACCEPTANCE" ||
    state.stage === "FINAL" ||
    state.pendingCheckpoint !== null ||
    state.checkpoints[checkpoint] !==
      "OPEN" ||
    CHECKPOINT_STAGE[checkpoint] !==
      state.stage ||
    ORDERED_STAGE_CHECKPOINTS[
      state.stage
    ].find(
      (candidate) =>
        state.checkpoints[candidate] ===
          "OPEN"
    ) !== checkpoint
  ) {
    throw new Error(
      "PROCESS_PLEADING_CHECKPOINT_TRANSITION_INVALID"
    );
  }

  state.checkpoints[checkpoint] =
    state.mode === "AUTO"
      ? "CLOSED"
      : "PENDING_CONFIRMATION";
  state.pendingCheckpoint =
    state.mode === "CHECKPOINT"
      ? checkpoint
      : null;

  pushEvent(
    state,
    {
      type: "CHECKPOINT_READY",
      checkpoint
    },
    at
  );

  if (state.mode === "AUTO") {
    pushEvent(
      state,
      {
        type: "CHECKPOINT_CONFIRMED",
        checkpoint
      },
      at
    );
    advanceStageIfReady(
      state,
      at
    );
  }

  return validateProcessPleadingState(
    state
  );
}

export function confirmProcessCheckpoint(
  input: ProcessPleadingState,
  checkpoint: ProcessPleadingCheckpoint,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state =
    validateProcessPleadingState(input);
  if (
    state.mode !== "CHECKPOINT" ||
    state.pendingCheckpoint !==
      checkpoint ||
    state.checkpoints[checkpoint] !==
      "PENDING_CONFIRMATION"
  ) {
    throw new Error(
      "PROCESS_PLEADING_CONFIRMATION_INVALID"
    );
  }

  state.checkpoints[checkpoint] =
    "CLOSED";
  state.pendingCheckpoint = null;
  pushEvent(
    state,
    {
      type: "CHECKPOINT_CONFIRMED",
      checkpoint
    },
    at
  );

  advanceStageIfReady(
    state,
    at
  );

  return validateProcessPleadingState(
    state
  );
}

export function markProcessCheckpointNotApplicable(
  input: ProcessPleadingState,
  checkpoint: ProcessPleadingCheckpoint,
  reason: string,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state =
    validateProcessPleadingState(input);
  const normalizedReason = reason
    .normalize("NFKC")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    normalizedReason.length < 3 ||
    normalizedReason.length > 500
  ) {
    throw new Error(
      "PROCESS_PLEADING_NA_REASON_INVALID"
    );
  }
  if (
    state.stage === "CG_ACCEPTANCE" ||
    state.stage === "FINAL" ||
    state.pendingCheckpoint !== null ||
    state.checkpoints[checkpoint] !==
      "OPEN" ||
    CHECKPOINT_STAGE[checkpoint] !==
      state.stage ||
    ORDERED_STAGE_CHECKPOINTS[
      state.stage
    ].find(
      (candidate) =>
        state.checkpoints[candidate] ===
          "OPEN"
    ) !== checkpoint ||
    MAIN_STAGE_CHECKPOINTS[
      state.stage
    ].includes(checkpoint)
  ) {
    throw new Error(
      "PROCESS_PLEADING_NA_TRANSITION_INVALID"
    );
  }
  state.checkpoints[checkpoint] = "NA";
  pushEvent(
    state,
    {
      type: "CHECKPOINT_NA",
      checkpoint,
      reason: normalizedReason
    },
    at
  );
  advanceStageIfReady(
    state,
    at
  );
  return validateProcessPleadingState(
    state
  );
}

/**
 * CHECKPOINT mode: the user sends the step waiting for confirmation back for
 * correction (with remarks kept beside the draft) instead of confirming it.
 */
export function requestProcessCheckpointRevision(
  input: ProcessPleadingState,
  checkpoint: ProcessPleadingCheckpoint,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state = validateProcessPleadingState(input);
  if (
    state.mode !== "CHECKPOINT" ||
    state.pendingCheckpoint !== checkpoint ||
    state.checkpoints[checkpoint] !== "PENDING_CONFIRMATION"
  ) {
    throw new Error("PROCESS_PLEADING_REVISION_INVALID");
  }
  state.checkpoints[checkpoint] = "OPEN";
  state.pendingCheckpoint = null;
  pushEvent(state, { type: "CHECKPOINT_REVISION_REQUESTED", checkpoint }, at);
  return validateProcessPleadingState(state);
}

// pisma-procesowe-v3 §7.2: a change of facts or legal basis after the draft reopens
// the attack on the draft and the W3 checks; the document goes back to DRAFT.
export const DRAFT_REOPEN_CHECKPOINTS: readonly ProcessPleadingCheckpoint[] = [
  "CP-ATAK",
  "CP-QUALITY",
  "CP-AUDYT",
  "CP-PEER"
];

export function reopenProcessPleadingDraft(
  input: ProcessPleadingState,
  reason: string,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state = validateProcessPleadingState(input);
  if (!["W2", "W3", "FINAL"].includes(state.stage)) {
    throw new Error("PROCESS_PLEADING_REOPEN_INVALID");
  }
  const fromStage = state.stage;
  for (const checkpoint of DRAFT_REOPEN_CHECKPOINTS) {
    state.checkpoints[checkpoint] = "OPEN";
  }
  if (state.pendingCheckpoint) {
    state.checkpoints[state.pendingCheckpoint] = "OPEN";
    state.pendingCheckpoint = null;
  }
  state.stage = "W2";
  state.documentStatus = "DRAFT";
  pushEvent(
    state,
    {
      type: "DRAFT_REOPENED",
      fromStage,
      toStage: "W2",
      reason: reason.normalize("NFKC").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500).padEnd(3, ".")
    },
    at
  );
  return validateProcessPleadingState(state);
}

/** Steps closed as not applicable whose condition is met now open again, with the closed ones after the first. */
export function reopenNotApplicableProcessCheckpoints(
  input: ProcessPleadingState,
  due: readonly ProcessPleadingCheckpoint[],
  reason: string,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state = validateProcessPleadingState(input);
  const first = Math.min(...due.map((checkpoint) => PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint)));
  if (!due.length || state.stage === "CG_ACCEPTANCE" || state.stage === "FINAL" || due.some((checkpoint) => state.checkpoints[checkpoint] !== "NA")) {
    throw new Error("PROCESS_PLEADING_REOPEN_INVALID");
  }
  for (const checkpoint of due) state.checkpoints[checkpoint] = "CLOSED";
  return reopenProcessPleadingFrom(state, PROCESS_PLEADING_CHECKPOINTS[first]!, reason, at);
}

/**
 * The user's correction of a closed step of the pleading (workflow-revision.ts): it and every later
 * step open again (not-applicable steps stay so), the document goes back to DRAFT (CP-GATE §7.2).
 */
export function reopenProcessPleadingFrom(
  input: ProcessPleadingState,
  checkpoint: ProcessPleadingCheckpoint,
  reason: string,
  at = new Date().toISOString()
): ProcessPleadingState {
  const state = validateProcessPleadingState(input);
  if (state.stage === "CG_ACCEPTANCE" || !["CLOSED", "PENDING_CONFIRMATION"].includes(state.checkpoints[checkpoint])) {
    throw new Error("PROCESS_PLEADING_REOPEN_INVALID");
  }
  const fromStage = state.stage;
  const from = PROCESS_PLEADING_CHECKPOINTS.indexOf(checkpoint);
  for (const item of PROCESS_PLEADING_CHECKPOINTS.slice(from)) {
    if (state.checkpoints[item] !== "NA") state.checkpoints[item] = "OPEN";
  }
  state.pendingCheckpoint = null;
  state.stage = CHECKPOINT_STAGE[checkpoint];
  state.documentStatus = "DRAFT";
  pushEvent(
    state,
    {
      type: "DRAFT_REOPENED",
      fromStage,
      toStage: state.stage,
      checkpoint,
      reason: reason.normalize("NFKC").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 500).padEnd(3, ".")
    },
    at
  );
  return validateProcessPleadingState(state);
}
