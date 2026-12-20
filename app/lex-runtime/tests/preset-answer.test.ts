import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor, SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const MARKUP = "@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.\n@TYTUL: WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kwoty 1 000,00 zł.\n@PODPIS:\nJan Przykładowy";

// The stored draft rendered with no model: the session's gates run on the answer given, and the
// model is never called (user 2026-12-20: "docx całkiem bez modelu").
describe("a preset answer: the session without the model", () => {
  it("no provider call; the answer is the markup given; the audit records it", async () => {
    let calls = 0;
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "test",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream() {
        calls += 1;
        return { fullText: "nie powinno być wywołane" };
      }
    });
    const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      provider: "openai",
      model: "gpt-test",
      primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
      mode: "PRAWNIK",
      documentAstOutput: true,
      query: "Odwzoruj pismo.",
      presetAnswer: MARKUP
    } as never);
    expect(calls).toBe(0);
    expect(result.answer).toBe(MARKUP);
    expect(result.status).not.toBe("FAILED");
    const events = result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? [];
    expect(events.some((event) => JSON.stringify(event).includes("PRESET_ANSWER"))).toBe(true);
  }, 60_000);
});
