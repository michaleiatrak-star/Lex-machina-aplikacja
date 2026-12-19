import { describe, expect, it } from "vitest";
import { knownContextWindow } from "../src/providers/model-catalog.js";
import { newestModelFamilies } from "../src/providers/model-families.js";
import { CODEX_ACCOUNT_CONTEXT_WINDOW, codexToolArgs, geminiToolSettings } from "../src/providers/account-session.js";
import { HOSTED_CONTEXT_TOKENS } from "../src/context-orchestrator.js";

describe("0.2.101: current context windows, API and account session", () => {
  it("reads the documented windows of GPT-6, Grok 4.5+, Gemini 3 and DeepSeek V4", () => {
    expect(knownContextWindow("openai", "gpt-6.2-sol")).toBe(1_050_000);
    expect(knownContextWindow("openai", "account/openai/gpt-6.3-astra")).toBe(872_000);
    expect(knownContextWindow("xai", "grok-4.7")).toBe(500_000);
    expect(knownContextWindow("xai", "account/xai/grok-4.7")).toBe(256_000);
    expect(knownContextWindow("google", "gemini-3.1-pro")).toBe(1_048_576);
    expect(knownContextWindow("deepseek", "deepseek-flash")).toBe(1_000_000);
    expect(knownContextWindow("xai", "grok-3")).toBeUndefined();
    expect(HOSTED_CONTEXT_TOKENS.anthropic).toBe(1_000_000);
    expect(HOSTED_CONTEXT_TOKENS.deepseek).toBe(1_000_000);
  });

  it("raises the Codex window and Gemini compression, turns off Codex 0.179 host features", () => {
    const args = codexToolArgs("/w", "/w/o.txt", "gpt-6.2-sol", { command: "node", args: ["x.js"], env: {} });
    expect(args).toContain(`model_context_window=${CODEX_ACCOUNT_CONTEXT_WINDOW}`);
    for (const feature of ["browser_use", "computer_use", "in_app_browser", "hooks", "worktrees"]) {
      expect(args[args.indexOf(feature) - 1]).toBe("--disable");
    }
    expect(args).not.toContain("include_apply_patch_tool=false");
    expect(JSON.parse(geminiToolSettings({ command: "node", args: [], env: {} })).model.compressionThreshold).toBe(0.9);
  });

  it("keeps the GPT-6 main line in the account choice", () => {
    const at = (id: string) => ({ provider: "openai" as const, id, displayName: id, selectable: true });
    const ids = newestModelFamilies([at("gpt-6.3-astra"), at("gpt-6.2-sol"), at("gpt-6-luna"), at("gpt-6.2-mini")]).map((m) => m.id);
    expect(ids).toContain("gpt-6.3-astra");
    expect(ids).not.toContain("gpt-6.2-mini");
  });
});
