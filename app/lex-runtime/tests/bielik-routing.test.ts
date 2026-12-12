import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BielikRoutingEvaluator, evaluationSample, readRoutingCases, scoreRoutingCase, type RoutingCase } from "../src/bielik-routing-eval.js";
import { BielikTrainer, applyTrainingLine, buildTrainingDataset, trainingProgress, type TrainingStatus } from "../src/bielik-training.js";
import { routingTrainingExamples, shortCatalogModel } from "../src/model-auto-routing.js";
import { LexSkillRegistry } from "../src/registry.js";
import { bielikRoutingModel, configureSkillRouting, setBielikRoutingResolver, setSkillRouter, skillRouter, skillRouterModel } from "../src/skill-routing-settings.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

describe("Bielik routing matters and skills: training data", () => {
  it("the shipped cases are the routing fixtures, with the holdout kept apart", () => {
    const cases = readRoutingCases();
    expect(cases.length).toBeGreaterThan(1_500);
    expect(cases.filter((item) => item.holdout).length).toBeGreaterThan(150);
    expect(new Set(cases.map((item) => item.id)).size).toBe(cases.length);
  });

  it("the short catalog: the skill names alone, and the model trained on it is routed with it", () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const cases: RoutingCase[] = [{ id: "a", q: "Pracodawca zwolnił mnie dyscyplinarnie bez podania przyczyny, a ja mam umowę na czas nieokreślony od 2019 r. Chcę napisać odwołanie do sądu pracy.", legal: true, dr: "dr-04", dr2: null, skill: "pisma-procesowe-v3" }];
    const [[, full]] = routingTrainingExamples(registry, cases) as unknown as [[string, { messages: Array<{ content: string }> }]];
    const [[, short]] = routingTrainingExamples(registry, cases, { shortCatalog: true }) as unknown as [[string, { messages: Array<{ content: string }> }]];
    expect(short.messages[0]!.content).toContain("- dr-04-prawo-pracy-zus-swiadczenia\n");
    expect(short.messages[0]!.content).toContain("pisma-procesowe-v3");
    expect(short.messages[0]!.content).not.toContain(" :: ");
    expect(short.messages[0]!.content.length).toBeLessThan(full.messages[0]!.content.length * 0.6);
    expect(short.messages[2]).toEqual(full.messages[2]);
    expect(shortCatalogModel("local/bielik-11b-v3.2-lex-ks-20261211-101500-q4km")).toBe(true);
    expect(shortCatalogModel("local/bielik-11b-v3.2-lex-20261211-101500-q4km")).toBe(false);
    expect(bielikRoutingModel).toBeTypeOf("function");
  });

  it("an example is the router's own prompt and the expected JSON decision", () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const cases: RoutingCase[] = [
      { id: "a", q: "Pracodawca zwolnił mnie dyscyplinarnie bez podania przyczyny, a ja mam umowę na czas nieokreślony od 2019 r. i nigdy nie dostałem upomnienia. Chcę napisać odwołanie do sądu pracy.", legal: true, dr: "dr-04", dr2: null, skill: "pisma-procesowe-v3" },
      { id: "b", q: "Jak upiec chleb na zakwasie?", legal: false, dr: null, skill: null },
      { id: "c", q: "Pytanie o nieistniejącą dziedzinę.", legal: true, dr: "dr-99", skill: null }
    ];
    const examples = routingTrainingExamples(registry, cases);
    expect(examples.map(([key]) => key)).toEqual(["routing:a", "routing:b"]);
    const [, first] = examples[0]!;
    expect(first.messages[0]!.content).toContain("# LEX MACHINA — MODEL ROUTER AUTO");
    expect(first.messages[0]!.content).toContain("dr-04-prawo-pracy-zus-swiadczenia");
    expect(JSON.parse(first.messages[2]!.content)).toEqual({
      legal: true,
      primarySkill: "dr-04-prawo-pracy-zus-swiadczenia",
      domainSkills: ["dr-04-prawo-pracy-zus-swiadczenia"],
      executionSkills: ["pisma-procesowe-v3"],
      workflowExecutionSkill: "pisma-procesowe-v3"
    });
    expect(examples[1]![1].messages[2]!.content).toBe('{"legal":false}');
  });

  it("routing examples go into the dataset, repeated in train next to the RAG", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-routing-ds-"));
    const example = (id: string) => [`routing:${id}`, { messages: [{ role: "system" as const, content: "S" }, { role: "user" as const, content: id }, { role: "assistant" as const, content: "{}" }] }] as [string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }];
    const routingExamples = () => Array.from({ length: 40 }, (_, index) => example(String(index)));
    const onlyRouting = await buildTrainingDataset({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), outDir: path.join(root, "a"), rag: false, routing: true, routingExamples, materialsRouting: false });
    expect(onlyRouting.sources.routing).toBe(40);
    expect(onlyRouting.train + onlyRouting.valid).toBe(40);
    expect(onlyRouting.valid).toBeGreaterThan(0);
    const mixed = await buildTrainingDataset({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), outDir: path.join(root, "b"), rag: true, routing: true, routingExamples, materialsRouting: false, mechanicsCounts: { hardgate: 0, verify: 0, steps: 0 } });
    expect(mixed.train).toBe(onlyRouting.train * 3);
    // BOTH also brings the mechanics of work (bielik-mechanics.ts).
    const withMechanics = await buildTrainingDataset({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), outDir: path.join(root, "e"), rag: true, routing: true, routingExamples, materialsRouting: false, mechanicsCounts: { hardgate: 5, verify: 5, steps: 5 } });
    expect(withMechanics.sources.mechanics).toBeGreaterThanOrEqual(5);
    const off = await buildTrainingDataset({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), outDir: path.join(root, "c"), rag: false, routing: false, routingExamples });
    expect(off.train + off.valid).toBe(0);
    // By default routing also brings the corpus of requests with files (model-routing.ts).
    const both = await buildTrainingDataset({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), outDir: path.join(root, "d"), rag: false, routing: true, routingExamples });
    expect(both.sources.routing).toBeGreaterThan(40);
  }, 60_000); // the whole dataset: 100 000 routing examples with files (2026-12-11)
});

