import { describe, expect, it } from "vitest";
import { estimateText, parseScopeChoice, scopeHint } from "./AnswerScopeField";

describe("zakres odpowiedzi", () => {
  it("szacunek z własnych odpowiedzi konta albo informacja, że go jeszcze nie ma", () => {
    expect(estimateText({ seconds: 131, tokens: 452_000, samples: 5 })).toMatch(/2 min i 452\stys\./u);
    expect(estimateText({ seconds: 20, tokens: 90_000, samples: 3 })).toContain("1 min");
    expect(scopeHint("SHORT", null)).toContain("po trzech takich odpowiedziach");
  });
  it("tryb automatyczny bez podpowiedzi; nieznany zapis to tryb automatyczny", () => {
    expect(scopeHint("AUTO", null)).toBe("");
    expect(parseScopeChoice("X")).toBe("AUTO");
  });
});
