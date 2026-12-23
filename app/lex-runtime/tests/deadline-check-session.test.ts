import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SESSION_EXECUTION_INTERNAL, SafeSessionExecutor } from "../src/session-executor.js";

// Live test 2026-12-23: a connected model ended a two-week term one day late and the answer
// passed every gate. The whole turn: found, given back or marked, and written to the audit.
const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const answer = (day: number) => `Termin wynosi dwa tygodnie od doręczenia. Wyrok doręczono 2 grudnia 2026 r., więc termin upływa ${day} grudnia 2026 r.`;

async function run(corrected: number) {
  const calls: ProviderStreamParams[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "deadline",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received) {
      calls.push(received);
      return { fullText: /KONTROLA/u.test(String(received.messages.at(-1)?.content)) ? answer(corrected) : answer(17) };
    }
  });
  const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
    query: "Wyrok z uzasadnieniem doręczono 2 grudnia 2026 r. Kiedy upływa termin na apelację w sprawie cywilnej?",
    provider: "openai",
    model: "account/openai/default",
    primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
    modelSelectsSkills: true,
    mode: "LAIK"
  } as never);
  const gate = (result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? []).find((event) => event.target === "CITATION_IDENTITY");
  return { result, calls, gate };
}

describe("a deadline ended on the wrong day, in a turn", () => {
  it("never reaches the user unmarked", async () => {
    const { result, gate } = await run(17);
    expect(result.answer).toContain("17 grudnia 2026 r. ⚠️ [BŁĘDNIE POLICZONY TERMIN: powinno być 16 grudnia 2026 r. (środa)]");
    expect(gate?.status).toBe("DEGRADED");
    expect(JSON.stringify(gate)).toContain("2026-12-16");
  }, 60_000);

  it("a corrected answer carries no warning", async () => {
    const { result, calls } = await run(16);
    expect(calls.some((call) => String(call.messages.at(-1)?.content).includes("2026-12-16") || String(call.messages.at(-1)?.content).includes("16 grudnia 2026"))).toBe(true);
    expect(result.answer).toContain("termin upływa 16 grudnia 2026 r.");
    expect(result.answer).not.toContain("BŁĘDNIE POLICZONY TERMIN");
  }, 60_000);
});
