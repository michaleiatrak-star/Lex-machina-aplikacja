import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Embedder } from "../src/case-law-semantic.js";
import { rankDomains, parseFlashRouting } from "../src/domain-module-map.js";
import { ProviderGateway, ProviderRegistry } from "../src/providers/gateway.js";
import type { ProviderStreamParams } from "../src/providers/types.js";
import { borderlineCandidates } from "../src/domain-fallback.js";
import { LexSkillRegistry } from "../src/registry.js";
import { TurnRouter } from "../src/routing-benchmark.js";
import { routingModelFor, ROUTING_MODEL_DIMENSIONS, ROUTING_MODEL_FILES } from "../src/routing-model.js";
import { jurisdictionIndexBase, readSemanticIndex, semanticRouting, semanticVote, setSemanticRouting, type SemanticIndexData } from "../src/semantic-routing.js";
import { E5_FILES } from "../src/case-law-semantic.js";
import { registerJurisdictionCorpus } from "../src/jurisdiction.js";
import os from "node:os";
import { SafeSessionExecutor } from "../src/session-executor.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const registry = new LexSkillRegistry(CORPUS);
registry.scan();
const flash = parseFlashRouting(fs.readFileSync(path.join(CORPUS, "prawo-polskie-v2/SKILL.md"), "utf8"));
const index = readSemanticIndex()!;

type Paraphrase = { q: string; dr: string; alt?: string[]; variant: string; vec: string };
const paraphrases = (JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-paraphrase.json"), "utf8")) as { cases: Paraphrase[] }).cases;
const vector = (b64: string) => {
  const bytes = Buffer.from(b64, "base64");
  const scale = bytes.readFloatLE(bytes.length - 4);
  return Float32Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length - 4), (value) => value * scale);
};
const rowVector = (data: SemanticIndexData, row: number) =>
  Float32Array.from(data.matrix.subarray(row * data.dimensions, (row + 1) * data.dimensions), (value) => value * data.scales[row]!);
const stub = (respond: (texts: string[]) => Promise<Float32Array[]>): Embedder => ({ embed: (texts) => respond(texts), close: () => undefined });

