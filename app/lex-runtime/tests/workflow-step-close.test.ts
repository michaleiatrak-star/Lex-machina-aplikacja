import { describe, expect, it } from "vitest";
import { SESSION_EXECUTION_INTERNAL, CRIMINAL_QUALIFIER_GAP_WARNING, type SessionExecutionResponse } from "../src/session-executor.js";
import { holdingAuditSteps, saveAfterAnswerFailure, STEP_NOTICES, workflowStepVerdict } from "../src/workflow-step-close.js";
import { buildWorkflowAuditArtifact, parseWorkflowAuditArtifact } from "../src/workflow-audit-artifact.js";
import { runBoundedProcessAutoSequence } from "../src/process-pleading-auto-runner.js";
import { acceptProcessPleadingStart, createProcessPleadingState } from "../src/process-pleading-state.js";
import { warningDraftSession } from "../src/legal-document-ast-generator.js";
import { emptyModelAnswer, missingWorkflowState } from "../src/http/app.js";
import { LexExecutionError } from "../src/execution-engine.js";

const CASE_ID = "case_" + "b".repeat(32);

const autoState = () => acceptProcessPleadingStart(createProcessPleadingState(CASE_ID, "AUTO", "2026-12-16T09:00:00.000Z"), "2026-12-16T09:00:01.000Z");

type Event = { target: string; status: "OK" | "DEGRADED" | "BLOCKED"; type?: string; detail?: Record<string, unknown> };

function step(
  overrides: Partial<SessionExecutionResponse> = {},
  events: Event[] = [],
  workflowResult: "PASS" | "BLOCKED" = "PASS"
): SessionExecutionResponse {
  const all = [
    { target: "session", status: "OK", type: "session_started" },
    ...events.map((event) => ({ type: "tool_decision", ...event })),
    { target: "session", status: "OK", type: "session_closed" }
  ].map((event, index) => ({ sequence: index + 1, timestamp: "2026-12-16T10:00:00.000Z", ...event }));
  const result = {
    sessionId: "session-step",
    status: "DRAFT_PRESENTABLE",
    provider: "openai",
    model: "gpt-test",
    primarySkill: "analiza-sadowa-v6",
    answer: "wynik etapu",
    finalization: "PASS",
    blockedReferences: [],
    verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
    evidence: [],
    audit: { result: events.some((event) => event.status === "BLOCKED") ? "BLOCKED" : "PASS", eventCount: all.length, closed: true },
    workflow: { id: "COURT_ANALYSIS_V1", result: workflowResult, requiredResources: [], missingResources: [] },
    ...overrides
  } as SessionExecutionResponse;
  Object.defineProperty(result, SESSION_EXECUTION_INTERNAL, { value: { verificationRecords: [], auditEvents: all }, enumerable: false });
  return result;
}

describe("FALA 2 item 7: a refused step closes the workflow step as a draft; privacy and path refusals hold it", () => {
  it("TOOL_CALL_BUDGET closes with a warning in words (before: checkpointHeld, the workflow looped)", () => {
    const verdict = workflowStepVerdict(step({}, [{ target: "TOOL_CALL_BUDGET", status: "BLOCKED", type: "gate" }], "BLOCKED"), "COURT_ANALYSIS_V1", false);
    expect(verdict).toMatchObject({ close: true, draft: true, held: [] });
    expect(verdict.warnings).toEqual(["osiągnięto limit wywołań narzędzi w tej odpowiedzi"]);
    expect(STEP_NOTICES.closedAsDraft("Analiza sądowa", "SD-1", verdict.warnings)).toMatch(/^Etap SD-1 \(„Analiza sądowa”\) zamknięto jako wersję roboczą, z ostrzeżeniem: osiągnięto limit/);
  });

  it("a privacy policy refusal, a path escape and the chat privacy gate keep the step open", () => {
    for (const event of [
      { target: "federated-legal:saos", status: "BLOCKED" as const },
      { target: "read_legal_resource:../../etc/passwd", status: "BLOCKED" as const, detail: { error: "INVALID_RESOURCE_PREFIX" } },
      { target: "local-document:doc_1", status: "BLOCKED" as const, detail: { error: "DOCUMENT_NOT_REVIEWED" } },
      { target: "G39I_CHAT_PRIVACY", status: "BLOCKED" as const, type: "gate" }
    ]) {
      const verdict = workflowStepVerdict(step({}, [event]), "COURT_ANALYSIS_V1", false);
      expect(verdict.close, event.target).toBe(false);
      expect(verdict.held, event.target).toEqual([event.target]);
    }
  });

  it("an official page asked for with the page reader does not hold the step; a refusal over case data does", () => {
    const refused = (error: string) => [{ target: "federated-legal", status: "BLOCKED" as const, detail: { error } }];
    expect(holdingAuditSteps(step({}, refused("AUX_SOURCE_REQUIRES_R2B_R3")))).toEqual([]);
    expect(holdingAuditSteps(step({}, refused("AUX_SOURCE_CASE_DATA_FORBIDDEN")))).toEqual(["federated-legal"]);
  });

  it("a refused lookup neither holds nor warns (its provision is marked in the answer)", () => {
    expect(holdingAuditSteps(step({}, [{ target: "verify_legal_reference", status: "BLOCKED" }]))).toEqual([]);
  });

  it("the previous rule (all PASS or a marked draft) closes as before, with no notice", () => {
    expect(workflowStepVerdict(step(), "COURT_ANALYSIS_V1", true)).toEqual({ close: true, draft: false, warnings: [], held: [] });
  });

  it("a step that asked the user, another workflow's answer or a blocked presentation stays open", () => {
    expect(workflowStepVerdict(step({ waitingForUser: true }), "COURT_ANALYSIS_V1", false).close).toBe(false);
    expect(workflowStepVerdict(step(), "CHRONOLOGY_V1", false).close).toBe(false);
    expect(workflowStepVerdict(step({ status: "BLOCKED" }), "COURT_ANALYSIS_V1", false).close).toBe(false);
  });
});

