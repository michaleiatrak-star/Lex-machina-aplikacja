import { describe, expect, it } from "vitest";
import type { SessionExecutionResponse } from "../../api.js";
import { AUTO_ADVANCE_MAX_STEPS, autoAdvanceDecision, autoAdvanceNote, closedStepsKey, workflowProgress, WAIT_FOR_USER_MARKER } from "./workflow-auto-advance.js";

const contract = (closed: string[], next: string | null, answer = "Moduł B wykonany.", status = "DRAFT_PRESENTABLE") =>
  ({
    status,
    answer,
    contractWorkflow: { caseId: "c", revision: 3, mode: "ANALYSIS", stage: "ANALYSIS", nextCheckpoint: next, closedCheckpoints: closed }
  }) as unknown as SessionExecutionResponse;

describe("automatic next step of a checkpoint workflow", () => {
  it("contract analysis: a closed step sends the next one, named", () => {
    const decision = autoAdvanceDecision(contract(["AU-F0", "AU-GAP", "AU-POV", "AU-ROUTE", "AU-A", "AU-B"], "AU-C"), 5, 3);
    expect(decision).toMatchObject({ advance: true, next: "AU-C", message: "Kontynuuj." });
    expect(decision.advance && decision.meta).toContain("AU-C — Moduł C: zgodność z prawem");
    expect(autoAdvanceNote(contract(["AU-B"], "AU-C"), decision)).toContain("Następny krok: AU-C");
  });

  it("stops when the step asks the user, did not close, was blocked, ended or hit the limit", () => {
    expect(autoAdvanceDecision(contract(["AU-F0"], "AU-GAP", `Podaj datę zawarcia.\n${WAIT_FOR_USER_MARKER}`), 0, 0)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
    expect(autoAdvanceDecision(contract(["AU-F0"], "AU-GAP"), 1, 1)).toEqual({ advance: false, reason: "NO_PROGRESS" });
    expect(autoAdvanceDecision(contract(["AU-F0"], "AU-GAP", "", "BLOCKED"), 0, 1)).toEqual({ advance: false, reason: "BLOCKED" });
    expect(autoAdvanceDecision(contract(["AU-DISC"], null), 15, 1)).toEqual({ advance: false, reason: "COMPLETE" });
    expect(autoAdvanceDecision(contract(["AU-F0", "AU-GAP"], "AU-POV"), 1, AUTO_ADVANCE_MAX_STEPS)).toEqual({ advance: false, reason: "LIMIT" });
    expect(autoAdvanceDecision({ status: "DRAFT_PRESENTABLE", answer: "x" } as SessionExecutionResponse, null, 0)).toEqual({ advance: false, reason: "NO_WORKFLOW" });
  });

  it("another workflow of the case and a step opened again count their own steps", () => {
    const witness = { status: "DRAFT_PRESENTABLE", answer: "Krok wykonany.", orderedCaseWorkflow: { workflowId: "WITNESS_QUESTIONING_V1", closedCheckpoints: ["PRE-W1a-SD-VER"], nextCheckpoint: "PRE-W1a.4-RZ-SHOW" } } as unknown as SessionExecutionResponse;
    const chronology = { status: "DRAFT_PRESENTABLE", answer: "Raport.", chronologyWorkflow: { closedCheckpoints: ["a", "b", "c", "d", "e", "f"], nextCheckpoint: null } } as unknown as SessionExecutionResponse;
    expect(closedStepsKey("c", workflowProgress(witness))).not.toBe(closedStepsKey("c", workflowProgress(chronology)));
    const revised = (closed: string[], next: string) => ({ ...contract(closed, next), workflowRevision: { workflow: "CONTRACT_ANALYSIS_V1", checkpoint: "AU-B", label: "Moduł B", reopened: [] } }) as SessionExecutionResponse;
    expect(autoAdvanceDecision(revised(["AU-A", "AU-B"], "AU-C"), 2, 0)).toMatchObject({ advance: true, next: "AU-C" });
    expect(autoAdvanceDecision(revised(["AU-A", "AU-B"], "AU-C"), 6, 0)).toMatchObject({ advance: true, next: "AU-C" });
    expect(autoAdvanceDecision(revised(["AU-A"], "AU-B"), 6, 0)).toEqual({ advance: false, reason: "NO_PROGRESS" });
  });

  it("process pleading AUTO: after the server's batch reached its limit", () => {
    const checkpoints = { "CP-1a": "CLOSED", "CP-1b": "NA", "CP-1c-skan": "OPEN" };
    const pleading = (stopped: string, mode = "AUTO") =>
      ({
        status: "DRAFT_PRESENTABLE",
        answer: "Kroki wykonane.",
        processAuto: { maxSteps: 4, stopped, limitReached: stopped === "LIMIT_REACHED", steps: [] },
        processWorkflow: { caseId: "c", mode, revision: 4, stage: "W1", documentStatus: "DRAFT", pendingCheckpoint: null, checkpoints }
      }) as unknown as SessionExecutionResponse;
    expect(autoAdvanceDecision(pleading("LIMIT_REACHED"), 0, 0)).toMatchObject({ advance: true, next: "CP-1c-skan" });
    expect(autoAdvanceDecision(pleading("WAITING_FOR_USER"), 0, 0)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
  });

  it("process pleading CHECKPOINT: the chat confirms an informational step, waits at a decision step or a question", () => {
    const view = (pendingCheckpoint: string | null, checkpoints: Record<string, string>, waitingForUser = false) =>
      ({
        status: "DRAFT_PRESENTABLE",
        answer: "Raport CP. [CZEKAM NA ODPOWIEDŹ]",
        waitingForUser,
        processWorkflow: { caseId: "c", mode: "CHECKPOINT", revision: 4, stage: "W1", documentStatus: "DRAFT", pendingCheckpoint, checkpoints }
      }) as unknown as SessionExecutionResponse;
    expect(autoAdvanceDecision(view("CP-1a", { "CP-1a": "PENDING_CONFIRMATION", "CP-1b": "OPEN" }), null, 0)).toMatchObject({ advance: true, next: "CP-1a", message: "tak" });
    const confirm = view("CP-1a", { "CP-1a": "PENDING_CONFIRMATION", "CP-1b": "OPEN" });
    const note = autoAdvanceNote(confirm, autoAdvanceDecision(confirm, null, 0));
    expect(note).toContain("Potwierdzam krok");
    expect(note).not.toContain("Następny krok");
    expect(autoAdvanceDecision(view("CP-1a", { "CP-1a": "PENDING_CONFIRMATION" }, true), null, 0)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
    expect(autoAdvanceDecision(view("CP-1b", { "CP-1a": "CLOSED", "CP-1b": "PENDING_CONFIRMATION" }), 1, 1)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
    expect(autoAdvanceDecision(view(null, { "CP-1a": "CLOSED", "CP-1b": "OPEN" }), 1, 1)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
  });

  it("recenzja zatrzymana przez recenzenta czeka na dane użytkownika, nie rusza drugi raz sama (2026-12-25)", () => {
    const review = (draftWritten?: { version: number; checkpoint: string }) =>
      ({
        status: "DRAFT_PRESENTABLE",
        answer: "Recenzja: PEER-STOP.",
        processWorkflow: { caseId: "c", mode: "CHECKPOINT", revision: 9, stage: "W3", documentStatus: "DRAFT", pendingCheckpoint: null, checkpoints: { "CP-AUDYT": "CLOSED", "CP-PEER": "OPEN" }, ...(draftWritten ? { draftWritten } : {}) }
      }) as unknown as SessionExecutionResponse;
    const stopped = review({ version: 5, checkpoint: "CP-PEER" });
    const decision = autoAdvanceDecision(stopped, 0, 1);
    expect(decision).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
    expect(autoAdvanceNote(stopped, decision)).toContain("Podaj brakujące dane");
    expect(autoAdvanceDecision(review({ version: 4, checkpoint: "CP-AUDYT" }), 0, 1)).toMatchObject({ advance: true, next: "CP-PEER" });
  });

  it("plan partii dowodów: poniżej 30 plików idzie dalej sam, od 30 czeka na zgodę", () => {
    const plan = (awaitsDecision: boolean) =>
      ({ status: "DRAFT_PRESENTABLE", answer: "Plan partii.", processWorkflow: { caseId: "c", mode: "CHECKPOINT", revision: 4, stage: "W1", documentStatus: "DRAFT", pendingCheckpoint: "CP-PD", awaitsDecision, checkpoints: { "CP-1a": "CLOSED", "CP-PD": "PENDING_CONFIRMATION", "CP-W1": "OPEN" } } }) as unknown as SessionExecutionResponse;
    expect(autoAdvanceDecision(plan(false), 0, 0).advance).toBe(true);
    expect(autoAdvanceDecision(plan(true), 0, 0)).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
  });

  it("świadkowie: po pytaniach czeka na zamówienie, nie robi próby i segregatora sam", () => {
    const witness = { status: "DRAFT_PRESENTABLE", answer: "Pytania.", orderedCaseWorkflow: { workflowId: "WITNESS_QUESTIONING_V1", closedCheckpoints: ["W3-QUESTIONS"], nextCheckpoint: "W4-REHEARSAL", awaitsDecision: true } } as unknown as SessionExecutionResponse;
    const decision = autoAdvanceDecision(witness, 0, 0);
    expect(decision).toEqual({ advance: false, reason: "WAITING_FOR_USER" });
    expect(autoAdvanceNote(witness, decision)).toContain("Na życzenie przygotuję też");
  });
});
