import { describe, expect, it } from "vitest";
import { estimateText, pleadingEstimate, parseScopeChoice, scopeHint } from "./AnswerScopeField";

describe("zakres odpowiedzi", () => {
  it("szacunek z własnych odpowiedzi konta albo informacja, że go jeszcze nie ma", () => {
    expect(estimateText({ seconds: 131, tokens: 452_000, samples: 5 }, "SHORT", "anthropic")).toMatch(/2 min i 452\stys\./u);
    expect(estimateText({ seconds: 20, tokens: 90_000, samples: 3 }, "SHORT", "openai")).toContain("1 min");
    // Before them: our trials, measured with Claude only.
    expect(scopeHint("SHORT", null, "anthropic-account")).toMatch(/w naszych próbach ok\. 1 min/u);
    expect(scopeHint("FULL", null, "anthropic")).toMatch(/w naszych próbach ok\. 3 min i 1,6\smln/u);
    expect(scopeHint("SHORT", null, "openai")).toContain("po trzech takich odpowiedziach");
    expect(pleadingEstimate("anthropic")).toContain("18 mln");
    expect(pleadingEstimate("openai")).not.toContain("mln");
  });
  it("tryb automatyczny bez podpowiedzi; nieznany zapis to tryb automatyczny", () => {
    expect(scopeHint("AUTO", null, "anthropic")).toBe("");
    expect(parseScopeChoice("X")).toBe("AUTO");
  });
});
