import { describe, expect, it } from "vitest";
import { firstStepsAccess, PROVIDER_GROUPS, preferredSourceForGroup, providerGroupOf, sourceForGroup } from "./primary-model-policy";

describe("one provider in the selectors, its connection chosen in settings", () => {
  it("one entry per provider (DeepSeek: API key only)", () => {
    expect(PROVIDER_GROUPS.map((item) => item.id)).toEqual(["openai", "anthropic", "xai", "google", "deepseek", "local"]);
    expect(sourceForGroup("deepseek", "account")).toBe("deepseek");
    expect(preferredSourceForGroup("deepseek", undefined, {})).toBe("deepseek");
    expect(providerGroupOf("anthropic-account")).toBe("anthropic");
    expect(providerGroupOf("anthropic")).toBe("anthropic");
    expect(sourceForGroup("google", "account")).toBe("google-account");
  });

  it("the remembered connection, else a connected account, else a saved key, else the account", () => {
    expect(preferredSourceForGroup("openai", "api", { accountConnected: true })).toBe("openai");
    expect(preferredSourceForGroup("openai", undefined, { accountConnected: true, apiConfigured: true })).toBe("openai-account");
    expect(preferredSourceForGroup("openai", undefined, { apiConfigured: true })).toBe("openai");
    expect(preferredSourceForGroup("openai", undefined, {})).toBe("openai-account");
    expect(preferredSourceForGroup("local", "api", {})).toBe("local");
  });
});


describe("first steps readiness", () => {
  const input = {
    loading: false, runtimeOnline: true, source: "anthropic-account" as const,
    modelId: "account/anthropic/default", modelSelectable: true,
    providerConfigured: false, accountAuthenticated: true, localModelReady: false,
  };
  it("only proceeds with an available, authenticated Claude model", () => {
    expect(firstStepsAccess(input)).toBe("configured");
    expect(firstStepsAccess({ ...input, accountAuthenticated: false })).toBe("missing");
    expect(firstStepsAccess({ ...input, modelId: "account/google/default" })).toBe("missing");
    expect(firstStepsAccess({ ...input, modelSelectable: false })).toBe("missing");
    expect(firstStepsAccess({ ...input, runtimeOnline: false })).toBe("missing");
    expect(firstStepsAccess({ ...input, loading: true })).toBe("checking");
  });
  it("does not present an unstarted local model as ready", () => {
    const local = { ...input, source: "local" as const, modelId: "local/bielik" };
    expect(firstStepsAccess(local)).toBe("missing");
    expect(firstStepsAccess({ ...local, localModelReady: true })).toBe("configured");
  });
  it("keeps the existing API route available only when configured", () => {
    const api = { ...input, source: "anthropic" as const, modelId: "claude-test" };
    expect(firstStepsAccess(api)).toBe("missing");
    expect(firstStepsAccess({ ...api, providerConfigured: true })).toBe("configured");
  });
});
