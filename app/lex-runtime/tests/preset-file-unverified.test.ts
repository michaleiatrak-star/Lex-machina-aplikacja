import { describe, expect, it } from "vitest";
import { LegalDocumentAstGenerator } from "../src/legal-document-ast-generator.js";
import { SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";

const TEXT = "Gniezno, dnia 26 grudnia 2026 r.\n\n**Sąd Okręgowy w Poznaniu**\nIX Wydział Gospodarczy\n\n# POZEW O ZAPŁATĘ\n\nWnoszę o zapłatę 100 zł na podstawie art. 627 KC.\n\nJan Nowak\nPrezes Zarządu\n\n**Załączniki:**\n1. Umowa.";

/** The stored pleading as a file; the statuses are those the session found in its references. */
async function file(statuses: string[], extra: Record<string, unknown> = {}) {
  let modelCalls = 0;
  const sessions = {
    async execute(request: { presetAnswer?: string }) {
      if (request.presetAnswer === undefined) {
        modelCalls += 1;
        throw new Error("MODEL");
      }
      return {
        sessionId: "s", status: "DRAFT_PRESENTABLE", finalization: "DEGRADED", audit: { result: "BLOCKED", violations: ["blocked_event_present"] },
        answer: request.presetAnswer,
        blockedReferences: statuses.map((status) => ({ claim: `art. 627 KC (${status})`, kind: "statute", line: 1, status })),
        [SESSION_EXECUTION_INTERNAL]: { verificationRecords: [], auditEvents: [] },
        ...extra
      };
    }
  };
  const result = await new LegalDocumentAstGenerator(sessions as never).generate({
    query: "Przygotuj plik", provider: "account", model: "account/anthropic/default", primarySkill: "pisma-procesowe-v3", mode: "PRAWNIK",
    documentType: "pleading", styleProfile: "lex-office-tnr-v1", processRenderOnly: { stage: "FINAL" }, acceptUnverified: true,
    sourceText: { label: "projekt", text: TEXT }, aliases: { entries: [] }
  } as never).catch((error: Error) => error);
  return { result, modelCalls };
}

describe("a stored pleading is laid out by the application, whatever its unverified references (live pleading 2026-12-26)", () => {
  it.each(["STATUS_CONTRADICTS_LEDGER", "STATUS_MIXED_WITH_APPLICATION", "CONFLICTING_STATUS"])("%s beside an unverified one: no model call, the reference named", async (status) => {
    const { result, modelCalls } = await file(["UNVERIFIED_MARKED", status]);
    expect(modelCalls).toBe(0);
    expect(JSON.stringify((result as { validationContext: unknown }).validationContext)).toContain(`art. 627 KC (${status})`);
  });

  it("only the case's own signatures or amounts are marked: no model call and no heading (live lawsuit 2027-01-01)", async () => {
    const { result, modelCalls } = await file([]);
    expect(modelCalls).toBe(0);
    expect((result as { validationContext: { acceptedUnverifiedSource?: { claims: string[] } } }).validationContext.acceptedUnverifiedSource?.claims).toEqual([]);
    const refused = { [SESSION_EXECUTION_INTERNAL]: { verificationRecords: [], auditEvents: [{ type: "gate", target: "OUTBOUND_LEAK_CHECK", status: "BLOCKED" }] } };
    expect((await file([], refused)).modelCalls).toBe(1);
  });

  it("an invented judgment or a missing audit step is not let through this way", async () => {
    expect((await file(["UNVERIFIED_MARKED", "FABRICATED"])).modelCalls).toBe(1);
    expect((await file(["STATUS_CONTRADICTS_LEDGER"], { audit: { result: "BLOCKED", missing: ["verification"], violations: [] } })).modelCalls).toBe(1);
  });
});
