import path from "node:path";
import { describe, expect, it } from "vitest";
import { orderTurnDomains } from "../src/cited-domains.js";
import { parseFlashRouting, rankDomains } from "../src/domain-module-map.js";
import { LexSkillRegistry } from "../src/registry.js";

const registry = new LexSkillRegistry(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"));
registry.scan();
const rows = parseFlashRouting(registry.get("prawo-polskie-v2")!.body);
const DR12 = { skill: "dr-12-sadownictwo-prokuratura-zawody-prawnicze", matched: ["rzecznik dyscyplinarny"], modules: [], strong: true };

describe("dziedzina przepisu powołanego w pytaniu", () => {
  it("art. 415 KC w sprawie z postanowieniem dyscyplinarnym w aktach: najpierw prawo cywilne", () => {
    const question = "Jakie jest aktualne brzmienie art. 415 KC i jakie są przesłanki odpowiedzialności deliktowej z tego przepisu?";
    const ordered = orderTurnDomains(registry, question, [DR12], rankDomains(registry, rows, question));
    expect(ordered[0]).toMatchObject({ skill: "dr-02-prawo-cywilne-rodzinne-gospodarcze", strong: true });
    expect(ordered.map((domain) => domain.skill)).toContain(DR12.skill);
  });

  it("samo słowo z mapy aktów nie staje obok nagłówka akt, a pytanie bez przepisu zostawia nagłówek pierwszy", () => {
    const question = "Co mam przygotować na rozprawę?";
    const ordered = orderTurnDomains(registry, question, [DR12], [{ skill: "dr-05-prawo-administracyjne-sadowoadministracyjne", matched: ["mapa aktów: rozprawa"], modules: [], strong: false }]);
    expect(ordered.map((domain) => domain.skill)).toEqual([DR12.skill]);
  });

  it("przepis kodeksu pracy powołany w pytaniu wskazuje prawo pracy", () => {
    const question = "Czy zwolnienie z art. 52 § 1 pkt 1 k.p. było zgodne z prawem?";
    expect(orderTurnDomains(registry, question, [], rankDomains(registry, rows, question))[0]?.skill).toBe("dr-04-prawo-pracy-zus-swiadczenia");
  });
});
