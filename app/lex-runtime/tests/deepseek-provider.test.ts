import { describe, expect, it } from "vitest";
import { AI_SDK_MODEL_FACTORIES, smokeTestAiSdkFactories } from "../src/providers/ai-sdk-factories.js";
import { accountSessionBackendAllowed } from "../src/providers/ai-sdk-adapter.js";
import { DynamicModelCatalog } from "../src/providers/model-catalog.js";
import { StaticCredentialResolver, providerConfigurationStatus } from "../src/providers/credentials.js";

// DeepSeek (task 24): API key only, official AI SDK provider; no account client.
describe("DeepSeek provider", () => {
  it("builds a model through @ai-sdk/deepseek without a network call", async () => {
    const model = await AI_SDK_MODEL_FACTORIES.deepseek.createModel({ apiKey: "test", model: "deepseek-flash" });
    expect(String((model as { provider?: string }).provider)).toMatch(/^deepseek/);
    const smoke = await smokeTestAiSdkFactories();
    expect(smoke.find((row) => row.provider === "deepseek")?.pass).toBe(true);
  });

  it("never uses the account path", () => {
    expect(accountSessionBackendAllowed("deepseek")).toBe(false);
    expect(accountSessionBackendAllowed("anthropic")).toBe(true);
  });

  it("reports its key like the other providers", async () => {
    const status = await providerConfigurationStatus(new StaticCredentialResolver({ deepseek: "k" }));
    expect(status.find((row) => row.provider === "deepseek")?.configured).toBe(true);
  });

  it("lists the models of GET /models with a 1M window, images only on flash", async () => {
    const fetcher = (async (url: string) => {
      expect(url).toBe("https://api.deepseek.com/models");
      return new Response(JSON.stringify({ object: "list", data: [{ id: "deepseek-flash", object: "model", owned_by: "deepseek" }, { id: "deepseek-v4-pro", object: "model", owned_by: "deepseek" }] }), { status: 200 });
    }) as typeof fetch;
    const catalog = new DynamicModelCatalog(new StaticCredentialResolver({ deepseek: "k" }), fetcher);
    const models = await catalog.listAll("deepseek");
    expect(models.map((m) => [m.id, m.contextWindow, m.inputModalities])).toEqual([
      ["deepseek-flash", 1_000_000, ["text", "image"]],
      ["deepseek-v4-pro", 1_000_000, ["text"]]
    ]);
  });
});
