import { describe, expect, it } from "vitest";
import { limitText, usageText } from "./CaseUsageNote";

const usage = { inputTokens: 1_500_000, outputTokens: 300_000, cacheReadTokens: 750_000, cacheWriteTokens: 0, modelCalls: 9, unmeteredCalls: 0, turns: 3 };

describe("the case's usage and the account's limit", () => {
  it("total and the cached share; nothing without metered answers", () => {
    expect(usageText(usage).replace(/\u00a0/gu, " ")).toBe("Zużycie w tej sprawie: 1,8 mln tokenów (z pamięci podręcznej 50%)");
    expect(usageText({ ...usage, inputTokens: 0, outputTokens: 0 })).toBe("");
  });
  it("a near and a reached limit", () => {
    expect(limitText({ status: "allowed_warning", utilization: 0.91 })).toContain("91%");
    expect(limitText({ status: "rejected", resetsAt: "2026-12-24T18:30:00Z" })).toMatch(/wyczerpany\. Limit odnowi się: .*\d/u);
  });
});
