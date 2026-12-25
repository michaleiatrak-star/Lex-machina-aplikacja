import { describe, expect, it } from "vitest";
import type { SessionExecutionResponse } from "./api.js";
import { autoAdvanceDecision, autoAdvanceNote, pleadingDecision, storedPleadingDecision } from "./features/chat/workflow-auto-advance.js";

const ORDER = ["CP-1a", "CP-1b", "CP-1c-skan", "CP-PD", "CP-FSL-D", "CP-1c-macierz", "CP-1c-lancuch", "CP-1d-anomalie", "CP-1d", "CP-W1", "CP-PRE-W2", "CP-ATAK", "CP-PODMIOT", "CP-QUALITY", "CP-AUDYT", "CP-PEER"];

function waitingAt(pending: string, closed: string[]): SessionExecutionResponse {
  return {
    status: "DRAFT_PRESENTABLE",
    answer: "Do decyzji: czy zatwierdza Pan strukturę?\n\n[CZEKAM NA ODPOWIEDŹ]",
    waitingForUser: true,
    processWorkflow: { mode: "AUTO", stage: "W1", documentStatus: "DRAFT", pendingCheckpoint: pending, checkpoints: Object.fromEntries(ORDER.map((cp) => [cp, closed.includes(cp) ? "CLOSED" : "OPEN"])) },
    processAuto: { stopped: "WAITING_FOR_USER", limitReached: false }
  } as unknown as SessionExecutionResponse;
}

describe("court pleading waiting for the user's decision (2026-11-25)", () => {
  it("names the step and the steps left to the file", () => {
    expect(pleadingDecision(waitingAt("CP-1b", ["CP-1a"]))).toEqual({ checkpoint: "CP-1b", closed: 1, remaining: 15, total: 16 });
  });

  it("tells the lawyer what to do, without step codes", () => {
    const result = waitingAt("CP-1b", ["CP-1a"]);
    const note = autoAdvanceNote(result, autoAdvanceDecision(result, 0, 1), true);
    expect(note).toContain("potrzebna Twoja decyzja — Wybór strategii");
    expect(note).toContain("„Zatwierdzam, przygotuj pismo”");
    expect(note).toContain("do pliku .docx zostało 15 z 16 kroków.");
    expect(note).not.toContain("CP-1b");
  });

  it("offers nothing once the pleading is final", () => {
    const result = waitingAt("CP-PEER", ORDER);
    (result.processWorkflow as { stage: string }).stage = "FINAL";
    expect(pleadingDecision(result)).toBeNull();
  });

  it("comes back for a thread opened again, only where it was left unanswered (2026-12-25)", () => {
    const result = waitingAt("CP-1b", ["CP-1a"]);
    const state = result.processWorkflow as never;
    const note = { role: "system", content: autoAdvanceNote(result, autoAdvanceDecision(result, 0, 1), true)! };
    const thread = [{ role: "user", content: "Przygotuj pozew" }, { role: "assistant", content: "Propozycja" }, note];
    expect(storedPleadingDecision(state, thread)).toEqual(pleadingDecision(result));
    expect(storedPleadingDecision(state, [...thread, { role: "user", content: "Zatwierdzam" }])).toBeNull();
    expect(storedPleadingDecision(state, thread.slice(0, 2))).toBeNull();
    expect(storedPleadingDecision(null, thread)).toBeNull();
  });
});