describe("domain routing by meaning", () => {
  afterEach(() => setSemanticRouting());

  it("ships the index of the training cases for the routing model the application downloads", () => {
    expect(index).not.toBeNull();
    expect(index.model).toBe(ROUTING_MODEL_FILES[0]!.sha256);
    expect(index.dimensions).toBe(ROUTING_MODEL_DIMENSIONS);
    expect(index.scales.length).toBe(index.domain.length);
    expect(index.domainClasses).toHaveLength(16);
    // A training case finds its own domain first.
    for (const row of [0, 1234, 3000]) {
      const vote = semanticVote(index, rowVector(index, row));
      const first = Object.entries(vote.domains).sort((a, b) => b[1] - a[1])[0]![0];
      expect(first).toBe(index.domainClasses[index.domain[row]!]);
      expect(Object.values(vote.domains).reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 5);
    }
  });

  it("routes Polish law on the storage index and mmlw, another country's law only on its pack's own index and e5", async () => {
    expect(routingModelFor(ROUTING_MODEL_FILES[0]!.sha256)?.key).toBe("mmlw");
    expect(routingModelFor(E5_FILES[0]!.sha256)?.key).toBe("e5");
    expect(routingModelFor("unknown")).toBeNull();
    const saved = { country: process.env.LEX_JURISDICTION_COUNTRY, pack: process.env.LEX_JURISDICTION_PACK };
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-routing-pack-"));
    try {
      registerJurisdictionCorpus(root);
      process.env.LEX_JURISDICTION_COUNTRY = "PL";
      expect(jurisdictionIndexBase()).toMatch(/storage[\\/]routing-semantic-index$/);
      process.env.LEX_JURISDICTION_COUNTRY = "FR";
      process.env.LEX_JURISDICTION_PACK = "prawo-francuskie";
      const base = path.join(root, "prawo-francuskie", "routing", "semantic-index");
      expect(jurisdictionIndexBase()).toBe(base);
      // No index in the pack yet: no vote (the Polish index would name a Polish module).
      setSemanticRouting({ indexBase: jurisdictionIndexBase, modelReady: () => true, embedder: stub(async () => [new Float32Array(384)]) });
      expect(await semanticRouting("Mon voisin a inondé mon appartement.")).toBeNull();
      // The pack ships an e5 index with its own domains: the vote names them.
      fs.mkdirSync(path.dirname(base), { recursive: true });
      const row = new Int8Array(384);
      row[0] = 127;
      fs.writeFileSync(`${base}.bin`, Buffer.concat([Buffer.from(row.buffer), Buffer.from(new Float32Array([1 / 127]).buffer)]));
      fs.writeFileSync(`${base}.json`, JSON.stringify({ model: E5_FILES[0]!.sha256, dimensions: 384, k: 15, rows: 1, domainClasses: ["fr-02"], domain: [0] }));
      const query = new Float32Array(384);
      query[0] = 1;
      setSemanticRouting({ indexBase: jurisdictionIndexBase, modelReady: () => true, embedder: stub(async () => [query]) });
      expect((await semanticRouting("Mon voisin a inondé mon appartement."))?.domains).toEqual({ "fr-02": 1 });
    } finally {
      if (saved.country === undefined) delete process.env.LEX_JURISDICTION_COUNTRY;
      else process.env.LEX_JURISDICTION_COUNTRY = saved.country;
      if (saved.pack === undefined) delete process.env.LEX_JURISDICTION_PACK;
      else process.env.LEX_JURISDICTION_PACK = saved.pack;
      registerJurisdictionCorpus(CORPUS);
    }
  });

  it("leaves a domain a strong phrase settled; weighs the vote with the classifier otherwise, keeping the criminal qualifier", () => {
    const strong = "Chcę rozwodu z orzeczeniem o winie męża i alimentów na dzieci.";
    const plain = rankDomains(registry, flash, strong);
    expect(plain[0]?.strong).toBe(true);
    expect(rankDomains(registry, flash, strong, 2, { "dr-13": 1 })).toEqual(plain);

    const loose = "Babcia zmarła, a w szufladzie znaleźliśmy kartkę napisaną jej ręką, że dom ma dostać wnuczka.";
    expect(rankDomains(registry, flash, loose)).toEqual([]);
    const voted = rankDomains(registry, flash, loose, 2, { "dr-02": 0.9, "dr-12": 0.1 });
    expect(voted[0]?.skill).toMatch(/^dr-02-/);
    expect(voted[0]?.strong).toBe(false);
    expect(voted[0]?.matched[0]).toMatch(/^podobne sprawy \(pewność \d+%\)$/);
    expect(voted.length).toBeLessThanOrEqual(2);

    const criminal = "Syn po imprezie wsiadł za kółko, zatrzymali go, miał prawie promil. Co mu grozi?";
    const ranked = rankDomains(registry, flash, criminal, 2, { "dr-09": 1 });
    expect(ranked.some((row) => row.skill.startsWith("dr-03-"))).toBe(true);
  });

  it("goes without the vote when the model is missing, the worker fails or answers too late, or another country's law is chosen", async () => {
    let installs = 0;
    setSemanticRouting({ index, modelReady: () => false, installModel: () => void installs++, embedder: stub(async () => [rowVector(index, 0)]) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.")).toBeNull();
    expect(installs).toBe(1);
    setSemanticRouting({ index, modelReady: () => false, indexBase: () => null, installModel: () => void installs++, embedder: stub(async () => [rowVector(index, 0)]) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.")).toBeNull();
    expect(installs).toBe(1);
    setSemanticRouting({ index, modelReady: () => true, embedder: stub(async () => Promise.reject(new Error("SEMANTIC_WORKER_EXITED"))) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.")).toBeNull();
    setSemanticRouting({ index, modelReady: () => true, embedder: stub(() => new Promise((resolve) => setTimeout(() => resolve([rowVector(index, 0)]), 200))) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.", 20)).toBeNull();
    setSemanticRouting({ index: null, modelReady: () => true, embedder: stub(async () => [rowVector(index, 0)]) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.")).toBeNull();
    // Another country's law chosen in Settings: the index names Polish modules, so no vote.
    setSemanticRouting({ index, modelReady: () => true, indexBase: () => null, embedder: stub(async () => [rowVector(index, 0)]) });
    expect(await semanticRouting("Sąsiad zalał mi mieszkanie.")).toBeNull();
    let calls = 0;
    setSemanticRouting({ index, modelReady: () => true, embedder: stub(async () => (calls++, [rowVector(index, 0)])) });
    const vote = await semanticRouting("Sąsiad zalał mi mieszkanie.");
    expect(Object.keys(vote!.domains)[0]).toBe(index.domainClasses[index.domain[0]!]);
    await semanticRouting("Sąsiad zalał mi mieszkanie.");
    expect(calls).toBe(1);
  });

  // 2026-12-13: p1 is the sample the variant was chosen on, p2 was written after the choice.
  // Without the vote: p1 53% / 59%, p2 72% / 73%; e5: p1 80% / 88%, p2 90% / 90%; mmlw: p1 85% / 93%, p2 92% / 95%.
  it("routes matters worded unlike the phrases (the question's vector stored in the fixture)", () => {
    const router = new TurnRouter(CORPUS);
    const score = (part: string) => {
      const cases = paraphrases.filter((item) => item.variant.startsWith(part));
      let first = 0;
      let two = 0;
      for (const item of cases) {
        const domains = router.route(item.q, semanticVote(index, vector(item.vec))).domains.map((name) => name.slice(0, 5));
        if (domains[0] === item.dr) first += 1;
        if (domains.slice(0, 2).includes(item.dr)) two += 1;
      }
      return { first: first / cases.length, two: two / cases.length, total: cases.length };
    };
    const p1 = score("p1");
    const p2 = score("p2");
    expect(p1.total).toBe(100);
    expect(p2.total).toBe(60);
    expect(p1.first).toBeGreaterThanOrEqual(0.84);
    expect(p1.two).toBeGreaterThanOrEqual(0.92);
    expect(p2.first).toBeGreaterThanOrEqual(0.9);
    expect(p2.two).toBeGreaterThanOrEqual(0.93);
  }, 60_000);

  // 2026-12-15: legal-language situations (dr-situations-legal.txt), the third never put in the index;
  // one variant each with the pack's test frames. Old index 81.3% / 90.3%, new 82.3% / 91.1%.
  it("routes the held-out legal-language situations", () => {
    const router = new TurnRouter(CORPUS);
    const legal = (JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-legal-test.json"), "utf8")) as { cases: Paraphrase[] }).cases;
    let first = 0;
    let two = 0;
    for (const item of legal) {
      const domains = router.route(item.q, semanticVote(index, vector(item.vec))).domains.map((name) => name.slice(0, 5));
      if (domains[0] === item.dr) first += 1;
      if (domains.slice(0, 2).includes(item.dr)) two += 1;
    }
    expect(legal).toHaveLength(497);
    expect(first / legal.length).toBeGreaterThanOrEqual(0.81);
    expect(two / legal.length).toBeGreaterThanOrEqual(0.9);
  }, 60_000);

  // 2026-12-16: 50 questions per domain written from the domain descriptions and act maps only.
  // Router alone 84.1% (alt counted). At margin 0.2 the arbiter was asked in 299 (right domain among
  // the candidates in 278): candidates only 93.1%, all domains + rules 94.6%; at 0.3 in 372, 95.5%.
  it("routes the 50-per-domain test and gives the arbiter the right domain among its candidates", () => {
    const router = new TurnRouter(CORPUS);
    const cases = (JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-dr-50.json"), "utf8")) as { cases: Array<{ q: string; dr: string; alt: string[]; vec: string }> }).cases;
    let right = 0;
    let asked = 0;
    let covered = 0;
    for (const item of cases) {
      const vote = semanticVote(index, vector(item.vec));
      const ranked = router.route(item.q, vote).domains;
      const ok = (code: string | undefined) => code === item.dr || (code !== undefined && item.alt.includes(code));
      const best = Object.entries(vote.domains).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (ok(ranked[0]?.slice(0, 5) ?? best)) right += 1;
      const candidates = borderlineCandidates(vote.domains, ranked);
      if (!candidates) continue;
      asked += 1;
      if (candidates.some(ok)) covered += 1;
    }
    expect(cases).toHaveLength(800);
    expect(right / cases.length).toBeGreaterThanOrEqual(0.83);
    expect(covered / asked).toBeGreaterThanOrEqual(0.92);
  }, 60_000);

  // The executive skill stays with the routing table (the vote turned plain questions into tasks).
  // Measured as it is, so a change of the table is seen: 2026-12-13 62 of 100.
  it("keeps the executive skill of requests worded unlike the table at its measured level", () => {
    const router = new TurnRouter(CORPUS);
    const cases = (JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-paraphrase-executive.json"), "utf8")) as { cases: Array<{ q: string; skill: string | null }> }).cases;
    const right = cases.filter((item) => router.route(item.q).executive === item.skill).length;
    expect(cases).toHaveLength(100);
    expect(right).toBeGreaterThanOrEqual(60);
  }, 60_000);

  it("names the domain by meaning in a chat turn with no routing phrase, on the question as typed", async () => {
    const seen: string[] = [];
    const question = "Babcia zmarła, a w szufladzie znaleźliśmy kartkę napisaną jej ręką, że dom ma dostać wnuczka. Ciotki mówią, że to nieważne.";
    const known = paraphrases.find((item) => item.q === question)!;
    setSemanticRouting({ index, modelReady: () => true, embedder: stub(async (texts) => (seen.push(...texts), [vector(known.vec)])) });
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "sim",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(request) {
        calls.push(request);
        return { fullText: "Odpowiedź symulowana." };
      }
    });
    await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: `Użytkownik: ${question}`,
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-01-ustroj-konstytucyjny-i-zrodla-prawa",
      modelSelectsSkills: true,
      mode: "PRAWNIK"
    } as never);
    expect(seen.some((text) => text.includes("Babcia zmarła"))).toBe(true);
    const prompt = calls.map((call) => call.systemPrompt).join("\n");
    expect(prompt).toMatch(/podobne sprawy \(pewność \d+%\)/);
    expect(prompt).toMatch(/dr-02-prawo-cywilne/);
  }, 30_000);

  // 2026-12-24: a strong phrase ("skazany" -> criminal law) the similar cases contradict (a state decoration) was
  // taken as settled; now both domains go to the model, none marked as settled.
  it("a strong phrase contradicted by the meaning settles no domain", async () => {
    const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/routing-dr-50.json"), "utf8")) as { cases: Array<{ id: string; q: string; vec: string }> };
    const item = cases.find((entry) => entry.id === "t047")!;
    expect(rankDomains(registry, flash, item.q)[0]).toMatchObject({ strong: true });
    setSemanticRouting({ index, modelReady: () => true, embedder: stub(async () => [vector(item.vec)]) });
    const calls: ProviderStreamParams[] = [];
    const providers = new ProviderRegistry();
    providers.register({
      id: "openai",
      label: "sim",
      capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
      async stream(request) {
        calls.push(request);
        return { fullText: "Odpowiedź symulowana." };
      }
    });
    await new SafeSessionExecutor(registry, new ProviderGateway(providers)).execute({
      query: `Użytkownik: ${item.q}`,
      provider: "openai",
      model: "account/openai/default",
      primarySkill: "dr-02-prawo-cywilne-rodzinne-gospodarcze",
      modelSelectsSkills: true,
      mode: "PRAWNIK"
    } as never);
    const prompt = calls.map((call) => call.systemPrompt).join("\n");
    expect(prompt).toContain("podobne sprawy");
    expect(prompt).toMatch(/dr-01-ustroj/);
  }, 30_000);

  it("a country sharing the Polish grid votes on the Polish index, in its own codes", async () => {
    const saved = { country: process.env.LEX_JURISDICTION_COUNTRY, pack: process.env.LEX_JURISDICTION_PACK };
    try {
      registerJurisdictionCorpus(CORPUS);
      process.env.LEX_JURISDICTION_COUNTRY = "RW";
      process.env.LEX_JURISDICTION_PACK = "prawo-rwandyjskie";
      expect(jurisdictionIndexBase()).toMatch(/storage[\\/]routing-semantic-index$/);
      setSemanticRouting({ indexBase: jurisdictionIndexBase, modelReady: () => true, embedder: stub(async () => [rowVector(index, 0)]) });
      const domains = Object.keys((await semanticRouting("Pracodawca nie wypłacił pensji."))!.domains);
      expect(domains[0]).toBe(index.domainClasses[index.domain[0]!]!.replace("dr-", "rw-"));
      expect(domains.every((code) => code.startsWith("rw-"))).toBe(true);
    } finally {
      for (const [name, value] of [["LEX_JURISDICTION_COUNTRY", saved.country], ["LEX_JURISDICTION_PACK", saved.pack]] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
