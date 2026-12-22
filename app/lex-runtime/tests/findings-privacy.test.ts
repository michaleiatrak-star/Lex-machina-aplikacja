import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const at = "2026-12-22T00:00:00.000Z";
const text = "Świadek Zbigniew Krzyżanowski, PESEL 44051401359, tel. 601 234 567. KONIECUSTALEN";

describe("wyniki wcześniejszych kroków idą do modelu bez danych osobowych", () => {
  it.each([
    ["świadkowie", "przesluchanie-swiadkow-v2-min90", { orderedCaseWorkflowContext: { workflowId: "WITNESS_QUESTIONING_V1", checkpoint: "W3-QUESTIONS", findings: { "W1-INTAKE": { text, at } } } }],
    ["świadkowie: ocena dowodów", "przesluchanie-swiadkow-v2-min90", { orderedCaseWorkflowContext: { workflowId: "WITNESS_QUESTIONING_V1", checkpoint: "W3-QUESTIONS", carried: [{ title: "ocena dowodów", text }] } }],
    ["analiza sądowa", "analiza-sadowa-v6", { courtWorkflowContext: { stage: "PASS_II_LAW", checkpoint: "PASS_II_SOURCES_VERIFIED", findings: { PASS_I_ISOLATION_CLEAN: { text, at } } } }],
    ["chronologia", "chronologia-sprawy-v1", { chronologyWorkflowContext: { stage: "EVENT_EXTRACTION", checkpoint: "EVENT_EXTRACTION_COMPLETE", findings: { DOCUMENT_INVENTORY_COMPLETE: { text, at } } } }]
  ])("%s", async (_name, skill, context) => {
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "sim",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Wynik kroku." };
      }
    });
    const verification = (() => ({ schemas: () => [], systemPromptAppendix: () => "", auditEvents: () => [], async runTools(list: Array<{ id: string }>) { return list.map((call) => ({ tool_use_id: call.id, content: "{}" })); } })) as never;
    await new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification).execute({
      query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: [skill], caseType: [skill] })}\nKontynuuj.`,
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-04-prawo-pracy-zus-swiadczenia",
      mode: "PRAWNIK",
      ...context
    } as never);
    const sent = JSON.stringify(calls);
    expect(sent).toContain("KONIECUSTALEN");
    // Names need the local recognizer (not configured here); numbers are found by rules.
    expect(sent).not.toContain("44051401359");
    expect(sent).not.toContain("601 234 567");
  }, 60_000);
});
