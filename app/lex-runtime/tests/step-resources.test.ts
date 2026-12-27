import path from "node:path";
import { describe, expect, it } from "vitest";
import { lawSection, lawSectionsFor } from "../src/law-sections.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { SKILL_SELECTION_ENVELOPE_PREFIX } from "../src/skill-selection.js";
import { declaredStepResources, evidenceRouterModules, laterWorkflowStep, pathModules, routerAnswer, stepResources } from "../src/step-resources.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();

const verification = (() => ({
  schemas: () => [],
  systemPromptAppendix: () => "",
  auditEvents: () => [],
  async runTools(calls: Array<{ id: string }>) {
    return calls.map((call) => ({ tool_use_id: call.id, content: "{}" }));
  }
})) as never;

async function prompt(skill: string, query: string, extra: Record<string, unknown> = {}, model = "account/openai/default"): Promise<string> {
  const calls: ProviderStreamParams[] = [];
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "steps",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(received) {
      calls.push(received);
      return { fullText: "Krok wykonany." };
    }
  });
  const executor = new SafeSessionExecutor(registry, new ProviderGateway(providers), undefined, verification);
  await executor.execute({
    query: `${SKILL_SELECTION_ENVELOPE_PREFIX} ${JSON.stringify({ auto: false, manual: [skill], caseType: [skill] })}\n${query}`,
    provider: "openai",
    model,
    primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
    mode: "PRAWNIK",
    ...extra
  } as Parameters<SafeSessionExecutor["execute"]>[0]).catch((error: unknown) => {
    if (!calls.length) throw error;
  });
  return `${calls[0]!.systemPrompt}\n${calls[0]!.messages.map((message) => JSON.stringify(message)).join("\n").replaceAll("\\n", "\n").replaceAll('\\"', '"')}`;
}

const step = (workflowId: string, checkpoint: string, findings?: Record<string, { text: string; at: string }>) => ({
  orderedCaseWorkflowContext: { workflowId, checkpoint, revision: 1, ...(findings ? { findings } : {}) }
});
const ROUTER = (answers: string) => ({ "AD-KROK2-ROUTER": { text: answers, at: "2026-12-27T10:00:00.000Z" } });
const codes = (resources: string[]) => resources.map((resource) => /(?:\/|dowody-)(m(?:d|p)\d+[a-c]?|mx)-/iu.exec(resource)?.[1]?.toUpperCase());

