import { beforeEach, describe, expect, it } from "vitest";
import { codexFailureText, codexModelCandidates, normalizeCliFailure, noteCodexRefusedModel, resetCodexRefusedModels } from "../src/providers/account-session.js";

// Output of codex 0.179.0 on a free ChatGPT account, 2026-12-23.
const STDERR = "WARNING: proceeding, even though we could not create PATH aliases: Cannot create Codex helper binaries\nReading prompt from stdin...";
const events = (reason: string) => [
  '{"type":"thread.started","thread_id":"t"}',
  '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Model metadata for `gpt-6.2-sol` not found. Defaulting to fallback metadata","severity":"warning"}}',
  JSON.stringify({ type: "error", message: reason }),
  JSON.stringify({ type: "turn.failed", error: { message: reason } })
].join("\n");
const REFUSED = "The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account.";

describe("a model the ChatGPT plan refuses", () => {
  beforeEach(() => resetCodexRefusedModels());

  it("reads the reason from the event stream, not from a warning on stderr", () => {
    expect(codexFailureText(events(REFUSED))).toBe(REFUSED);
    expect(normalizeCliFailure("openai", { code: 1, stdout: events(REFUSED), stderr: STDERR } as never).message)
      .toMatch(/^ACCOUNT_SESSION_MODEL_UNSUPPORTED:openai:1:The 'gpt-6\.2-sol'/u);
  });

  it("a usage limit stays a limit though the stream also warns about model metadata", () => {
    expect(normalizeCliFailure("openai", { code: 1, stdout: events("You've hit your usage limit."), stderr: "" } as never).message)
      .toMatch(/^ACCOUNT_SESSION_CAPACITY:/u);
  });

  it("without events the stderr reason stays", () => {
    expect(normalizeCliFailure("openai", { code: 1, stdout: "", stderr: "HTTP 401 unauthorized" } as never).message).toMatch(/^ACCOUNT_SESSION_AUTH_EXPIRED:/u);
  });

  it("asks a refused model again only after an hour", () => {
    noteCodexRefusedModel("gpt-6.2-sol", 1_000);
    noteCodexRefusedModel("gpt-6.1-terra", 1_000);
    expect(codexModelCandidates("gpt-6.2-sol", 2_000)).toEqual(["gpt-6-luna"]);
    expect(codexModelCandidates("gpt-6.2-sol", 1_000 + 3_600_000)).toEqual(["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]);
    noteCodexRefusedModel("gpt-6-luna", 1_000);
    expect(codexModelCandidates("gpt-6.2-sol", 2_000)).toHaveLength(3);
  });
});
