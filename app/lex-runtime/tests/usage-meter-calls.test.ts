import { expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { meterUsage, modelCallRecords } from "../src/providers/usage-meter.js";

it("records each model call with its caller, time, prompt size and tokens", async () => {
  const providers = new ProviderRegistry();
  providers.register({ id: "sim", label: "sim", capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream() { return { fullText: "ok", usage: { inputTokens: 120, outputTokens: 7, cacheReadTokens: 100, cacheWriteTokens: 0 } }; } } as never);
  const gateway = new ProviderGateway(providers);
  const { usage } = await meterUsage(async () => {
    await gateway.stream("sim" as never, { model: "m", systemPrompt: "abcd", messages: [{ role: "user", content: "123456" }] } as never);
  });
  const [record] = modelCallRecords(usage);
  expect(usage.modelCalls).toBe(1);
  expect(record).toMatchObject({ model: "m", systemChars: 4, messageChars: 6, tools: 0, inputTokens: 120, cacheReadTokens: 100 });
  expect(record!.site).toMatch(/^usage-meter-calls\.test\.ts:\d+$/u);
  expect(record!.ms).toBeGreaterThanOrEqual(0);
});