describe("Bielik routing: measurement on held-out cases", () => {
  const decision = (primarySkill: string, executionSkills: string[] = []) => ({ legal: true, primarySkill, domainSkills: [primarySkill], executionSkills, workflowExecutionSkill: null });

  it("scores the gate, the main domain (alternatives accepted) and the execution skill", () => {
    const item: RoutingCase = { id: "x", q: "q", legal: true, dr: "dr-02", alt: ["dr-16"], skill: "pisma-procesowe-v3" };
    expect(scoreRoutingCase(item, decision("dr-16-pisma-strategia-dowody-orzecznictwo", ["pisma-procesowe-v3"]))).toEqual({ gate: true, primary: true, execution: true });
    expect(scoreRoutingCase(item, decision("dr-04-prawo-pracy-zus-swiadczenia"))).toEqual({ gate: true, primary: false, execution: false });
    expect(scoreRoutingCase(item, null)).toEqual({ gate: false, primary: false, execution: false });
    expect(scoreRoutingCase({ id: "n", q: "q", legal: false, dr: null, skill: null }, { ...decision("dr-01"), legal: false })).toEqual({ gate: true, primary: null, execution: null });
  });

  it("samples the holdout evenly and reports the result", async () => {
    const cases: RoutingCase[] = Array.from({ length: 10 }, (_, index) => ({ id: `h${index}`, q: `q${index}`, legal: index % 5 !== 0, dr: "dr-02", skill: null, holdout: index < 8 }));
    expect(evaluationSample(cases, 4).map((item) => item.id)).toEqual(["h0", "h2", "h4", "h6"]);
    const evaluator = new BielikRoutingEvaluator(async (query) => {
      if (query === "q3") throw new Error("AUTO_ROUTING_INVALID_MODEL_OUTPUT");
      return query === "q0" || query === "q5" ? { ...decision("dr-02"), legal: false } : decision("dr-02-prawo-cywilne-rodzinne-gospodarcze");
    }, () => cases);
    const result = await evaluator.run("local/bielik-11b-v3-q4km", evaluationSample(cases, 8));
    expect(result).toMatchObject({ cases: 8, failed: 1, legalGate: { ok: 7, total: 8 }, primaryDomain: { ok: 5, total: 6 } });
    expect(result.misses).toEqual([{ id: "h3", expected: "dr-02 -", got: "błąd" }]);
  });

  it("stops at once when the model cannot run at all", async () => {
    const cases: RoutingCase[] = [{ id: "h", q: "q", legal: true, dr: "dr-02", skill: null, holdout: true }, { id: "i", q: "q", legal: true, dr: "dr-02", skill: null, holdout: true }];
    const evaluator = new BielikRoutingEvaluator(async () => {
      throw new Error("LOCAL_MODEL_UNKNOWN");
    }, () => cases);
    evaluator.start("local/bielik-11b-v3-q4km", 10);
    for (let i = 0; i < 50 && evaluator.status().running; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(evaluator.status()).toMatchObject({ running: false, done: 0, error: "LOCAL_MODEL_UNKNOWN" });
  });
});

describe("routing setting", () => {
  it("session by default; Bielik with the installed newest or a chosen one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-skill-router-"));
    configureSkillRouting(dir);
    try {
      expect(skillRouter()).toBe("session");
      setSkillRouter("bielik");
      setBielikRoutingResolver(() => "local/bielik-11b-v3.2-q4km");
      expect(bielikRoutingModel()).toBe("local/bielik-11b-v3.2-q4km");
      setSkillRouter("bielik", "local/bielik-11b-v3-lex-20261130-101500-q4km");
      expect(skillRouterModel()).toBe("local/bielik-11b-v3-lex-20261130-101500-q4km");
      expect(bielikRoutingModel()).toBe("local/bielik-11b-v3-lex-20261130-101500-q4km");
      setSkillRouter("bielik", "local/mistral-nemo-12b-lex-20261210-101500-q4km");
      expect(skillRouterModel()).toBe("local/mistral-nemo-12b-lex-20261210-101500-q4km");
      expect(() => setSkillRouter("bielik", "openai/gpt-x")).toThrow("SKILL_ROUTING_MODEL_INVALID");
    } finally {
      setBielikRoutingResolver(null);
      configureSkillRouting(null);
    }
  });
});

