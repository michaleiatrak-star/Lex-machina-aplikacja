import path from "node:path";
import { describe, expect, it } from "vitest";
import { decideTask } from "../src/task-routing.js";
import { patternMaterialsRoute, sameRoute } from "../src/routing-materials.js";
import { routingCorpus, routingExamples } from "../src/model-routing.js";
import { TurnRouter } from "../src/routing-benchmark.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const read = (split: "train" | "test") => routingCorpus(split);
const router = new TurnRouter(CORPUS) as unknown as { routes: never; matrix: never; redaction: never; simple: never };
const decide = (message: string, kinds: Parameters<typeof decideTask>[3]) => decideTask(router.routes, router.matrix, message, kinds, router.redaction, router.simple);

describe("routing z plikami: korpus testowy (2026-12-10)", () => {
  const cases = read("test");
  const results = cases.map((item) => ({ item, got: patternMaterialsRoute(item.message, item.materials, decide, item.stage) }));
  const ok = results.filter(({ item, got }) => sameRoute(item.label, got));
  const failures = results.filter(({ item, got }) => !sameRoute(item.label, got));

  it("raport trafności routingu wzorcami", () => {
    const byClass = new Map<string, { total: number; ok: number }>();
    for (const { item, got } of results) {
      const bucket = byClass.get(item.label.class) ?? { total: 0, ok: 0 };
      bucket.total += 1;
      if (sameRoute(item.label, got)) bucket.ok += 1;
      byClass.set(item.label.class, bucket);
    }
    const stageRisk = new Map<string, { total: number; lost: number }>();
    for (const { item, got } of results) {
      if (!item.stage || !item.label.class.startsWith("ETAP:")) continue;
      const bucket = stageRisk.get(item.stage) ?? { total: 0, lost: 0 };
      bucket.total += 1;
      if (!sameRoute(item.label, got)) bucket.lost += 1;
      stageRisk.set(item.stage, bucket);
    }
    for (const [stage, bucket] of stageRisk) console.log("STAGE_RISK", stage, `${bucket.lost}/${bucket.total}`);
    console.log(`ROUTING_MATERIALS ${ok.length}/${cases.length}`, JSON.stringify(Object.fromEntries(byClass)));
    for (const { item, got } of failures.slice(0, 40)) console.log("MISS", item.label.class, JSON.stringify(got), "|", item.message.slice(0, 90), "|", item.materials.map((m) => m.name).join(","));
    expect(cases.length).toBe(2000);
  });

  it("korpus treningowy: 20 000 oznaczonych spraw, rozłączny z testowym, w formacie treningu Bielika", () => {
    const train = read("train");
    expect(train).toHaveLength(20000);
    expect(train.filter((item) => item.materials.length > 0).length).toBeGreaterThan(17000);
    const testMessages = new Set(cases.map((item) => item.message));
    expect(train.filter((item) => testMessages.has(item.message)).length).toBe(0);
    const [, first] = routingExamples().next().value!;
    expect(JSON.parse(first.messages[2]!.content)).toEqual({ form: train[0]!.label.form, skill: train[0]!.label.skill, pipeline: train[0]!.label.pipeline });
  });

  it("prośba o pismo procesowe z pozwem w aktach idzie torem etapowym (test pism 2026-12-10)", () => {
    const hit = results.find(({ item }) => item.label.class === "PISMO" && item.materials.some((m) => m.name === "pozew.txt"));
    expect(hit?.got).toEqual({ form: "PELNA", skill: "pisma-procesowe-v3", pipeline: "ETAPOWY" });
  });
});
