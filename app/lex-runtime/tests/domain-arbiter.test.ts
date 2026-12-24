import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// A borderline vote by meaning: dr-16 and dr-14 within the margin (user 2026-12-15: "czy przy granicach
// między dziedzinami lepiej by model rozstrzygał między kandydatami?").
vi.mock("../src/semantic-routing.js", async (original) => ({
  ...(await original<typeof import("../src/semantic-routing.js")>()),
  semanticRouting: async () => ({ domains: { "dr-16": 0.45, "dr-14": 0.4, "dr-05": 0.15 } })
}));

const { registerJurisdictionCorpus } = await import("../src/jurisdiction.js");
const { arbiterPrompt, domainFallbackPrompt, parseFallbackDomains, arbitrateDomains, borderlineCandidates, configureDomainFallback, setDomainFallbackChoice } = await import("../src/domain-fallback.js");
const { ProviderGateway, ProviderRegistry } = await import("../src/providers/gateway.js");
const { LexSkillRegistry } = await import("../src/registry.js");
const { SafeSessionExecutor } = await import("../src/session-executor.js");
type ProviderStreamParams = import("../src/providers/types.js").ProviderStreamParams;

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();

const gateway = (answer: string | Error, calls: ProviderStreamParams[] = []) => {
  const providers = new ProviderRegistry();
  providers.register({
    id: "openai",
    label: "sim",
    capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
    async stream(request) {
      calls.push(request);
      if (request.systemPrompt.startsWith("Jesteś routerem dziedzin prawa. Sprawa leży na granicy")) {
        if (answer instanceof Error) throw answer;
        return { fullText: answer };
      }
      return { fullText: "Odpowiedź symulowana." };
    }
  });
  return new ProviderGateway(providers);
};

describe("arbiter of borderline domains", () => {
  afterEach(() => configureDomainFallback(null));

  it("names up to three candidates when the two best are within the margin or the vote and the rules disagree", () => {
    expect(borderlineCandidates({ "dr-16": 0.45, "dr-14": 0.4, "dr-05": 0.15 }, ["dr-16-pisma"])).toEqual(["dr-16", "dr-14", "dr-05"]);
    expect(borderlineCandidates({ "dr-03": 0.8, "dr-02": 0.2 }, ["dr-03-karne"])).toBeNull();
    // A clear vote for another domain than the rules' first: both, the rules' first.
    expect(borderlineCandidates({ "dr-11": 0.7, "dr-04": 0.2, "dr-10": 0.1 }, ["dr-04-prawo-pracy"])).toEqual(["dr-04", "dr-11", "dr-10"]);
    expect(borderlineCandidates({}, [])).toBeNull();
  });

  it("shows the candidates first, then the other domains and the boundary rules, and takes a domain outside the candidates", async () => {
    const prompt = arbiterPrompt(registry, ["dr-14", "dr-16"]);
    const [candidates, others] = prompt.split("Pozostałe dziedziny:");
    expect(candidates).toMatch(/^dr-14: /m);
    expect(candidates).toMatch(/^dr-16: /m);
    expect(candidates).not.toMatch(/^dr-03: /m);
    expect(others).toMatch(/^dr-03: /m);
    expect(prompt).toContain("akty:");
    expect(prompt).toContain("R1. Rozstrzyga akt");
    // A local model gets the other domains' acts shortened.
    expect(arbiterPrompt(registry, ["dr-14", "dr-16"], true).length).toBeLessThan(prompt.length);
    const target = { provider: "openai" as const, model: "account/openai/default" };
    // 2026-12-16: the right domain was outside the router's three in 18 of 187 borderline questions.
    const chosen = await arbitrateDomains(gateway('{"dr":["dr-03","dr-14"]}'), registry, target, "pytanie", ["dr-14", "dr-16"]);
    expect(chosen.domains).toEqual([expect.stringMatching(/^dr-03-/), expect.stringMatching(/^dr-14-/)]);
    const failed = await arbitrateDomains(gateway(new Error("timeout")), registry, target, "pytanie", ["dr-14", "dr-16"]);
    expect(failed).toEqual({ domains: [], error: "timeout" });
  });

  it("asks for the chosen country's codes", () => {
    const saved = { country: process.env.LEX_JURISDICTION_COUNTRY, pack: process.env.LEX_JURISDICTION_PACK };
    try {
      process.env.LEX_JURISDICTION_COUNTRY = "RW";
      process.env.LEX_JURISDICTION_PACK = "prawo-rwandyjskie";
      registerJurisdictionCorpus(CORPUS);
      for (const prompt of [arbiterPrompt(registry, ["rw-14", "rw-16"]), domainFallbackPrompt(registry)]) {
        expect(prompt).toContain('{"dr":["rw-NN"]}');
        expect(prompt).toMatch(/^rw-14: /m);
        expect(prompt).not.toMatch(/dr-\d\d|dr-NN|polskiego/);
      }
      expect(parseFallbackDomains(registry, '{"dr":["rw-04"]}')).toEqual([expect.stringMatching(/^rw-04-/)]);
    } finally {
      for (const [name, value] of [["LEX_JURISDICTION_COUNTRY", saved.country], ["LEX_JURISDICTION_PACK", saved.pack]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  const run = async (choice: "off" | "session") => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-arbiter-"));
    configureDomainFallback(dir);
    setDomainFallbackChoice(choice);
    const calls: ProviderStreamParams[] = [];
    await new SafeSessionExecutor(registry, gateway('{"dr":["dr-14"]}', calls)).execute({
      query: "Użytkownik: Skarżę się na przewlekłość, jakie mam szanse przed trybunałem w Strasburgu?",
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "PRAWNIK"
    } as never);
    const arbiter = calls.filter((call) => call.systemPrompt.startsWith("Jesteś routerem dziedzin prawa. Sprawa leży na granicy"));
    const main = calls.filter((call) => !call.systemPrompt.startsWith("Jesteś routerem dziedzin")).map((call) => call.systemPrompt).join("\n");
    return { arbiter, main };
  };

  it("asks the chosen model on a borderline vote and puts its domain first; off asks nothing", async () => {
    const on = await run("session");
    expect(on.arbiter).toHaveLength(1);
    expect(on.main).toContain("dr-14-prawo-ue-miedzynarodowe-prawa-czlowieka");
    const off = await run("off");
    expect(off.arbiter).toHaveLength(0);
  }, 30_000);
});
