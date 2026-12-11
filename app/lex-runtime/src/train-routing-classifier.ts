/**
 * Trains the learned programmatic routing (routing-learned.ts) on the labeled corpus' training part
 * (70 000) and writes routing-classifier-weights.ts. Multinomial logistic regression, AdaGrad,
 * deterministic. 5% of the training messages (by hash) are a control part that picks the minimum
 * confidence; the test part (1 000) is never read here. Retrain after any change of the patterns,
 * since their decision is a feature.
 *
 * npx tsx src/train-routing-classifier.ts [--epochs 8]
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { classifyDocument } from "./document-kind.js";
import { routingCorpus } from "./model-routing.js";
import { patternMaterialsRoute, sameRoute } from "./routing-materials.js";
import { classOfRoute, LEARNED_CLASSES, learnedClassOf, learnedRoute, routingFeatures, type LearnedWeights } from "./routing-learned.js";
import { TurnRouter } from "./routing-benchmark.js";
import { decideTask } from "./task-routing.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const router = new TurnRouter(path.resolve(here, "../../../Wersja rozwojowa rozpakowana")) as unknown as { routes: never; matrix: never; redaction: never; simple: never };
const decide = (message: string, kinds: Parameters<typeof decideTask>[3]) => decideTask(router.routes, router.matrix, message, kinds, router.redaction, router.simple);
const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};

const cases = routingCorpus("train");
const control = (message: string) => createHash("sha256").update(message).digest()[0]! < 13; // ~5%
const kindCache = new Map<string, string>();
const kindOf = (text: string) => {
  let kind = kindCache.get(text);
  if (!kind) kindCache.set(text, (kind = classifyDocument({ text }).kind));
  return kind;
};

type Row = { x: number[]; y: number; control: boolean };
const index = new Map<string, number>();
const names: string[] = [];
const id = (feature: string) => {
  let value = index.get(feature);
  if (value === undefined) {
    index.set(feature, (value = names.length));
    names.push(feature);
  }
  return value;
};
const started = Date.now();
const rows: Row[] = cases.map((item) => {
  const patterns = patternMaterialsRoute(item.message, item.materials, decide, item.stage);
  const features = routingFeatures(item.message, item.materials.map((m) => kindOf(m.text)), item.stage, classOfRoute(patterns, item.stage));
  return { x: features.map(id), y: LEARNED_CLASSES.indexOf(learnedClassOf(item.label.class)), control: control(item.message) };
});
console.log(`cechy: ${names.length}, przypadki: ${rows.length}, wzorce: ${((Date.now() - started) / 1000).toFixed(1)} s`);

const K = LEARNED_CLASSES.length;
const W = new Float64Array(names.length * K);
const G = new Float64Array(names.length * K).fill(1e-8);
const train = rows.filter((row) => !row.control);
const lr = 0.3;
const l2 = 1e-6;
let seed = 20261211;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
for (let epoch = 0; epoch < arg("epochs", 8); epoch++) {
  for (let i = train.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [train[i], train[j]] = [train[j]!, train[i]!];
  }
  let loss = 0;
  for (const row of train) {
    const scores = new Array<number>(K).fill(0);
    for (const f of row.x) for (let k = 0; k < K; k++) scores[k]! += W[f * K + k]!;
    const top = Math.max(...scores);
    const exp = scores.map((value) => Math.exp(value - top));
    const sum = exp.reduce((a, b) => a + b, 0);
    loss -= Math.log(exp[row.y]! / sum);
    for (let k = 0; k < K; k++) {
      const grad = exp[k]! / sum - (k === row.y ? 1 : 0);
      for (const f of row.x) {
        const at = f * K + k;
        const g = grad + l2 * W[at]!;
        G[at]! += g * g;
        W[at]! -= (lr * g) / Math.sqrt(G[at]!);
      }
    }
  }
  console.log(`epoka ${epoch + 1}: strata ${(loss / train.length).toFixed(4)}`);
}

// Compact weights: rounded, the near-zero ones left out.
const weights: LearnedWeights["weights"] = {};
names.forEach((name, f) => {
  const kept: Array<[number, number]> = [];
  for (let k = 0; k < K; k++) {
    const value = Math.round(W[f * K + k]! * 1000) / 1000;
    if (Math.abs(value) >= 0.02) kept.push([k, value]);
  }
  if (kept.length) weights[name] = kept;
});
const model: LearnedWeights = { classes: [...LEARNED_CLASSES], weights };

// The minimum confidence: the best accuracy on the control part (ties: the lower threshold).
const controlCases = cases.filter((item) => control(item.message));
let best = { threshold: 0, ok: -1 };
for (const threshold of [0, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]) {
  let ok = 0;
  for (const item of controlCases) {
    const patterns = patternMaterialsRoute(item.message, item.materials, decide, item.stage);
    const got = learnedRoute(item.message, item.materials, patterns, item.stage, { ...model, minConfidence: threshold });
    if (got && sameRoute(item.label, got.route)) ok += 1;
  }
  console.log(`próg ${threshold}: część kontrolna ${ok}/${controlCases.length}`);
  if (ok > best.ok) best = { threshold, ok };
}
const out = path.join(here, "routing-classifier-weights.ts");
fs.writeFileSync(
  out,
  "// Wygenerowane przez src/train-routing-classifier.ts; nie edytuj ręcznie.\n" +
    'import type { LearnedWeights } from "./routing-learned.js";\n' +
    `export const ROUTING_CLASSIFIER: LearnedWeights & { minConfidence?: number } = ${JSON.stringify({ ...model, minConfidence: best.threshold })};\n`
);
console.log(`zapisano ${out}: ${Object.keys(weights).length} cech, próg ${best.threshold}`);
