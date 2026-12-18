/**
 * Teaches the shipped domain classifier (domain-classifier-weights.ts) new hand cases without a full
 * retrain. A full retrain also re-reads the DR modules' text, so every change of a module moves every
 * domain (2026-12-18: paraphrases p1 86% -> 81%); this starts from the shipped weights and steps only
 * on the new cases (ids with --prefix, three copies) mixed with a replay of the cases already learned
 * (--replay per new case, by hash), so the rest stays where it was. Thresholds are kept.
 *
 * npx tsx src/finetune-domain-classifier.ts --prefix zl- [--epochs 3] [--lr 0.05] [--g0 1] [--replay 20] [--only zlec|uslug]
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseFlashRouting, phraseDomains } from "./domain-module-map.js";
import { domainFeatures } from "./domain-learned.js";
import { DOMAIN_CLASSIFIER } from "./domain-classifier-weights.js";
import { packWeights } from "./domain-classifier-pack.js";
import { LexSkillRegistry } from "./registry.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.resolve(here, "../../../Wersja rozwojowa rozpakowana");
const storage = path.resolve(here, "../../storage");
const argOf = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const num = (name: string, fallback: number) => Number(argOf(name) ?? fallback);
const prefix = argOf("prefix");
if (!prefix) throw new Error("--prefix is required (ids of the new hand cases)");

const registry = new LexSkillRegistry(corpus);
registry.scan();
const flash = parseFlashRouting(fs.readFileSync(path.join(corpus, "prawo-polskie-v2/SKILL.md"), "utf8"));
type Case = { id: string; q: string; legal: boolean; dr: string | null; holdout?: boolean | null; situation?: string };
const read = (file: string) => (JSON.parse(fs.readFileSync(path.join(storage, file), "utf8")) as { cases: Case[] }).cases;
const usable = (item: Case) => item.legal && typeof item.dr === "string" && !item.holdout;
const share = (id: string) => createHash("sha256").update(id).digest().readUInt32BE(0) / 2 ** 32;
// The same control parts as train-domain-classifier.ts: never learned from.
const control = (id: string) => createHash("sha256").update(id).digest()[0]! / 256;
const pack = read("routing-training-cases-dr.json").filter(usable).filter((item) => control(item.situation ?? item.id) >= 0.11);
const hand = read("routing-training-cases.json").filter(usable).filter((item) => control(item.id) >= 0.15);
const fresh = hand.filter((item) => item.id.startsWith(prefix));
const old = [...pack, ...hand.filter((item) => !item.id.startsWith(prefix))];
const replay = old
  .map((item) => [share(`replay:${item.id}`), item] as const)
  .sort((a, b) => a[0] - b[0])
  .slice(0, fresh.length * num("replay", 20))
  .map(([, item]) => item);

const classes = DOMAIN_CLASSIFIER.classes;
const K = classes.length;
const W = new Map<string, Float64Array>();
for (const [name, row] of Object.entries(DOMAIN_CLASSIFIER.weights)) {
  const values = new Float64Array(K);
  for (const [k, value] of row) values[k] = value;
  W.set(name, values);
}
const G = new Map<string, Float64Array>();
const rowOf = (item: Case) => ({
  x: domainFeatures(item.q, phraseDomains(registry, flash, item.q).map(({ skill, weight }) => ({ skill, weight }))),
  y: classes.indexOf(item.dr!)
});
const rows = [...fresh.flatMap((item) => [rowOf(item), rowOf(item), rowOf(item)]), ...replay.map(rowOf)];
const lr = num("lr", 0.05);
// AdaGrad's starting sum: from 1e-8 the first steps are lr-sized whatever the gradient and moved the
// shipped weights of every word a new case shares (p1 86% -> 77%); a larger start keeps steps small.
const g0 = num("g0", 1);
// Only the features of the new matter move (--only, a regex over the feature names such as "zlec|uslug"):
// steps on shared words ("firma", "odszkodowanie", "zaliczka") pulled tax, criminal and EU matters to
// the new cases' domain (p1: 8 of 100 moved). Without it every feature of the new cases moves.
const only = argOf("only") ? new RegExp(argOf("only")!, "u") : null;
let seed = 20261218;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
for (let epoch = 0; epoch < num("epochs", 3); epoch++) {
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  let loss = 0;
  for (const row of rows) {
    const scores = new Array<number>(K).fill(0);
    for (const f of row.x) {
      const values = W.get(f);
      if (values) for (let k = 0; k < K; k++) scores[k]! += values[k]!;
    }
    const top = Math.max(...scores);
    const exp = scores.map((value) => Math.exp(value - top));
    const sum = exp.reduce((a, b) => a + b, 0);
    loss -= Math.log(exp[row.y]! / sum);
    for (const f of row.x) {
      if (only && !only.test(f)) continue;
      if (!W.has(f)) W.set(f, new Float64Array(K));
      if (!G.has(f)) G.set(f, new Float64Array(K).fill(g0));
      const values = W.get(f)!;
      const acc = G.get(f)!;
      for (let k = 0; k < K; k++) {
        const g = exp[k]! / sum - (k === row.y ? 1 : 0);
        acc[k]! += g * g;
        values[k]! -= (lr * g) / Math.sqrt(acc[k]!);
      }
    }
  }
  console.log(`epoka ${epoch + 1}: strata ${(loss / rows.length).toFixed(4)} (nowe ${fresh.length}, powtórka ${replay.length})`);
}

const kept: Array<[string, Float64Array]> = [...W.entries()].filter(([, values]) => Math.max(...[...values].map(Math.abs)) >= 0.05);
const packed = packWeights(classes, kept);
const thresholds = {
  minConfidence: DOMAIN_CLASSIFIER.minConfidence,
  minConfidenceStrong: DOMAIN_CLASSIFIER.minConfidenceStrong,
  minConfidenceEmpty: DOMAIN_CLASSIFIER.minConfidenceEmpty
};
const out = path.join(here, "domain-classifier-weights.ts");
fs.writeFileSync(
  out,
  "// Wygenerowane przez src/train-domain-classifier.ts; nie edytuj ręcznie.\n" +
    `// Douczone przez src/finetune-domain-classifier.ts --prefix ${prefix}.\n` +
    'import type { DomainModel } from "./domain-learned.js";\n' +
    'import { unpackWeights } from "./domain-classifier-pack.js";\n' +
    `const PACKED = ${JSON.stringify(packed)};\n` +
    `export const DOMAIN_CLASSIFIER: DomainModel = { ...unpackWeights(PACKED), ...${JSON.stringify(thresholds)} };\n`
);
console.log(`zapisano ${out}: ${kept.length} cech`);
