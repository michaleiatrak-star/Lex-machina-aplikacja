import { describe, expect, it } from "vitest";
import { cliRunDetail, uncachedClaudeCall } from "../src/providers/account-session.js";

describe("a small Claude call without the cache", () => {
  const judge = ["-p", "--output-format", "stream-json", "--system-prompt", "Oceń wyroki."];
  it("covers a check asked once, not a step with the case's stable part, tools or a long text", () => {
    expect(uncachedClaudeCall(judge, "x".repeat(10_000))).toBe(true);
    expect(uncachedClaudeCall(judge, "x".repeat(70_000))).toBe(false);
    expect(uncachedClaudeCall(["-p", "--system-prompt-file", "/tmp/s.txt"], "x")).toBe(false);
    expect(uncachedClaudeCall([...judge, "--mcp-config", "{}"], "x")).toBe(false);
    expect(uncachedClaudeCall(["auth", "status"], undefined)).toBe(false);
  });
  it("logs the cache by its lifetime, the model and the shares of the output", () => {
    const out = [
      JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "abc" }, { type: "text", text: "tekst" }, { type: "tool_use", input: { a: 1 } }] } }),
      JSON.stringify({ type: "result", usage: { cache_creation_input_tokens: 30, cache_creation: { ephemeral_5m_input_tokens: 10, ephemeral_1h_input_tokens: 20 } }, modelUsage: { "claude-x": {} } })
    ].join("\n");
    expect(cliRunDetail(out)).toEqual({ write5m: 10, write1h: 20, textChars: 5, thinkingChars: 3, toolChars: 7, models: ["claude-x"] });
  });
});