describe("the files each step of an executive skill reads", () => {
  it("every declared resource exists in the corpus", () => {
    const missing = declaredStepResources().filter(({ skill, resource }) => !registry.resolveResource(skill, resource));
    expect(missing).toEqual([]);
  });

  it("reads the router's answers in a list, a table and a wrapped line", () => {
    expect(routerAnswer("- **A1** — umowy: TAK\n- **A2** — faktury: NIE", "A1")).toBe(true);
    expect(routerAnswer("- **A1** — umowy: TAK\n- **A2** — faktury: NIE", "A2")).toBe(false);
    expect(routerAnswer("| A1 | umowy | TAK |\n| E3 | biegły | NIE |", "E3")).toBe(false);
    expect(routerAnswer("A1 brak wzmianki", "A1")).toBeNull();
  });

  it("KROK 3 takes the modules the router chose, two documents bring MD3c, MX stands before MP2", () => {
    const yes = codes(evidenceRouterModules(registry, { text: "pożyczka", documents: 2, findings: ROUTER("A1: TAK\nB3: NIE\nE3: TAK\nE5: NIE") }));
    expect(yes).toEqual(expect.arrayContaining(["MD3C", "MD3A"]));
    if (yes.includes("MP2")) expect(yes.indexOf("MX")).toBeLessThan(yes.indexOf("MP2"));
    const every = codes(evidenceRouterModules(registry, { text: "", documents: 3, findings: ROUTER(["A", "B", "C", "D", "E", "F"].flatMap((block) => [1, 2, 3, 4, 5, 6, 7].map((n) => `${block}${n}: TAK`)).join("\n")) }));
    expect(every).toEqual(expect.arrayContaining(["MD1", "MD2", "MX", "MP2", "MP8", "MP10"]));
    expect(every.indexOf("MX")).toBeLessThan(every.indexOf("MP2"));
  });

  it("the checklists follow the module on quality and the labour matter", () => {
    const at = (text: string, answers: string) =>
      stepResources(registry, { workflow: "EVIDENCE_ANALYSIS_V1", checkpoint: "AD-KROK3-WYKONANIE" }, { text, documents: 1, findings: ROUTER(answers) }).filter((resource) => resource.includes("/checklists/"));
    expect(at("wypowiedzenie umowy o pracę", "A1: TAK\nE6: TAK")).toEqual(["analizator-dowodow-v3/checklists/kontrola-jakosci.md", "analizator-dowodow-v3/checklists/sprawa-pracownicza.md"]);
    expect(at("pożyczka", "A1: TAK\nE6: NIE")).toEqual([]);
  });

  it("the report of a chronology with a causal chain reads the graph; without one it does not", () => {
    const at = (text: string) => stepResources(registry, { workflow: "CHRONOLOGY_V1", checkpoint: "CHRONOLOGY_REPORT_COMPLETE" }, { text, documents: 1 });
    expect(at("odszkodowanie za zalanie lokalu, związek przyczynowy")).toContain("shared/MOD-GRAF-PRZYCZYNOWY.md");
    expect(at("zapłata za fakturę")).not.toContain("shared/MOD-GRAF-PRZYCZYNOWY.md");
  });

  it("the path files follow the matter", () => {
    const names = (skill: string, text: string) => pathModules(skill, text).map((item) => item.resource.split("/").pop());
    expect(names("raport-klienta-v1", "Raport dla spółki z o.o. o sporze z kontrahentem")).toContain("sekcje-biznesowe.md");
    expect(names("raport-klienta-v1", "Raport dla klientki o rozwodzie")).not.toContain("sekcje-biznesowe.md");
    expect(names("pisma-proste-v2", "Napisz zgłoszenie się pełnomocnika do sprawy.")).toContain("JUR:wymogi-formalne-pism");
    expect(names("pisma-proste-v2", "Napisz wezwanie do zapłaty.")).toEqual([]);
  });

  it("a step after the first reads the skill's later sections also in a thread without earlier turns", async () => {
    expect(laterWorkflowStep(step("WITNESS_QUESTIONING_V1", "PRE-W1a-SD-VER") as never)).toBe(false);
    expect(laterWorkflowStep(step("WITNESS_QUESTIONING_V1", "W3-QUESTIONS") as never)).toBe(true);
    expect(laterWorkflowStep({})).toBe(false);
    const w3 = await prompt("przesluchanie-swiadkow-v2-min90", "Przygotuj pytania do świadka.", step("WITNESS_QUESTIONING_V1", "W3-QUESTIONS"));
    expect(w3).toContain("### BLOK A — Pytania identyfikujące i wiarygodnościowe");
    expect(w3).toContain("# ZASÓB KROKU W3-QUESTIONS");
  }, 60_000);

  it("the guide's step reads its own file, and the time limits before a ruling is explained", async () => {
    const at = (checkpoint: "B" | "D" | "F" | "Q", documents = 0) => stepResources(registry, { workflow: "LEGAL_GUIDE_V1", checkpoint }, { text: "", documents });
    expect(at("B")).toEqual(["JUR:terminy-procesowe"]);
    expect(at("D")).not.toContain("shared/FAKTY_v2.md");
    expect(at("D", 1)).toContain("shared/FAKTY_v2.md");
    expect(at("Q")).toEqual([]);
    const sent = await prompt("przewodnik-prawny-v2", "Sprawdź moje pismo.", {
      guideContext: { revision: 1, audience: "LAIK", interactionMode: "PROWADZENIE", rawAnalysis: false, step: "F", instruction: "", guidedQuestionIndex: 0, pendingIrreversibleAction: null }
    });
    expect(sent).toContain("# ZASÓB KROKU F: przewodnik-prawny-v2/references/KROK-F.md");
  }, 60_000);

  it("the evidence modules come at KROK 3, not at the earlier steps", async () => {
    const early = await prompt("analizator-dowodow-v3", "Oceń dowody w sprawie pożyczki.", step("EVIDENCE_ANALYSIS_V1", "AD-BLOKH-DIS"));
    expect(early).not.toContain("# ZASÓB KROKU");
    expect(early).not.toContain("analizator-dowodow-v3/modules/MP2");
    const at3 = await prompt("analizator-dowodow-v3", "Oceń dowody w sprawie pożyczki.", step("EVIDENCE_ANALYSIS_V1", "AD-KROK3-WYKONANIE", ROUTER("A1: TAK\nC1: TAK\nD1: TAK")));
    expect(at3).toContain("# ZASÓB KROKU AD-KROK3-WYKONANIE");
    expect(at3).toContain("shared/MOD-NEGACJA-DOWODOW.md");
  }, 60_000);
});

describe("the law section of a tool file", () => {
  it("each key of a file shared by several keys has its own section", () => {
    const byFile = new Map<string, string[]>();
    for (const [key, file] of registry.jurisdictionModules()) if (/\/PRAWO-PL[^/]*\.md$|PODSTAWY-PISM/u.test(file)) byFile.set(file, [...(byFile.get(file) ?? []), key.slice(4)]);
    const shared = [...byFile.values()].filter((keys) => keys.length > 1);
    expect(shared.length).toBeGreaterThan(5);
    const sections = shared.flat().map((key) => lawSection(registry, key));
    expect(shared.flat().filter((_, index) => !sections[index])).toEqual([]);
    expect(new Set(sections).size).toBe(sections.length);
    // A key of a whole file has no section of its own.
    expect(lawSection(registry, "pisma-proste-m6-oplaty")).toBeNull();
    expect(lawSection(registry, "nie-ma-takiego")).toBeNull();
  });

  it("takes only the sections the text says to open, each once", () => {
    const text = "Podstawa: `view JUR:pisma-proste-spo-podstawy`; tabela JUR:pisma-proste-spn-podstawy.";
    const found = lawSectionsFor(registry, text);
    expect(found.map((item) => item.key)).toEqual(["pisma-proste-spo-podstawy"]);
    expect(lawSectionsFor(registry, text, `${text}\n${found[0]!.text}`)).toEqual([]);
  });

  it.each([
    ["Napisz reklamację ekspresu do kawy kupionego w sklepie.", "pisma-proste-spo-podstawy", "pisma-proste-spn-podstawy"],
    ["Napisz wypowiedzenie umowy zlecenia.", "pisma-proste-spn-podstawy", "pisma-proste-spo-podstawy"],
    ["Przygotuj wniosek o wszczęcie egzekucji do komornika.", "pisma-proste-spc-spd-spe-klauzula-egzekucja", "pisma-proste-spk-podstawy"]
  ])("%s", async (query, own, other) => {
    const sent = await prompt("pisma-proste-v2", query);
    expect(sent.split(lawSection(registry, own)!.split("\n")[0]!).length - 1).toBe(1);
    expect(sent).toContain(lawSection(registry, "pisma-proste-m3-odsetki")!.split("\n")[0]!);
    expect(sent).not.toContain(lawSection(registry, other)!.split("\n")[0]!);
  }, 60_000);
});
