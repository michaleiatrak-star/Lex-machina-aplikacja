import path from "node:path";
import { describe, expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { skillModules } from "../src/skill-module-map.js";
import { witnessTestimonyCase } from "../src/process-checkpoint-contract.js";

const registry = new LexSkillRegistry(path.resolve(import.meta.dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const read = (text: string) =>
  ["W1", "W2", "W3"].flatMap((stage) => skillModules(registry, "pisma-procesowe-v3", { text, stage }).map((entry) => entry.resource)).join("\n");

describe("modules of another kind of matter", () => {
  it("a claim for payment reads none for a child, an appeal, a prosecutor or a reply", () => {
    const text =
      "Napisz pozew o zapłatę reszty wynagrodzenia w imieniu Wykonawcy przeciwko Zamawiającemu. Umowa o dzieło: postanowienia obowiązkowe, ocena odbioru, roszczenia stron. W odpowiedzi na wezwanie z 3 czerwca kwota nie została zapłacona.";
    expect(read(text)).toContain("pleading-engine-v8");
    expect(read(text)).not.toMatch(/DOBRO-DZIECKA|appellate-engine|prosecution-complaint|rebuttal-drafting|opponent-pleading|MOD-OBAL\.|PISMO-W-TOKU|pracodawca-rzeczywisty|zazalenie-adresat/u);
  });
  it.each([
    ["Przygotuj apelację od wyroku", /appellate-engine/u],
    ["Napisz odpowiedź na pozew", /rebuttal-drafting-engine[\s\S]*MOD-OBAL\./u],
    ["Zażalenie na umorzenie dochodzenia", /prosecution-complaint-engine[\s\S]*zazalenie-adresat-gate/u],
    ["Pozew o alimenty na córkę", /MOD-DOBRO-DZIECKA/u],
    ["Pismo po rozprawie, świadek zeznał inaczej", /MOD-PISMO-W-TOKU/u],
    ["Odwołanie od wypowiedzenia umowy o pracę, pracodawca zmienił nazwę, różne KRS", /pracodawca-rzeczywisty/u]
  ])("%s", (text, module) => expect(read(text)).toMatch(module));

  it("an acceptance protocol that speaks of a performance (świadczenie) is no testimony", () => {
    const acceptance = "PROTOKÓŁ ODBIORU\nŚwiadczenie wykonano zgodnie z umową.";
    expect(witnessTestimonyCase(`${acceptance}\n\n---\n\n${acceptance}`, "Napisz pozew")).toBe(false);
    expect(witnessTestimonyCase("PROTOKÓŁ ROZPRAWY\nŚwiadek podał: byłem na miejscu.", "Świadkowie zeznali różnie")).toBe(true);
  });

  it("a contract reads procedural time limits, employment and AI modules only when it is about them", () => {
    const contract = (text: string) => skillModules(registry, "analizator-umow-v1", { text }).map((entry) => entry.resource).join("\n");
    const shop = "Popraw umowę wdrożeniową systemu zamówień sklepów: terminy etapów, kary umowne, prawa autorskie do kodu, dane osobowe klientów, umowa podwykonawcza, spór rozstrzyga sąd.";
    expect(contract(shop)).toContain("umowy-b2b-podwykonawcze");
    expect(contract(shop)).not.toMatch(/terminy-procesowe|umowy-o-prace|kod-ai|shared-ai-act/u);
    expect(contract("Oceń umowę o pracę: okres wypowiedzenia pracownika")).toMatch(/umowy-o-prace/u);
    expect(contract("Umowa na system AI, kod tworzony z udziałem AI")).toMatch(/kod-ai/u);
  });
});
