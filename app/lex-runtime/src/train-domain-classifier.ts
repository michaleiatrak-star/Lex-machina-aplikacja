/**
 * Trains the learned domain choice (domain-learned.ts) and writes domain-classifier-weights.ts.
 * Learns from the DR pack (storage/routing-training-cases-dr.json, 32 000) and the hand-labelled
 * cases (storage/routing-training-cases.json) without their holdout. Multinomial logistic regression,
 * AdaGrad, deterministic. A control part (5% of the pack, 15% of the hand cases, by hash) is never
 * learned from: it picks the three confidence thresholds (mean of the two parts' accuracy).
 * The pack's test (tests/fixtures/routing-dr-pack-test.json) is never read here.
 *
 * npx tsx src/train-domain-classifier.ts [--epochs 6]
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseFlashRouting, phraseDomains } from "./domain-module-map.js";
import { domainFeatures, learnedDomainFirst, type DomainModel } from "./domain-learned.js";
import { LexSkillRegistry } from "./registry.js";
import { packWeights, unpackWeights } from "./domain-classifier-pack.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const corpus = path.resolve(here, "../../../Wersja rozwojowa rozpakowana");
const storage = path.resolve(here, "../../storage");
const registry = new LexSkillRegistry(corpus);
registry.scan();
const flash = parseFlashRouting(fs.readFileSync(path.join(corpus, "prawo-polskie-v2/SKILL.md"), "utf8"));
const arg = (name: string, fallback: number) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? Number(process.argv[index + 1]) : fallback;
};

type Case = { id: string; q: string; legal: boolean; dr: string | null; alt?: string[]; holdout?: boolean | null; situation?: string };
const read = (file: string) => (JSON.parse(fs.readFileSync(path.join(storage, file), "utf8")) as { cases: Case[] }).cases;
const usable = (item: Case) => item.legal && typeof item.dr === "string" && !item.holdout;
const pack = read("routing-training-cases-dr.json").filter(usable);
const hand = read("routing-training-cases.json").filter(usable);
const share = (id: string) => createHash("sha256").update(id).digest()[0]! / 256;
// The pack's control part: whole situations (4 of 36 per module), so the thresholds are chosen on
// matters the classifier never saw, as in use; a share of cases would test memory.
const packControl = pack.filter((item) => share(item.situation ?? item.id) < 0.11);
const handControl = hand.filter((item) => share(item.id) < 0.15);

const CLASSES = Array.from({ length: 16 }, (_, index) => `dr-${String(index + 1).padStart(2, "0")}`);
const K = CLASSES.length;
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
const cacheFile = process.env.RULE_CACHE;
const ruleCache = new Map<string, Array<{ skill: string; weight: number }>>(
  cacheFile && fs.existsSync(cacheFile) ? (JSON.parse(fs.readFileSync(cacheFile, "utf8")) as Array<[string, Array<{ skill: string; weight: number }>]>) : []
);
const ruleOf = (text: string) => {
  let rule = ruleCache.get(text);
  if (!rule) ruleCache.set(text, (rule = phraseDomains(registry, flash, text).map(({ skill, weight }) => ({ skill, weight }))));
  return rule;
};
type Row = { x: number[]; y: number };
const rows: Row[] = [];
const seenIn = new Map<number, number>();
const learnFrom = (item: Case, copies: number) => {
  const x = domainFeatures(item.q, ruleOf(item.q)).map(id);
  for (const f of x) seenIn.set(f, (seenIn.get(f) ?? 0) + 1);
  for (let copy = 0; copy < copies; copy++) rows.push({ x, y: CLASSES.indexOf(item.dr!) });
};
const inPackControl = new Set(packControl.map((item) => item.id));
const inHandControl = new Set(handControl.map((item) => item.id));
for (const item of pack) if (!inPackControl.has(item.id)) learnFrom(item, arg("pack", 1));
// The modules' own text (each DR's folder: headings, scopes, lists, table rows): the vocabulary of
// matters the pack does not tell. Lines of 6-60 words, without those naming another domain and
// without those several domains share; at most --modules per domain (balance: DR-02 has 1.8 MB,
// DR-16 80 kB). Word features only: a module line has no phrases' ranking.
const moduleLines = new Map<string, string[]>();
const owners = new Map<string, Set<string>>();
for (const dir of fs.readdirSync(corpus).filter((name) => /^dr-\d\d-/.test(name)).sort()) {
  const code = dir.slice(0, 5);
  const files: string[] = [];
  const walk = (at: string) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".md")) files.push(full);
    }
  };
  walk(path.join(corpus, dir));
  for (const file of files.sort())
    for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
      if (/\bdr-?\d\d\b|https?:|ELI|HARD GATE|CHANGELOG|weryfik/iu.test(raw)) continue;
      const line = raw.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*#|>_]+/g, " ").replace(/\s+/g, " ").trim();
      const count = line.split(" ").length;
      if (count < 6 || count > 60) continue;
      (owners.get(line) ?? owners.set(line, new Set()).get(line)!).add(code);
      const list = moduleLines.get(code) ?? moduleLines.set(code, []).get(code)!;
      list.push(line);
    }
}
const moduleCap = arg("modules", 8000);
let moduleRows = 0;
for (const [code, lines] of moduleLines) {
  const own = [...new Set(lines)].filter((line) => owners.get(line)!.size === 1);
  // A deterministic sample: the lines ordered by their hash.
  const picked = own.map((line) => [share(line), line] as const).sort((a, b) => a[0] - b[0]).slice(0, moduleCap);
  for (const [, line] of picked) {
    const x = domainFeatures(line, []).filter((feature) => feature !== "r:none").map(id);
    for (const f of x) seenIn.set(f, (seenIn.get(f) ?? 0) + 1);
    rows.push({ x, y: CLASSES.indexOf(code) });
    moduleRows += 1;
  }
}
console.log(`wiersze z modułów: ${moduleRows}`);
// The hand cases are few and long: three copies each.
for (const item of hand) if (!inHandControl.has(item.id)) learnFrom(item, 3);
if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify([...ruleCache]));
console.log(`cechy: ${names.length}, wiersze: ${rows.length}, reguły: ${((Date.now() - started) / 1000).toFixed(1)} s`);

const W = new Float64Array(names.length * K);
const G = new Float64Array(names.length * K).fill(1e-8);
const lr = arg("lr", 0.1);
const l2 = arg("l2", 1e-4);
let seed = 20261211;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
for (let epoch = 0; epoch < arg("epochs", 1); epoch++) {
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rows[i], rows[j]] = [rows[j]!, rows[i]!];
  }
  let loss = 0;
  for (const row of rows) {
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
  console.log(`epoka ${epoch + 1}: strata ${(loss / rows.length).toFixed(4)}`);
}

// Compact weights: features of at least --min-count cases, all classes kept (the probabilities stay
// calibrated), quantized to one signed byte (domain-classifier-pack.ts).
const kept: Array<[string, Float64Array]> = [];
names.forEach((name, f) => {
  if ((seenIn.get(f) ?? 0) < arg("min-count", 5)) return;
  const values = W.slice(f * K, f * K + K);
  if (Math.max(...[...values].map(Math.abs)) >= arg("min-weight", 0.05)) kept.push([name, values]);
});
const packed = packWeights(CLASSES, kept);
const weights = unpackWeights(packed).weights;
const model: DomainModel = { classes: CLASSES, weights };

// The thresholds: the best mean accuracy of the two control parts (ties: the higher thresholds).
const accuracy = (cases: Case[], thresholds: Required<Pick<DomainModel, "minConfidence" | "minConfidenceStrong" | "minConfidenceEmpty">>) => {
  let ok = 0;
  for (const item of cases) {
    const rule = ruleOf(item.q);
    const got = learnedDomainFirst(item.q, rule, { ...model, ...thresholds });
    const top = got ? got.code : rule[0]?.skill.slice(0, 5) ?? null;
    if (top === item.dr || (top !== null && (item.alt ?? []).includes(top))) ok += 1;
  }
  return ok / Math.max(cases.length, 1);
};
const grid = [0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98, 1.01];
let best = { score: -1, thresholds: { minConfidence: 1.01, minConfidenceStrong: 1.01, minConfidenceEmpty: 1.01 } };
for (const minConfidence of grid)
  for (const minConfidenceStrong of grid.filter((value) => value >= minConfidence))
    for (const minConfidenceEmpty of grid) {
      const thresholds = { minConfidence, minConfidenceStrong, minConfidenceEmpty };
      const score = (accuracy(packControl, thresholds) + accuracy(handControl, thresholds)) / 2;
      if (score >= best.score) best = { score, thresholds };
    }
// Floors over the control's pick: below them the classifier overrode exact phrases in the
// hand-written routing-domains-500 more often than it fixed them (2026-12-11: 0.8/0.6 gives
// d500 98.1% against 97.9% for the phrases alone). With no phrase it never decides (domain-learned).
best.thresholds = {
  minConfidence: Math.max(best.thresholds.minConfidence, 0.6),
  minConfidenceStrong: Math.max(best.thresholds.minConfidenceStrong, 0.8),
  minConfidenceEmpty: 1.01
};
const off = { minConfidence: 1.01, minConfidenceStrong: 1.01, minConfidenceEmpty: 1.01 };
console.log(
  `kontrola: paczka ${(100 * accuracy(packControl, off)).toFixed(1)}% -> ${(100 * accuracy(packControl, best.thresholds)).toFixed(1)}% (${packControl.length}), ` +
    `ręczne ${(100 * accuracy(handControl, off)).toFixed(1)}% -> ${(100 * accuracy(handControl, best.thresholds)).toFixed(1)}% (${handControl.length}); progi ${JSON.stringify(best.thresholds)}`
);
const out = path.join(here, "domain-classifier-weights.ts");
fs.writeFileSync(
  out,
  "// Wygenerowane przez src/train-domain-classifier.ts; nie edytuj ręcznie.\n" +
    'import type { DomainModel } from "./domain-learned.js";\n' +
    'import { unpackWeights } from "./domain-classifier-pack.js";\n' +
    `const PACKED = ${JSON.stringify(packed)};\n` +
    `export const DOMAIN_CLASSIFIER: DomainModel = { ...unpackWeights(PACKED), ...${JSON.stringify(best.thresholds)} };\n`
);
console.log(`zapisano ${out}: ${Object.keys(weights).length} cech`);
