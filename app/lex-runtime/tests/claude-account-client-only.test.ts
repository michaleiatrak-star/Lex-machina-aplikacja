import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Anthropic's terms: a Claude account is used by Anthropic's own client; an application may not send its token itself.
it("no request of the application carries the Claude account's token", () => {
  const source = readFileSync(new URL("../src/providers/account-session.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/https:\/\/api\.anthropic\.com/u);
  // The token's uses: kept, handed to the client's own environment, asked whether it is there.
  expect(source.match(/currentAnthropicOAuthToken\(\)/gu)).toHaveLength(3);
});
