import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readRoutingCases, routingCasesFile, routingForeignFile, routingPackFile } from "../src/bielik-routing-eval.js";
import { augmentRoutingCases } from "../src/routing-augment.js";
import { runRoutingBenchmark, TurnRouter, type RoutingCase } from "../src/routing-benchmark.js";
import { ROUTING_TRAIN_PACKED } from "../src/routing-corpus-train.js";
import { learnedRoute } from "../src/routing-learned.js";
import { patternMaterialsRoute } from "../src/routing-materials.js";

// A foreign sample of 1 000 tasks (2026-12-11): matters and requests written for this test only, in
// frames none of the corpora uses (a client's e-mail, a meeting note, colloquial without diacritics,
// urgent). Part DR: 40 per module; part WYKONAWCZY: 30 per executive skill.
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
type ForeignCase = RoutingCase & { part: "DR" | "WYKONAWCZY" };
// storage/routing-foreign-cases.json: also the "obca próbka" of the Bielik routing evaluation.
const cases = readRoutingCases(routingForeignFile()) as unknown as ForeignCase[];
const router = new TurnRouter(CORPUS);
const norm = (text: string) => text.toLowerCase().replace(/\W+/gu, " ").trim();

describe("routing of a foreign sample of 1 000 tasks", () => {
  it("is foreign: no sentence of it in the training packs", () => {
    const trained = new Set<string>();
    for (const item of [...readRoutingCases(routingCasesFile()), ...readRoutingCases(routingPackFile())]) trained.add(norm(item.q));
    // The 100 000 cases of the learned classifier: [id, message, ...].
    const packed = JSON.parse(gunzipSync(Buffer.from(ROUTING_TRAIN_PACKED, "base64")).toString("utf8")) as { train: Array<[number, string]>; testV1: Array<[number, string]> };
    for (const item of [...packed.train, ...packed.testV1]) trained.add(norm(item[1]));
    // Bielik's extra cases (framings, compositions per skill) are training too.
    const base = [...readRoutingCases(routingCasesFile()).filter((item) => !item.holdout), ...readRoutingCases(routingPackFile())];
    for (const item of augmentRoutingCases(base)) trained.add(norm(item.q));
    expect(trained.size).toBeGreaterThan(100_000);
    expect(cases).toHaveLength(1000);
    expect(cases.filter((item) => trained.has(norm(item.q))).map((item) => item.q)).toEqual([]);
  });

  it("report", () => {
    const dr = runRoutingBenchmark(router, cases.filter((item) => item.part === "DR"));
    const executive = runRoutingBenchmark(router, cases.filter((item) => item.part === "WYKONAWCZY"));
    // The live route: the patterns, corrected by the learned classifier where it is sure.
    const final: Record<string, { total: number; ok: number }> = {};
    const finalFailures: Array<{ q: string; expected: string; patterns: string; final: string }> = [];
    let changed = 0;
    for (const item of cases.filter((entry) => entry.part === "WYKONAWCZY")) {
      const patterns = patternMaterialsRoute(item.q, [], (text) => {
        const primary = router.route(text).executive;
        return primary ? { primary } : null;
      });
      const learned = learnedRoute(item.q, [], patterns);
      if (learned?.changed) changed += 1;
      const skill = learned?.changed ? learned.route.skill : patterns.skill;
      const bucket = (final[item.skill!] ??= { total: 0, ok: 0 });
      bucket.total += 1;
      if (skill === item.skill) bucket.ok += 1;
      else finalFailures.push({ q: item.q, expected: item.skill!, patterns: patterns.skill ?? "brak (odpowiedź)", final: skill ?? "brak (odpowiedź)" });
    }
    const out = process.env.FOREIGN_REPORT;
    if (out) fs.writeFileSync(out, JSON.stringify({ dr, executive, final, finalFailures, changed }, null, 1));
    expect(dr.total + executive.total).toBe(1000);
  }, 300_000);
});