describe("training progress and resuming an interrupted run", () => {
  it("overall percent by stage and the time left at the current pace", () => {
    expect(trainingProgress({ phase: "DATASET", step: 0, totalSteps: 0 }, null)).toMatchObject({ stage: 1, stages: 4, percent: 0, etaSeconds: null });
    const half = trainingProgress({ phase: "TRAINING", step: 60, totalSteps: 120 }, { step: 10, at: 0 }, 50_000);
    expect(half).toMatchObject({ stage: 2, percent: 45.5 });
    // 1 s per step: 60 steps left plus a tenth of the run for merging and converting.
    expect(half.etaSeconds).toBe(72);
    expect(trainingProgress({ phase: "DONE", step: 120, totalSteps: 120 }, null)).toMatchObject({ stage: 4, percent: 100 });
  });

  it("reads where a resumed run picked up", () => {
    const status = { phase: "TRAINING", step: 0, totalSteps: 0, loss: null, validLoss: null, log: [] } as unknown as TrainingStatus;
    applyTrainingLine(status, "BIELIK_TRAIN:RESUME:stage=TRAINING;checkpoint=checkpoint-40");
    expect(status.resumedFrom).toBe("TRAINING checkpoint-40");
    applyTrainingLine(status, "BIELIK_TRAIN:RESUME:stage=MERGING");
    expect(status).toMatchObject({ phase: "MERGING", resumedFrom: "MERGING" });
  });

  it.skipIf(process.platform === "win32")("a cancelled run continues in its folder with --resume, keeping its dataset", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-train-resume-"));
    const calls = path.join(root, "calls.txt");
    // A stand-in for Python: the first run stops at step 2 of 4 (and waits), the resumed one finishes.
    const fake = path.join(root, "python");
    fs.writeFileSync(fake, `#!/bin/sh
if [ "$2" = "--check" ]; then echo '{"torch":true,"cuda":true,"gpu":24,"missing":[]}'; exit 0; fi
echo "$@" >> "${calls}"
RESUME=0
for a in "$@"; do [ "$a" = "--resume" ] && RESUME=1; done
while [ $# -gt 0 ]; do [ "$1" = "--out" ] && OUT="$2"; shift; done
if [ $RESUME = 0 ]; then echo "BIELIK_TRAIN:STEP:step=2;total=4;loss=2.0"; sleep 30; exit 1; fi
echo "BIELIK_TRAIN:RESUME:stage=TRAINING;checkpoint=checkpoint-2"
echo "BIELIK_TRAIN:STEP:step=4;total=4;loss=1.0"
echo "BIELIK_TRAIN:PHASE:phase=CONVERTING"
printf 'GGUF' > "$OUT/bielik-lex.Q4_K_M.gguf"
`, { mode: 0o755 });
    const base = path.join(root, "base"), llama = path.join(root, "llama");
    fs.mkdirSync(base); for (const file of ["config.json", "tokenizer_config.json", "model.safetensors"]) fs.writeFileSync(path.join(base, file), "{}");
    fs.mkdirSync(llama); fs.writeFileSync(path.join(llama, "convert_hf_to_gguf.py"), "");
    const routingExamples = () => [["routing:1", { messages: [{ role: "system" as const, content: "S" }, { role: "user" as const, content: "q" }, { role: "assistant" as const, content: "{}" }] }] as [string, { messages: Array<{ role: "system" | "user" | "assistant"; content: string }> }]];
    const sources = () => ({ coreLawDir: path.join(root, "none"), caseLawDir: path.join(root, "none2"), routingExamples });
    const trainer = new BielikTrainer(sources, path.join(root, "runs"), { ...process.env, LEX_TRAIN_PYTHON: fake });
    const settings = { baseModelDir: base, llamaCppDir: llama, epochs: 1, learningRate: 1e-4, loraRank: 16, quantization: "Q4_K_M" as const, rag: false, routing: true };
    await trainer.start(settings);
    await trainer.launched();
    for (let i = 0; i < 100 && trainer.status().step < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(trainer.status()).toMatchObject({ phase: "TRAINING", step: 2, totalSteps: 4, progress: { stage: 2, percent: 45.5 } });
    trainer.cancel();
    expect(trainer.status()).toMatchObject({ phase: "CANCELLED", resumable: { phase: "CANCELLED", step: 2, totalSteps: 4 } });

    // A new trainer (the application restarted) finds the run and resumes it.
    const again = new BielikTrainer(sources, path.join(root, "runs"), { ...process.env, LEX_TRAIN_PYTHON: fake });
    const runDir = again.status().resumable!.runDir;
    await again.resume();
    await again.launched();
    for (let i = 0; i < 100 && again.status().phase !== "DONE" && again.status().phase !== "FAILED"; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(again.status()).toMatchObject({ phase: "DONE", runDir, resumedFrom: "TRAINING checkpoint-2", resumable: null });
    const lines = fs.readFileSync(calls, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("--resume");
    expect(lines[1]).toContain(`--out ${runDir}`);
    expect(lines[1]).toContain("--max-length 4096");
    await expect(again.resume()).rejects.toThrow("TRAIN_NOTHING_TO_RESUME");
  }, 60_000); // the whole dataset: 100 000 routing examples with files (2026-12-11)
});