describe("FALA 2 item 8: a DEGRADED step closes as a draft; citations that failed their check keep it open", () => {
  it("DEGRADED finalization (unverified citations not marked) closes with a warning", () => {
    const verdict = workflowStepVerdict(step({ finalization: "DEGRADED", blockedReferences: [{ status: "UNVERIFIED_NOT_MARKED" }] as never }, [], "BLOCKED"), "COURT_ANALYSIS_V1", false);
    expect(verdict).toMatchObject({ close: true, draft: true });
    expect(verdict.warnings).toContain("nie wszystkie powołania potwierdzono w źródłach (miejsca oznaczone jako niezweryfikowane)");
  });

  it("finalization BLOCKED stays open with its reason", () => {
    expect(workflowStepVerdict(step({ finalization: "BLOCKED" }), "COURT_ANALYSIS_V1", false)).toMatchObject({ close: false, openReason: "CITATIONS_BLOCKED" });
  });

  it("the draft's audit artifact keeps the refused step and the missing resources, and reads back", () => {
    const result = step({ workflow: { id: "COURT_ANALYSIS_V1", result: "BLOCKED", requiredResources: ["a.md"], missingResources: ["a.md"] } } as never, [
      { target: "TOOL_CALL_BUDGET", status: "BLOCKED", type: "gate" }
    ]);
    expect(() => buildWorkflowAuditArtifact({ caseId: CASE_ID, workflowId: "COURT_ANALYSIS_V1", checkpoint: "SD-1", result })).toThrow("WORKFLOW_AUDIT_RESULT_NOT_PASS");
    const payload = buildWorkflowAuditArtifact({ caseId: CASE_ID, workflowId: "COURT_ANALYSIS_V1", checkpoint: "SD-1", result, draftStep: true, draftReason: "STEP_WARNINGS" });
    const parsed = parseWorkflowAuditArtifact(payload);
    expect(parsed.draftStep).toEqual({ reason: "STEP_WARNINGS" });
    expect(parsed.workflow.missingResources).toEqual(["a.md"]);
    expect(parsed.events.some((event) => event.status === "BLOCKED")).toBe(true);
  });

  it("an artifact with a BLOCKED event and no draftStep is still invalid", () => {
    const payload = JSON.parse(
      buildWorkflowAuditArtifact({ caseId: CASE_ID, workflowId: "COURT_ANALYSIS_V1", checkpoint: "SD-1", result: step({}, [{ target: "TOOL_CALL_BUDGET", status: "BLOCKED" }], "BLOCKED"), draftStep: true, draftReason: "STEP_WARNINGS" }).toString("utf8")
    ) as Record<string, unknown>;
    delete payload.draftStep;
    expect(() => parseWorkflowAuditArtifact(Buffer.from(JSON.stringify(payload)))).toThrow("WORKFLOW_AUDIT_ARTIFACT_INVALID");
  });
});

