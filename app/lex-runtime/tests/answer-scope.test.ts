import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { answerScopePrompt, parseAnswerScope, scopeEstimates } from "../src/answer-scope.js";
import { pathProfile } from "../src/mandatory-path.js";
import { configureUsageLog, recordTurnUsage, usageOwner } from "../src/usage-log.js";

const facts = { mode: "PRAWNIK" as const, simple: false, criminal: false, documentGeneration: false };

describe("zakres odpowiedzi wybrany przez użytkownika", () => {
  afterEach(() => configureUsageLog(null));

  it("krótko daje profil lekki, ale nie tam, gdzie jest zakazany", () => {
    expect(pathProfile(facts)).toBe("PELNY");
    expect(pathProfile({ ...facts, scope: "SHORT" })).toBe("LEKKI");
    expect(pathProfile({ ...facts, analysis: true, scope: "SHORT" })).toBe("LEKKI");
    for (const forbidden of [{ criminal: true }, { documentGeneration: true }, { verification: true }]) expect(pathProfile({ ...facts, ...forbidden, scope: "SHORT" })).toBe("PELNY");
    expect(pathProfile({ ...facts, mode: "LAIK", simple: true, scope: "FULL" })).toBe("PELNY");
  });

  it("polecenie skraca treść, nie kontrolę; kroki pisma go nie dostają", () => {
    expect(answerScopePrompt("SHORT", "LEKKI", false).join("")).toContain("Krótsza jest treść, nie kontrola");
    expect(answerScopePrompt("SHORT", "PELNY", false).join("")).toContain("kontrole idą w pełnym zakresie");
    expect(answerScopePrompt("FULL", "PELNY", true)).toEqual([]);
    expect(answerScopePrompt(undefined, "PELNY", false)).toEqual([]);
    expect(parseAnswerScope("EXTRA")).toBeUndefined();
  });

  it("szacunek to mediana ostatnich odpowiedzi tego konta i modelu, od trzeciej", async () => {
    configureUsageLog(fs.mkdtempSync(path.join(os.tmpdir(), "lex-scope-")));
    const turn = (ms: number, inputTokens: number) =>
      usageOwner.run("u1", () => recordTurnUsage("anthropic", "m", { inputTokens, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0, modelCalls: 1, unmeteredCalls: 0 }, new Date(), { profile: "LEKKI", ms }));
    await turn(40_000, 99_000);
    await turn(900_000, 9_000_000);
    expect(scopeEstimates("u1", "anthropic", "m").SHORT).toBeNull();
    await turn(60_000, 199_000);
    expect(scopeEstimates("u1", "anthropic", "m")).toEqual({ SHORT: { seconds: 60, tokens: 200_000, samples: 3 }, FULL: null });
    expect(scopeEstimates("u2", "anthropic", "m").SHORT).toBeNull();
  });
});
