import { afterEach, describe, expect, it, vi } from "vitest";
import { accountEnvironment, claudeCachedInput, claudeCacheTtl, claudeConversationTtl, claudeTtlEnvironment, conversationAnswered, resetCaseSections } from "../src/providers/account-session.js";

const STABLE = `${"Zasady. ".repeat(900)}\n\n[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nUmowa nr 1\n[/LOCAL_DOCUMENT_CONTEXT]`;
const mark = () => /"cache_control":(\{[^}]*\})/u.exec(claudeCachedInput("Pytanie", [], STABLE).stdin)![1];
afterEach(() => { vi.unstubAllEnvs(); resetCaseSections(); });

describe("how long the account's Claude keeps the read text (2026-12-25: writes for an hour were 70% of a pleading's cost)", () => {
  it("five minutes for the client and the application's mark alike", () => {
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "");
    vi.stubEnv("ENABLE_PROMPT_CACHING_1H", "1");
    const env = accountEnvironment("anthropic");
    expect([claudeCacheTtl(), env.CLAUDE_CODE_PROMPT_CACHE_TTL, env.FORCE_PROMPT_CACHING_5M, env.ENABLE_PROMPT_CACHING_1H]).toEqual(["5m", "5m", "1", undefined]);
    expect(JSON.parse(mark()!)).toEqual({ type: "ephemeral", ttl: "5m" });
  });
  it("an hour again when set, in both places", () => {
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "1h");
    vi.stubEnv("FORCE_PROMPT_CACHING_5M", "1");
    const env = accountEnvironment("anthropic");
    expect([env.CLAUDE_CODE_PROMPT_CACHE_TTL, env.FORCE_PROMPT_CACHING_5M]).toEqual(["1h", undefined]);
    expect(JSON.parse(mark()!).ttl).toBe("1h");
  });
  it("the text sent to the model does not depend on it", () => {
    const five = claudeCachedInput("Pytanie", [], STABLE);
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "1h");
    const hour = claudeCachedInput("Pytanie", [], STABLE);
    expect(five.system).toBe(hour.system);
    expect(five.stdin.replaceAll('"ttl":"5m"', "")).toBe(hour.stdin.replaceAll('"ttl":"1h"', ""));
  });
  it("an hour for long work from its first message, for another conversation from its first return after a pause", () => {
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "");
    const start = 1_000_000;
    const minute = 60_000;
    expect(claudeConversationTtl("ttl-pleading", true, start)).toBe("1h");
    // Its later calls without the sign (a reviewer, a repair) keep the hour.
    expect(claudeConversationTtl("ttl-pleading", false, start + minute)).toBe("1h");
    expect(claudeConversationTtl("ttl-letter", false, start)).toBe("5m");
    conversationAnswered("ttl-letter", start + minute);
    expect(claudeConversationTtl("ttl-letter", false, start + 2 * minute)).toBe("5m");
    conversationAnswered("ttl-letter", start + 3 * minute);
    expect(claudeConversationTtl("ttl-letter", false, start + 10 * minute)).toBe("1h");
    conversationAnswered("ttl-letter", start + 11 * minute);
    expect(claudeConversationTtl("ttl-letter", false, start + 12 * minute)).toBe("1h");
    expect(claudeConversationTtl(undefined, true, start)).toBe("5m");
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "5m");
    expect(claudeConversationTtl("ttl-other", true, start)).toBe("5m");
  });
  it("the client's marks and the application's agree", () => {
    vi.stubEnv("LEX_CLAUDE_CACHE_TTL", "");
    expect({ ...accountEnvironment("anthropic"), ...claudeTtlEnvironment("1h") }).toMatchObject({ CLAUDE_CODE_PROMPT_CACHE_TTL: "1h", FORCE_PROMPT_CACHING_5M: undefined });
    expect(claudeTtlEnvironment("5m")).toEqual({});
    expect(JSON.parse(/"cache_control":(\{[^}]*\})/u.exec(claudeCachedInput("Pytanie", [], STABLE, undefined, "1h").stdin)![1]!).ttl).toBe("1h");
  });
});
