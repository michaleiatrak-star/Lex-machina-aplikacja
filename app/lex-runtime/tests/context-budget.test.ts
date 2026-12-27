import path from "node:path";
import { describe, expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { isRequiredModule, loadModules, requiredCeiling, MODULE_BUDGET_CHARS, skillModules, windowModuleBudget } from "../src/skill-module-map.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();

// The conditional modules take a share of the model's window (task 02).
describe("module budget from the model's window", () => {
  it("20% of the window; a local model keeps the fixed budget", () => {
    expect(windowModuleBudget("local/bielik-11b", 32_000)).toBe(MODULE_BUDGET_CHARS);
    expect(windowModuleBudget("account/anthropic/default", 200_000, 3.5)).toBe(140_000);
    expect(windowModuleBudget("claude-x", 1_000_000, 3.5)).toBe(700_000);
    expect(windowModuleBudget("gpt-x", 8_000, 3.5)).toBe(MODULE_BUDGET_CHARS);
  });

  it("a pleading's triggered modules: the fixed budget leaves some to the model, Claude's window none", () => {
    const entries = skillModules(registry, "pisma-procesowe-v3", {
      text: "Pozew o zapłatę wynagrodzenia za nadgodziny; umowa, ewidencja czasu pracy, maile; świadkowie; brak części dokumentów, uzupełnię później",
      stage: "W1"
    });
    const fixed = loadModules(registry, "pisma-procesowe-v3", entries, new Set(), MODULE_BUDGET_CHARS);
    const windowed = loadModules(registry, "pisma-procesowe-v3", entries, new Set(), windowModuleBudget("account/anthropic/default", 200_000, 3.5));
    expect(windowed.toRead.length).toBeLessThanOrEqual(fixed.toRead.length);
    expect(windowed.toRead).toEqual([]);
  });

  it("a mandatory module goes in whatever the budget; the conditional ones share what is left", () => {
    const entries = skillModules(registry, "pisma-procesowe-v3", { text: "Pozew o zapłatę; świadkowie, umowa, faktury", stage: "W2" });
    const required = entries.filter(isRequiredModule).map((entry) => entry.resource);
    const result = loadModules(registry, "pisma-procesowe-v3", entries, new Set(), 1_000, requiredCeiling("account/anthropic/default", 200_000, 3.5));
    expect(result.toRead.filter((item) => required.includes(item.resource))).toEqual([]);
    expect(result.loaded.every((item) => required.includes(item.resource))).toBe(true);
    // A local model's window does not hold them: the caller's budget stays, what is left out is named.
    expect(requiredCeiling("local/bielik-11b", 32_000)).toBeUndefined();
    expect(loadModules(registry, "pisma-procesowe-v3", entries, new Set(), MODULE_BUDGET_CHARS, undefined).toRead.length).toBeGreaterThan(0);
  });
});
