import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { checkpointsReading } from "../src/process-checkpoint-contract.js";
import { moduleMap } from "../src/skill-module-map.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";
import { escalationOffer, reductionOffer } from "../src/skill-switch.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();

const verification = (() => ({
  schemas: () => [],
  systemPromptAppendix: () => "",
  auditEvents: () => [],
  async runTools(calls: Array<{ id: string }>) {
    return calls.map((call) => ({ tool_use_id: call.id, content: "{}" }));
  }
})) as never;

const ESCALATION = [
  "⚠ ESKALACJA DO pisma-procesowe-v3",
  "",
  "Przyczyna: więcej niż jedna podstawa prawna wymagająca analizy (przedawnienie, potrącenie, abuzywność).",
  "Sprawa wymaga wyważenia kilku zarzutów.",
  "Czy przełączyć wątek na pismo procesowe?"
].join("\n");

const REDUCTION = [
  "KROK 0 — Test B: wniosek o nadanie klauzuli wykonalności (art. 781 KPC) — jedno żądanie, jedna podstawa, katalog.",
  "Proponuję przygotować go w pisma-proste-v2 (szybciej, bez etapów W1-W3).",
  "Czy przełączyć na pismo proste?"
].join("\n");

async function turn(skill: string, query: string, reply: string, context: Record<string, unknown> = {}, auto = false) {
  const calls: ProviderStreamParams[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "mechanical",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received) {
      calls.push(received);
      return { fullText: reply };
    }
  });
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification);
  const envelope = { auto, manual: auto ? [] : [skill], caseType: [skill] };
  const result = await executor.execute({
    query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify(envelope)}\n${query}`,
    provider: "openai",
    model: "account/openai/default",
    primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
    mode: "PRAWNIK",
    ...context
  } as never);
  return { result, calls };
}

describe("offers between the letter skills", () => {
  it("M7 escalation message with its reason", () => {
    expect(escalationOffer(ESCALATION)).toEqual({
      from: "pisma-proste-v2",
      to: "pisma-procesowe-v3",
      direction: "ESCALATION",
      reason: "więcej niż jedna podstawa prawna wymagająca analizy (przedawnienie, potrącenie, abuzywność)."
    });
    expect(escalationOffer("TREŚĆ PISMA\nSprzeciw od nakazu zapłaty...")).toBeNull();
    expect(escalationOffer("TREŚĆ PISMA\nSprzeciw...\n\nUWAGI PRAKTYCZNE\nESKALACJA DO pisma-procesowe-v3 nie jest wymagana.\nPrzyczyna: jeden zarzut.")).toBeNull();
    expect(escalationOffer("⚠ ESKALACJA DO pisma-procesowe-v3")).toBeNull();
    // In lay words (live C12-027): the question names the pleading skill and asks to switch.
    expect(escalationOffer("Takie pismo lepiej przygotować w trybie pism złożonych (pisma-procesowe-v3).\n\nCzy przełączyć na pisma-procesowe-v3?")).toMatchObject({
      to: "pisma-procesowe-v3",
      direction: "ESCALATION"
    });
    expect(escalationOffer("Ten tryb (pisma-procesowe-v3) przygotowuje pełne pisma.")).toBeNull();
  });

  it("Test B proposal asked as a question; a passing mention of the skill is not an offer", () => {
    expect(reductionOffer(REDUCTION)?.direction).toBe("REDUCTION");
    expect(reductionOffer("REDUKCJA DO pisma-proste-v2\nPrzyczyna: jedno żądanie.")?.reason).toBe("jedno żądanie.");
    expect(reductionOffer("MOD-ROUTE: pismo proste z katalogu → pisma-proste-v2.\nCzy pozwany kwestionuje odsetki?")).toBeNull();
    expect(reductionOffer("Proponuję pisma-proste-v2.")).toBeNull();
  });
});

describe("mechanical pisma-proste-v2: escalation", () => {
  it("the escalation message is presented as an offer, not blocked as a letter without sections", async () => {
    const { result } = await turn("pisma-proste-v2", "Przygotuj sprzeciw od nakazu zapłaty: roszczenie przedawnione, potrącenie i abuzywna klauzula.", ESCALATION);
    expect(result.status).toBe("DRAFT_PRESENTABLE");
    expect(result.skillSwitch).toMatchObject({ to: "pisma-procesowe-v3", direction: "ESCALATION" });
    expect(result.waitingForUser).toBe(true);
    expect(result.answer ?? "").toContain("ESKALACJA DO pisma-procesowe-v3");
  }, 120_000);

  it("several defences in the user's text: the escalation check is in the checkpoint part", async () => {
    const { calls } = await turn("pisma-proste-v2", "Przygotuj sprzeciw od nakazu zapłaty: roszczenie przedawnione, potrącenie i abuzywna klauzula.", ESCALATION);
    expect(calls[0]!.systemPrompt).toContain("# KONTROLA ESKALACJI (aplikacja)");
    const single = await turn("pisma-proste-v2", "Przygotuj sprzeciw od nakazu zapłaty: roszczenie jest przedawnione.", "TREŚĆ PISMA\n...");
    expect(single.calls[0]!.systemPrompt).not.toContain("# KONTROLA ESKALACJI");
  }, 120_000);
});

describe("automatic turn: the switch asked in lay words", () => {
  it("waits for the user, so the answer is not offered as a file (live C12-027)", async () => {
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "mechanical",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream() {
        return { fullText: "Odwołanie od decyzji ZUS z wnioskiem o przywrócenie terminu przygotowuje moduł pism złożonych (pisma-procesowe-v3).\n\nCzy przełączyć na pisma-procesowe-v3? Wystarczy odpisać „tak”." };
      }
    });
    const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification);
    const result = await executor.execute({
      // A request to draft runs the pleading path from the start (2026-11-19); the offer is checked on a lay question.
      query: "Dostałem decyzję ZUS po terminie, co dalej?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-04-prawo-pracy-zus-swiadczenia",
      mode: "LAIK"
    } as never);
    expect(result.waitingForUser).toBe(true);
    expect(result.skillSwitch).toMatchObject({ to: "pisma-procesowe-v3", direction: "ESCALATION" });
  }, 120_000);
});

describe("mechanical pisma-procesowe-v3: reduction (Test B)", () => {
  it("at CP-1a the proposal is presented and the checkpoint is not corrected or committed", async () => {
    const { result, calls } = await turn("pisma-procesowe-v3", "Potrzebuję wniosku o nadanie klauzuli wykonalności wyrokowi zaocznemu.", REDUCTION, {
      processWorkflowContext: { stage: "W1", checkpoint: "CP-1a", mode: "CHECKPOINT" }
    });
    expect(result.status).toBe("DRAFT_PRESENTABLE");
    expect(result.skillSwitch).toMatchObject({ to: "pisma-proste-v2", direction: "REDUCTION" });
    expect(result.waitingForUser).toBe(true);
    // No correction round asking for CLAIM-VALIDATION.
    expect(calls).toHaveLength(1);
  }, 120_000);

  it("after CP-1a a mention of pisma-proste-v2 is no reduction offer", async () => {
    const { result } = await turn(
      "pisma-procesowe-v3",
      "Przygotuj pozew o zapłatę 48 000 zł z umowy o roboty budowlane.",
      "Projekt pisma.\nProponuję w przyszłości pisma-proste-v2 dla wezwania. Czy zgłaszasz dowód z opinii biegłego?",
      { processWorkflowContext: { stage: "W2", checkpoint: "CP-ATAK", mode: "CHECKPOINT" } }
    );
    expect(result.skillSwitch).toBeUndefined();
  }, 120_000);
});

describe("mechanical pisma-procesowe-v3: what the model keeps in its cache", () => {
  it("instructions and tools stay the same from the first step to the drafting one", async () => {
    const step = async (query: string, stage: string, checkpoint: string) =>
      (await turn("pisma-procesowe-v3", query, "Raport kroku.", { processWorkflowContext: { stage, checkpoint, mode: "CHECKPOINT" } }, true)).calls[0]!;
    const first = await step("Napisz pozew o zapłatę 48 000 zł z umowy o dzieło.", "W1", "CP-1a");
    const drafting = await step("Zatwierdzam. Kontynuuj do pisma i przygotuj gotowy plik Word.", "W2", "CP-ATAK");
    const cached = (call: ProviderStreamParams) => call.systemPrompt.slice(0, call.systemPromptCachePrefix ?? 0);
    expect(cached(first).length).toBeGreaterThan(100_000);
    expect(cached(drafting)).toBe(cached(first));
    expect(drafting.tools).toEqual(first.tools);
  }, 120_000);

  // User 2026-12-27: every mandatory module goes in, whatever the budget of the conditional ones. A module a
  // later step runs (process-checkpoint-contract.ts) goes in whole there, not in every step of the stage.
  it.each([200_000, 1_000_000])("each step carries the mandatory modules of the map that are its own (window %i)", async (window) => {
    const always = moduleMap(registry, "pisma-procesowe-v3").filter((entry) => entry.always && entry.stage);
    const steps = new Map<string, Set<string>>([["W1|CP-1a", new Set()], ["W2|CP-ATAK", new Set()]]);
    for (const { stage, resource } of always) {
      const owners = checkpointsReading(resource);
      const key = `${stage}|${owners[0] ?? (stage === "W1" ? "CP-1a" : "CP-ATAK")}`;
      steps.set(key, (steps.get(key) ?? new Set()).add(resource));
    }
    expect([...steps.values()].reduce((sum, items) => sum + items.size, 0)).toBeGreaterThan(12);
    for (const [step, resources] of steps) {
      const [stage, checkpoint] = step.split("|");
      const call = (await turn("pisma-procesowe-v3", "Napisz pozew o zapłatę 48 000 zł z umowy o dzieło i przygotuj gotowy plik Word.", "Raport kroku.",
        { modelContextTokens: window, processWorkflowContext: { stage, checkpoint, mode: "CHECKPOINT" } }, true)).calls[0]!;
      const sent = JSON.stringify(call);
      expect(sent, step).not.toMatch(/wczytaj sam narzędziem korpusu/u);
      if (window === 1_000_000) expect(sent, step).not.toContain("[Pominięte w tej turze");
      expect(sent, step).not.toContain("pominięta: okno modelu");
      for (const resource of resources) {
        const text = fs.readFileSync(registry.resolveResource("pisma-procesowe-v3", resource)!, "utf8");
        const line = JSON.stringify(text.split("\n").filter((item) => item.length > 40).at(-1)!).slice(1, -1).slice(0, 60);
        expect(sent.includes(line), `${step} ${resource}`).toBe(true);
      }
      if (checkpoint === "CP-ATAK") expect(sent).toContain("PISMO NIE PRACUJE ZA PRZECIWNIKA");
    }
  }, 120_000);
});
