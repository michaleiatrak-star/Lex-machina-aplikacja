import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";
import { moduleMap, triggeredModules } from "../src/skill-module-map.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();

describe("module maps from SKILL.md", () => {
  it("contract type picks the contract modules", () => {
    const picked = triggeredModules(moduleMap(registry, "analizator-umow-v1"), { text: "Przeanalizuj umowę najmu lokalu z zakazem konkurencji" }).map((entry) => entry.resource);
    expect(picked).toEqual(expect.arrayContaining(["analizator-umow-v1/references/mod-J1-najem.md", "JUR:umowy-zakaz-konkurencji"]));
    expect(picked).not.toContain("JUR:umowy-j7-pzp");
  });

  it("a contract type named by its acronym or a company agreement picks its module; a code's abbreviation does not", () => {
    const map = moduleMap(registry, "analizator-umow-v1");
    const pick = (text: string) => triggeredModules(map, { text }).map((entry) => entry.resource);
    expect(pick("Przygotuj NDA dla kontrahenta")).toContain("analizator-umow-v1/references/poufnosc-nda.md");
    expect(pick("Umowa wspólników SHA dla startupu")).toContain("JUR:umowy-fa-founders-dokumenty-zalozycielskie");
    expect(pick("Przygotuj umowę spółki z o.o. dla trzech wspólników")).toContain("JUR:umowy-fa-founders-dokumenty-zalozycielskie");
    expect(pick("Sprawdź art. 385¹ KC w umowie najmu")).toEqual(["analizator-umow-v1/references/mod-J1-najem.md"]);
  });

  it("a named KC contract (lease of land, carriage, guarantee, gift) picks J22; a near word does not", () => {
    const map = moduleMap(registry, "analizator-umow-v1");
    const pick = (text: string) => triggeredModules(map, { text }).map((entry) => entry.resource);
    for (const text of [
      "Przygotuj umowę dzierżawy gruntu rolnego na 10 lat",
      "Przeanalizuj umowę spedycji z firmą logistyczną",
      "Przygotuj umowę poręczenia za pożyczkę dla spółki",
      "Sprawdź umowę darowizny udziału w domu na rzecz syna",
      "Przygotuj umowę sprzedaży maszyny między firmami z zastrzeżeniem własności"
    ]) expect(pick(text), text).toContain("JUR:umowy-j22-kc-umowy-nazwane");
    for (const text of ["Sprawdź umowę B2B z programistą", "Umowa z przewodnikiem turystycznym", "Komisja rewizyjna w spółce", "Umowa licencyjna na oprogramowanie dla przewoźnika"])
      expect(pick(text), text).not.toContain("JUR:umowy-j22-kc-umowy-nazwane");
  });

  it("a pleading's W2 modules apply at stage W2 only; a conditional one only when its condition is met", () => {
    const map = moduleMap(registry, "pisma-procesowe-v3");
    const atW2 = triggeredModules(map, { text: "apelacja od wyroku", stage: "W2" }).map((entry) => entry.resource);
    expect(atW2).toContain("pisma-procesowe-v3/modules/MOD-SZABLONY.md");
    expect(atW2).not.toContain("JUR:zazalenie-adresat-gate");
    expect(triggeredModules(map, { text: "zażalenie na postanowienie", stage: "W2" }).map((entry) => entry.resource)).toContain("JUR:zazalenie-adresat-gate");
    expect(triggeredModules(map, { text: "apelacja od wyroku", stage: "W1" }).map((entry) => entry.resource)).not.toContain("pisma-procesowe-v3/modules/MOD-SZABLONY.md");
  });

  it("a claim or an appeal reads the fee module, an evidence motion does not (live claim 2026-12-25)", () => {
    const map = moduleMap(registry, "pisma-procesowe-v3");
    const reads = (text: string) => triggeredModules(map, { text, stage: "W2" }).some((entry) => entry.resource === "JUR:pisma-oplaty");
    for (const text of ["Przygotuj pozew o zapłatę za maszynę", "apelacja od wyroku", "zażalenie na postanowienie"]) expect(reads(text), text).toBe(true);
    for (const text of ["wniosek dowodowy o przesłuchanie świadka", "pismo przygotowawcze powoda"]) expect(reads(text), text).toBe(false);
  });
});

describe("a module the skill forbids to call is not read (live case 2026-11-22)", () => {
  it("MOD-WARIANTY-POZWU, called inside MOD-STRATEGIA-WYBOR, is not an always module of W1", () => {
    const map = moduleMap(registry, "pisma-procesowe-v3");
    const atW1 = triggeredModules(map, { text: "wniosek dowodowy w sprawie o odszkodowanie", stage: "W1" }).map((entry) => entry.resource);
    expect(atW1).not.toContain("shared/MOD-WARIANTY-POZWU.md");
    expect(map.filter((entry) => entry.resource === "shared/MOD-WARIANTY-POZWU.md" && entry.always)).toEqual([]);
  });
});

describe("AUTO: modules of the chosen skill that the case triggers", () => {
  it("loads the lease module for a lease contract", async () => {
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "auto",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(received) {
        calls.push(received);
        return { fullText: "Analiza umowy." };
      }
    });
    const result = await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: "Czy mogę podpisać tę umowę najmu mieszkania?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "LAIK"
    });
    expect(calls[0]!.systemPrompt).toContain("## MODUŁ: analizator-umow-v1/references/mod-J1-najem.md");
    expect(result.mandatoryPath!.steps.find((step) => step.id === "MODUŁY:analizator-umow-v1")).toBeTruthy();
  }, 60_000);
});
