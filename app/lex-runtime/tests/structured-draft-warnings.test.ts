import path from "node:path";
import { describe, expect, it } from "vitest";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import { LexSkillRegistry } from "../src/registry.js";
import { SafeSessionExecutor } from "../src/session-executor.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const AST = '{"schemaVersion":"1","documentType":"letter","locale":"pl-PL","styleProfile":"lex-classic-clean-v1","blocks":[{"type":"paragraph","content":[{"type":"text","text":"Wzywam do zapłaty."}]}]}';

function executor() {
  const registry = new LexSkillRegistry(CORPUS);
  registry.scan();
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "test",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream() {
      return { fullText: AST };
    }
  });
  return new SafeSessionExecutor(registry, new ProviderGateway(providers));
}

const request = {
  provider: "openai",
  model: "gpt-test",
  primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
  mode: "PRAWNIK",
  documentAstOutput: true
} as const;

describe("FALA 2 item 10: a structured answer over soft warnings is a draft (was: BLOCKED)", () => {
  it("a letter naming an attachment that is not there: presented with draftWarnings, the AST untouched", async () => {
    const result = await executor().execute({ ...request, query: "Napisz wezwanie do zapłaty zgodnie z umową, którą przesyłam w załączniku." } as never);
    expect(result.status).toBe("DRAFT_PRESENTABLE");
    expect(result.answer).toBe(AST);
    expect(result.draftWarnings).toEqual(["wiadomość mówi o załączniku, którego nie ma w rozmowie — dołącz plik, żeby odpowiedź go uwzględniła"]);
  }, 60_000);

  it("a clean letter has no draftWarnings", async () => {
    const result = await executor().execute({ ...request, query: "Napisz wezwanie do zapłaty 1000 zł." } as never);
    expect(result.status).toBe("DRAFT_PRESENTABLE");
    expect(result.draftWarnings).toBeUndefined();
  }, 60_000);
});