describe("FALA 2 item 9: a save failure after the answer keeps the answer", () => {
  it("names conflicts, the audit store and stale citations; integrity and access errors stay errors", () => {
    expect(saveAfterAnswerFailure(new Error("COURT_ANALYSIS_STATE_CONFLICT"))).toBe("COURT_ANALYSIS_STATE_CONFLICT");
    expect(saveAfterAnswerFailure(new Error("WORKFLOW_AUDIT_STORE_UNAVAILABLE"))).toBe("WORKFLOW_AUDIT_STORE_UNAVAILABLE");
    expect(saveAfterAnswerFailure(new Error("DOCUMENT_CITATION_SOURCE_CHANGED"))).toBe("DOCUMENT_CITATION_SOURCE_CHANGED");
    for (const kept of ["COURT_ANALYSIS_STATE_INVALID", "CASE_ACCESS_DENIED", "DOCUMENT_CITATION_REFRESH_AUTH_REQUIRED", "CHAT_PRIVACY_GATE_FAILED"]) {
      expect(saveAfterAnswerFailure(new Error(kept)), kept).toBeNull();
    }
    expect(STEP_NOTICES.notSaved("Chronologia sprawy", "CHRONOLOGY_STATE_CONFLICT")).toMatch(/^Uwaga: etap „Chronologia sprawy” nie został zapisany .* ponów etap/);
  });

  it("AUTO pleading: a conflict saving a later step keeps the answers so far (before: HTTP 409)", async () => {
    const initial = autoState();
    let calls = 0;
    const result = await runBoundedProcessAutoSequence<string>({
      initialState: initial,
      execute: async (permit) => ({ result: `odpowiedź ${permit.checkpoint}`, commit: true }),
      persist: async (_previous, next) => {
        calls += 1;
        if (calls === 2) throw new Error("PROCESS_PLEADING_STATE_CONFLICT");
        return next;
      }
    });
    expect(result.saveFailed).toBe("PROCESS_PLEADING_STATE_CONFLICT");
    expect(result.stopped).toBe("NODE_BLOCKED");
    expect(result.steps).toHaveLength(1);
    expect(result.blockedResult).toMatch(/^odpowiedź /);
  });

  it("AUTO pleading: any other save error stays an error", async () => {
    await expect(
      runBoundedProcessAutoSequence<string>({
        initialState: autoState(),
        execute: async () => ({ result: "x", commit: true }),
        persist: async () => {
          throw new Error("PROCESS_PLEADING_STATE_INVALID");
        }
      })
    ).rejects.toThrow("PROCESS_PLEADING_STATE_INVALID");
  });
});

describe("FALA 2 item 10: a structured answer over soft warnings is a draft; a corpus or citation block is not", () => {
  it("a draft with warnings, no privacy refusal and finalization PASS or DEGRADED", () => {
    expect(warningDraftSession(step({ draftWarnings: ["nie wszystkie materiały tego rodzaju pracy zostały wczytane"] }) as never)).toBe(true);
    expect(warningDraftSession(step() as never)).toBe(false);
    expect(warningDraftSession(step({ draftWarnings: ["x"], finalization: "BLOCKED" }) as never)).toBe(false);
    expect(warningDraftSession(step({ draftWarnings: ["x"], status: "BLOCKED" }) as never)).toBe(false);
    expect(warningDraftSession(step({ draftWarnings: ["x"] }, [{ target: "federated-legal:saos", status: "BLOCKED" }]) as never)).toBe(false);
    expect(warningDraftSession(step({ draftWarnings: ["x"], audit: { result: "BLOCKED", eventCount: 2, closed: true, missing: ["provider_end"] } }) as never)).toBe(false);
  });
});

describe("FALA 2 item 11: criminal qualifier, empty answer, state binding", () => {
  it("the criminal qualifier gap says the answer is incomplete and what to do", () => {
    for (const text of Object.values(CRIMINAL_QUALIFIER_GAP_WARNING)) {
      expect(text).toMatch(/^ODPOWIEDŹ NIEPEŁNA — .*kwalifikator/);
      expect(text).toMatch(/ponownie/);
    }
  });

  it("an empty model answer is told from other engine refusals", () => {
    expect(emptyModelAnswer(new LexExecutionError("Provider returned an empty answer.", "MODEL_SKILL_SELECTION", []))).toBe(true);
    expect(emptyModelAnswer(new LexExecutionError("The legal query is empty after skill selection metadata was removed.", "MODEL_SKILL_SELECTION", []))).toBe(false);
    expect(emptyModelAnswer(new Error("LOCAL_MODEL_EMPTY_ANSWER: twice"))).toBe(true);
  });

  it("only a missing persisted context goes the general way; a state bound to the wrong workflow stays refused", () => {
    expect(missingWorkflowState(new LexExecutionError("Persisted legal-guide session context is required.", "G39I_GUIDE_STATE_BINDING", []))).toBe(true);
    expect(missingWorkflowState(new LexExecutionError("Persisted ordered workflow context is required for this execution skill.", "G39I_ORDERED_CASE_STATE_BINDING", []))).toBe(true);
    expect(missingWorkflowState(new LexExecutionError("Legal-guide state was bound to a non-guide workflow.", "G39I_GUIDE_STATE_BINDING", []))).toBe(false);
  });
});
