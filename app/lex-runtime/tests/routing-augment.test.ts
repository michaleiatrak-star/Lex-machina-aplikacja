import { describe, expect, it } from "vitest";
import { assessMatterComplexity } from "../src/matter-complexity.js";
import { augmentRoutingCases, framed, SKILL_REQUESTS, withoutDiacritics } from "../src/routing-augment.js";
import { readRoutingCases, routingCasesFile, routingPackFile } from "../src/bielik-routing-eval.js";

describe("Extra routing cases for Bielik", () => {
  const base = [...readRoutingCases(routingCasesFile()).filter((item) => !item.holdout), ...readRoutingCases(routingPackFile())];
  const extra = augmentRoutingCases(base);

  it("frames keep the label and the matter; holdout cases are never framed", () => {
    const byId = new Map(base.map((item) => [item.id, item]));
    const framings = extra.filter((item) => item.id.includes("~f"));
    expect(framings.length).toBeGreaterThan(8_000);
    for (const item of framings.slice(0, 500)) {
      const source = byId.get(item.id.split("~")[0]!)!;
      expect([item.legal, item.dr, item.skill]).toEqual([source.legal, source.dr, source.skill]);
      expect(withoutDiacritics(item.q.toLowerCase())).toContain(withoutDiacritics(source.q.trim().toLowerCase()).slice(0, 40));
    }
    const holdout = readRoutingCases(routingCasesFile()).filter((item) => item.holdout);
    expect(augmentRoutingCases(holdout)).toEqual([]);
    expect(framed("Sprawa X.", "k")).toBe(framed("Sprawa X.", "k"));
  });

  it("composes a request for every executive skill with a pack matter; none is a short question that drops the skill", () => {
    const compositions = extra.filter((item) => item.id.startsWith("skx-"));
    expect(new Set(compositions.map((item) => item.skill))).toEqual(new Set(Object.keys(SKILL_REQUESTS)));
    for (const item of compositions) {
      expect(item.dr).toMatch(/^dr-\d{2}$/u);
      expect(assessMatterComplexity({ query: item.q }).level).not.toBe("SIMPLE");
    }
  });
});
