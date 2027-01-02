import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseClaudeModels } from "../src/providers/account-session.js";

// Anthropic's terms: a Claude account is used by Anthropic's own client; an application may not send its token itself.
it("no request of the application carries the Claude account's token", () => {
  const source = readFileSync(new URL("../src/providers/account-session.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/https:\/\/api\.anthropic\.com/u);
  // The token's uses: kept, handed to the client's own environment, asked whether it is there.
  expect(source.match(/currentAnthropicOAuthToken\(\)/gu)).toHaveLength(3);
});

it("reads the model list from the client's answer", () => {
  const models = [
    { value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)" },
    { value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus 5.6" },
    { value: "claude-sonnet-5-5[1m]", displayName: "Claude Sonnet 5.5" },
    { value: "claude-sonnet-5-5", resolvedModel: "claude-sonnet-5-5", displayName: "Sonnet 5.5" },
    { value: "inny", displayName: "Inny" },
    null
  ];
  const stdout = ['{"type":"active_goal"}', "nie json", JSON.stringify({ type: "control_response", response: { response: { models } } })].join("\n");
  expect(parseClaudeModels(stdout)).toEqual([
    { id: "claude-opus-5-6", label: "Claude Opus 5.6" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }
  ]);
  expect(parseClaudeModels("")).toEqual([]);
});
