import path from "node:path";
import { describe, expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { resolveTurnActModules } from "../src/turn-act-modules.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const names = (result: ReturnType<typeof resolveTurnActModules>) => result.modules.map((module) => path.basename(module.resource));
const thread = (...turns: string[]) => turns.map((turn, index) => (index % 2 ? `Asystent: ${turn}` : `Użytkownik: ${turn}`)).join("\n\n");

describe("moduły aktu w pytaniu uzupełniającym (historia wątku, 2026-12-17)", () => {
  it("pytanie bez aktu po pytaniu o art. 415 KC: moduł KC z poprzedniej wypowiedzi", () => {
    const latest = "A czy to roszczenie jest już przedawnione?";
    const query = thread("Czy pozwana odpowiada na podstawie art. 415 KC?", "Tak, przesłanki ...", latest);
    expect(names(resolveTurnActModules(registry, latest, query))).toContain("mod-KC-current-state-COV.md");
  });

  it("pytanie uzupełniające z własnym aktem: tylko ten akt, nie akt wcześniejszej wypowiedzi", () => {
    const latest = "A czy pracodawca naruszył art. 52 KP?";
    const query = thread("Czy pozwana odpowiada na podstawie art. 415 KC?", "Tak ...", latest);
    const result = names(resolveTurnActModules(registry, latest, query));
    expect(result.some((name) => /KP/u.test(name))).toBe(true);
    expect(result).not.toContain("mod-KC-current-state-COV.md");
  });

  it("temat sprzed więcej niż trzech wypowiedzi nie wraca", () => {
    const latest = "A co dalej?";
    const query = thread("Czy pozwana odpowiada na podstawie art. 415 KC?", "...", "Dziękuję", "...", "Jasne", "...", "Rozumiem", "...", latest);
    expect(names(resolveTurnActModules(registry, latest, query))).toEqual([]);
  });

  it("pierwsza wypowiedź wątku: bez historii", () => {
    expect(names(resolveTurnActModules(registry, "A co z przedawnieniem?", "A co z przedawnieniem?"))).toEqual([]);
  });
});
