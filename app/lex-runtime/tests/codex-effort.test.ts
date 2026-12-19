import { afterEach, describe, expect, it } from "vitest";
import { codexEffortArgs, codexEffortRejected, codexExecArgs, codexToolArgs, resetCodexEffortSupport } from "../src/providers/account-session.js";

// ChatGPT (Codex CLI) through the account gets the turn's effort as model_reasoning_effort
// (developers.openai.com/codex config), parity with Claude's --effort. No "max" in Codex: xhigh.
describe("codex model_reasoning_effort", () => {
  afterEach(() => resetCodexEffortSupport());

  it("both CLI forms carry the level; none without a level; max -> xhigh", () => {
    expect(codexExecArgs("/w", "/o", "gpt-5.5", ["-"], "medium")).toEqual(expect.arrayContaining(["--config", 'model_reasoning_effort="medium"']));
    const tools = codexToolArgs("/w", "/o", "gpt-5.5", { command: "node", args: [], env: {} }, false, "high");
    expect(tools).toEqual(expect.arrayContaining(['model_reasoning_effort="high"']));
    expect(tools).toContain('approval_policy="never"');
    expect(codexEffortArgs("max")).toEqual(["--config", 'model_reasoning_effort="xhigh"']);
    expect(codexExecArgs("/w", "/o", "gpt-5.5").join(" ")).not.toContain("model_reasoning_effort");
  });

  it("a rejection: the next calls go without it; other errors are not taken for it", () => {
    expect(codexEffortRejected(new Error("ACCOUNT_SESSION_TIMEOUT"))).toBe(false);
    expect(codexEffortRejected(new Error("unsupported value for reasoning.effort: 'xhigh'"))).toBe(true);
    expect(codexEffortArgs("high")).toEqual([]);
  });
});
