import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFlashRouting, rankDomains } from "../src/domain-module-map.js";
import { LexSkillRegistry } from "../src/registry.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();
const rows = parseFlashRouting(fs.readFileSync(path.join(CORPUS, "prawo-polskie-v2/SKILL.md"), "utf8"));

// Ustawa z 8.10.2026 (Dz.U. 2026 poz. 1609): pomoc dla beneficjentów „Czyste Powietrze” — DR-09.
describe("Czyste Powietrze: DR-09", () => {
  it.each([
    "WFOŚiGW żąda zwrotu dotacji z Czystego Powietrza, bo firma nie zamontowała pompy ciepła",
    "Wykonawca wziął pieniądze z programu Czyste Powietrze i zniknął, fundusz każe mi oddać dotację",
    "Czy mogę wnioskować o umorzenie zwrotu dotacji Czyste Powietrze?"
  ])("%s", (question) => {
    expect(rankDomains(registry, rows, question)[0]?.skill.slice(0, 5)).toBe("dr-09");
  });
  it("moduł jest w korpusie", () => {
    expect(fs.existsSync(path.join(CORPUS, "dr-09-budownictwo-srodowisko-energia-transport/modules/mod-ustawa-czyste-powietrze-pomoc-poszkodowanym.md"))).toBe(true);
  });
});
