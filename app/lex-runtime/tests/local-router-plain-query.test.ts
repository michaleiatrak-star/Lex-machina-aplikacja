import path from "node:path";
import { describe, expect, it } from "vitest";

// The local router reads the question as typed; a cloud router gets it pseudonymized (user 2026-12-12:
// "do pracy lokalnej anonimizacja jest wręcz zbędna").
describe("routing pass and pseudonymization", () => {
  it("a local/ router gets the plain question, a cloud router the pseudonymized one", async () => {
    const { ProviderGateway, ProviderRegistry } = await import("../src/providers/gateway.js");
    const { LexSkillRegistry } = await import("../src/registry.js");
    const { SafeSessionExecutor } = await import("../src/session-executor.js");
    const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
    registry.scan();
    const seen: Array<{ model: string; text: string }> = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "sim",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(request) {
        seen.push({ model: request.model, text: JSON.stringify(request.messages ?? request) });
        return { fullText: "nie JSON" };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers));
    const query = "Użytkownik: Mój pracodawca Jan Kowalski, PESEL 44051401359, zwolnił mnie bez wypowiedzenia. Co mogę zrobić?";
    const request = { query, provider: "openai", model: "account/openai/default", mode: "PRAWNIK" } as never;
    await executor.resolveAutoRouting(request, { provider: "openai", model: "local/bielik-11b-v3.2-q4km" }).catch(() => undefined);
    const local = seen.filter((item) => item.model.startsWith("local/"));
    expect(local.length).toBeGreaterThan(0);
    expect(local.every((item) => item.text.includes("44051401359"))).toBe(true);
    seen.length = 0;
    await executor.resolveAutoRouting(request, { provider: "openai", model: "gpt-cloud" }).catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((item) => item.text.includes("44051401359"))).toBe(false);
  }, 120_000);
});
