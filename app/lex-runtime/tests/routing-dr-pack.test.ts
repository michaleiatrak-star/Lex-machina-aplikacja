import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildTrainingDataset } from "../src/bielik-training.js";
import { readRoutingCases, routingPackFile } from "../src/bielik-routing-eval.js";
import { DOMAIN_CLASSIFIER } from "../src/domain-classifier-weights.js";
import { runRoutingBenchmark, TurnRouter, type RoutingCase } from "../src/routing-benchmark.js";

// The DR pack (build-dr-pack.py, 2026-12-11): 2 000 kazusów per module for training, 100 per module
// for a test built from other situations and frames. The programmatic domain choice learns from it
// (domain-learned.ts), Bielik's routing training reads it once (not repeated as the hand cases).
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const pack = readRoutingCases(routingPackFile());
const test = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "routing-dr-pack-test.json"), "utf8")) as RoutingCase[];
const rate = (bucket: { total: number; ok: number }) => bucket.ok / bucket.total;

describe("DR pack", () => {
  it("2 000 training cases for each of the 16 modules, a disjoint test of 100 each", () => {
    expect(pack).toHaveLength(32_000);
    const per = new Map<string, number>();
    for (const item of pack) per.set(item.dr!, (per.get(item.dr!) ?? 0) + 1);
    expect([...per.keys()].sort()).toEqual(Array.from({ length: 16 }, (_, index) => `dr-${String(index + 1).padStart(2, "0")}`));
    expect([...per.values()].every((count) => count === 2_000)).toBe(true);
    expect(new Set(pack.map((item) => item.id)).size).toBe(32_000);
    expect(pack.every((item) => item.legal && !item.holdout && item.id.startsWith("drp-"))).toBe(true);
    expect(test).toHaveLength(1_600);
    const learned = new Set(pack.map((item) => item.q));
    expect(test.filter((item) => learned.has(item.q))).toEqual([]);
  });

  it("goes into Bielik's training once, the hand cases three times", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-drp-"));
    const example = (id: string) => [`routing:${id}`, { messages: [{ role: "user" as const, content: id }, { role: "assistant" as const, content: "{}" }] }] as [string, never];
    const manifest = await buildTrainingDataset({
      coreLawDir: path.join(root, "none"),
      caseLawDir: path.join(root, "none"),
      outDir: root,
      scope: "BOTH",
      materialsRouting: false,
      maxCaseLaw: 0,
      routingExamples: () => [example("drp-04-0001"), example("m1-001")],
      validShare: 0
    } as never);
    const lines = fs.readFileSync(path.join(root, "train.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).messages[0].content);
    const valid = fs.existsSync(path.join(root, "valid.jsonl")) ? fs.readFileSync(path.join(root, "valid.jsonl"), "utf8") : "";
    // Each goes to train or (a tenth) to validation; in train the pack case once, the hand case three times.
    if (!valid.includes("drp-04-0001")) expect(lines.filter((line) => line === "drp-04-0001")).toHaveLength(1);
    if (!valid.includes("m1-001")) expect(lines.filter((line) => line === "m1-001")).toHaveLength(3);
    expect(manifest.sources.routing).toBe(2);
  });
});

describe("programmatic domain choice learned from the DR pack", () => {
  const report = runRoutingBenchmark(
    new TurnRouter(CORPUS),
    test.map(({ skill: _skill, ...item }) => item)
  );

  it("ships the classifier", () => {
    expect(DOMAIN_CLASSIFIER.classes).toHaveLength(16);
  });

  // Measured 2026-12-11 on the pack's test (other situations, other frames): rules alone 67.8% top-1,
  // with the classifier 71.5%; floors a little below to catch regressions.
  it("chooses the module of kazusy it never saw better than the phrases alone", () => {
    expect(rate(report.domainTop1)).toBeGreaterThanOrEqual(0.7);
    expect(rate(report.domainTop2)).toBeGreaterThanOrEqual(0.79);
    expect(rate(report.legalGate.legalSkipped)).toBeGreaterThanOrEqual(0.99);
  });
});
