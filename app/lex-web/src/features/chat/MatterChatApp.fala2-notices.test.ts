import { describe, expect, it } from "vitest";
import { executionMessage, type ExtendedExecution } from "./MatterChatApp.js";

const base = {
  sessionId: "s1",
  status: "DRAFT_PRESENTABLE",
  provider: "openai",
  model: "gpt-test",
  primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
  finalization: "PASS",
  blockedReferences: [],
  verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
  evidence: [],
  audit: { result: "PASS", eventCount: 1, closed: true }
} as unknown as ExtendedExecution;

describe("notices instead of refusals (FALA 2)", () => {
  it("an empty model answer shows only the notice to send again, no verification banner", () => {
    const message = executionMessage({ ...base, finalization: "DEGRADED", emptyAnswer: true, answer: "Pusta odpowiedź: model nie zwrócił treści. Wyślij wiadomość ponownie; jeśli to się powtórzy, wybierz inny model." } as ExtendedExecution, "r");
    expect(message.content).toMatch(/^Pusta odpowiedź: model nie zwrócił treści/);
  });

  it("a step closed as a draft: the server's notice heads the answer, no 'step not closed' banner", () => {
    const answer = "Etap SD-1 („Analiza sądowa”) zamknięto jako wersję roboczą, z ostrzeżeniem: osiągnięto limit wywołań narzędzi w tej odpowiedzi.\n\nWynik etapu.";
    const message = executionMessage({ ...base, answer, workflowNotices: [answer.split("\n\n")[0]!] } as ExtendedExecution, "r");
    expect(message.content).toBe(answer);
  });
});
