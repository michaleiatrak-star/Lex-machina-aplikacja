import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { accountLimit, limitIn, noteAccountLimit } from "../src/providers/account-limit.js";
import { meterUsage, reportUsage } from "../src/providers/usage-meter.js";
import { caseUsage, configureUsageLog, recordTurnUsage, usageCase, usageOwner, usageSummary } from "../src/usage-log.js";

const event = (info: object) => `{"type":"system"}\n${JSON.stringify({ type: "rate_limit_event", rate_limit_info: info })}\n{"type":"result"}`;

describe("the account's limit before a work starts", () => {
  it("reads the client's notice, a share or a percentage", () => {
    expect(limitIn(event({ status: "allowed_warning", utilization: 91, resetsAt: 1_798_140_600 }))).toEqual({ status: "allowed_warning", utilization: 0.91, resetsAt: new Date(1_798_140_600_000).toISOString() });
    expect(limitIn('{"type":"result","result":"\\"rate_limit_event\\""}')).toBeNull();
    expect(limitIn('{"type":"rate_limit_event","rate_li')).toBeNull();
  });
  it("said only when near, and until it renews", () => {
    noteAccountLimit("anthropic", event({ status: "allowed", utilization: 0.4 }));
    expect(accountLimit("anthropic")).toBeNull();
    noteAccountLimit("anthropic", event({ status: "allowed_warning", utilization: 0.9, resetsAt: 2_000 }));
    expect(accountLimit("anthropic", new Date(1_000_000))).toMatchObject({ utilization: 0.9 });
    expect(accountLimit("anthropic", new Date(3_000_000))).toBeNull();
  });
});

describe("usage of a case", () => {
  it("counts the turns of the case, a failed one too", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-case-usage-"));
    configureUsageLog(dir);
    const turn = (caseId: string, fails = false) => usageOwner.run("user_a", () => usageCase.run(caseId, async () => {
      const work = async () => {
        reportUsage({ inputTokens: 100, outputTokens: 10 });
        if (fails) throw new Error("STOPPED");
      };
      let writing: Promise<void> | undefined;
      const { usage } = await meterUsage(work, (spent) => { writing = recordTurnUsage("anthropic", "m", spent); }).catch(async () => { await writing; return { usage: null }; });
      if (usage) await recordTurnUsage("anthropic", "m", usage);
    }));
    await turn("case_1");
    await turn("case_1", true);
    await turn("case_2");
    expect(caseUsage("user_a", "case_1")).toMatchObject({ inputTokens: 200, outputTokens: 20, turns: 2 });
    expect(caseUsage("user_a", "case_3").turns).toBe(0);
    expect(usageSummary("user_a", 1)[0]!.total.inputTokens).toBe(300);
    configureUsageLog(null);
  });
});
