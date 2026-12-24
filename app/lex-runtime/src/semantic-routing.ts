import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Embedder } from "./case-law-semantic.js";
import { activeCountry, activeJurisdiction, activeJurisdictionPack, corpusFile, jurisdictionCorpus } from "./jurisdiction.js";
import { embedderFor, ensureModel, modelInstalled, routingModelFor, type RoutingModel } from "./routing-model.js";

/**
 * Domain routing by meaning: the training cases most like the question (k nearest by the vectors of
 * mmlw-roberta-base, routing-model.ts) vote for a domain, which the classifier weighs with them
 * (domain-module-map.ts). A question worded unlike the routing phrases ("babcia zostawiła kartkę, że
 * dom ma dostać wnuczka") still finds its domain. Measured 2026-12-13, first domain, without the vote
 * -> e5 -> mmlw: 100 matters in everyday words 53% -> 80% -> 85%, a fresh 60 72% -> 90% -> 90%,
 * routing-10000 93.0% -> 93.2% -> 94.2%, DR pack test 72.3% -> 78.4% -> 80.9%.
 *
 * Not for the executive skill: the same vote over the routing corpus turned plain questions into
 * tasks ("sąd od dwóch lat nie wyznaczył rozprawy" -> witness questioning; DR pack 35 changes, all
 * wrong, also at 0.9 and only for requests without a question mark).
 *
 * The vectors of the training cases ship in storage (routing-semantic-index.*, built by
 * build-semantic-routing.ts: the hand-labelled cases, 36 situations per domain of the DR pack and
 * their paraphrases); only the question is embedded here. Without the model on this computer,
 * after a failure or past the time limit the routing is the phrases' and the classifier's as before.
 *
 * By jurisdiction: Polish law votes on storage/routing-semantic-index.* (matters labelled DR-01..DR-16,
 * mmlw-roberta-base). Another country's law votes only on the index its jurisdiction pack ships
 * (<pack>/routing/semantic-index.*, its own domains, built on multilingual-e5-small with
 * build-semantic-routing.ts --model-kind e5); without one a country whose manifest
 * shares the Polish grid (`siatka-dziedzin`) votes on the Polish index, its codes changed to that country's;
 * any other has no vote and its facade routes by phrases. The model is the one the index names.
 */

export type SemanticIndexData = {
  model: string;
  dimensions: number;
  k: number;
  domainClasses: string[];
  /** Per row: index into domainClasses. */
  domain: number[];
  matrix: Int8Array;
  scales: Float32Array;
};

/** Domain code ("dr-02") -> share of the neighbours' vote. */
export type SemanticRouting = { domains: Record<string, number> };

const SHARPNESS = 20;
const here = path.dirname(fileURLToPath(import.meta.url));
export const SEMANTIC_INDEX_BASE = path.resolve(here, "../../storage/routing-semantic-index");

export function readSemanticIndex(base = SEMANTIC_INDEX_BASE): SemanticIndexData | null {
  try {
    const meta = JSON.parse(fs.readFileSync(`${base}.json`, "utf8")) as Omit<SemanticIndexData, "matrix" | "scales"> & { rows: number };
    const bytes = fs.readFileSync(`${base}.bin`);
    const rows = meta.rows;
    if (bytes.length !== rows * meta.dimensions + rows * 4 || meta.domain.length !== rows) return null;
    const matrix = new Int8Array(bytes.buffer, bytes.byteOffset, rows * meta.dimensions);
    const scales = new Float32Array(bytes.buffer.slice(bytes.byteOffset + rows * meta.dimensions, bytes.byteOffset + bytes.length));
    return { ...meta, matrix, scales };
  } catch {
    return null;
  }
}

/** The vote of the k nearest rows (cosine; the vectors are normalised), weighted by similarity. */
export function semanticVote(index: SemanticIndexData, query: Float32Array): SemanticRouting {
  const { dimensions: d, matrix, scales, k } = index;
  const scores: number[] = [];
  const labels: number[] = [];
  for (let row = 0; row < scales.length; row += 1) {
    let dot = 0;
    const offset = row * d;
    for (let i = 0; i < d; i += 1) dot += matrix[offset + i]! * query[i]!;
    const score = dot * scales[row]!;
    if (scores.length === k && score <= scores[k - 1]!) continue;
    let at = scores.length;
    while (at > 0 && scores[at - 1]! < score) at -= 1;
    scores.splice(at, 0, score);
    labels.splice(at, 0, index.domain[row]!);
    if (scores.length > k) {
      scores.pop();
      labels.pop();
    }
  }
  const votes = new Map<string, number>();
  let total = 0;
  scores.forEach((score, i) => {
    const weight = Math.exp(score * SHARPNESS);
    const code = index.domainClasses[labels[i]!]!;
    votes.set(code, (votes.get(code) ?? 0) + weight);
    total += weight;
  });
  return { domains: total ? Object.fromEntries([...votes].map(([code, value]) => [code, value / total])) : {} };
}

// The first question also starts the worker and loads the model (2-4 s, done at start-up by
// warmSemanticRouting); a warm question takes ~20 ms. Past the limit the turn goes on without it.
const QUERY_LIMIT_MS = 1_500;
const MAX_CHARS = 2_000;

const embedders = new Map<string, Embedder>();
const indexes = new Map<string, SemanticIndexData | null>();
/** Where the chosen jurisdiction's index is: storage for Polish law, the pack's routing/ for another country's. */
export function jurisdictionIndexBase(): string | null {
  if (activeCountry() === "PL") return SEMANTIC_INDEX_BASE;
  const root = jurisdictionCorpus();
  const pack = activeJurisdictionPack();
  if (!root || !pack) return null;
  const own = corpusFile(root, `${pack}/routing/semantic-index`);
  // A country sharing the Polish grid of domains votes on the Polish index until it ships its own.
  return !fs.existsSync(`${own}.json`) && activeJurisdiction(root)?.sharedGrid ? SEMANTIC_INDEX_BASE : own;
}

/** The vote in the chosen country's own domain codes ("dr-02" of the shared grid -> "rw-02"). */
function inCountryCodes(vote: SemanticRouting): SemanticRouting {
  const root = jurisdictionCorpus();
  const provider = root ? activeJurisdiction(root) : null;
  if (!provider?.sharedGrid || provider.domainPrefix === "dr") return vote;
  return { domains: Object.fromEntries(Object.entries(vote.domains).map(([code, value]) => [code.replace(/^dr-/u, `${provider.domainPrefix}-`), value])) };
}
const defaults = {
  base: jurisdictionIndexBase,
  modelReady: (model: RoutingModel) => modelInstalled(model),
  // Polish law chosen after start, or a pack with its index installed: the model is fetched at the first question.
  installModel: (model: RoutingModel): void => void ensureModel(model)
};
let testIndex: { index: SemanticIndexData | null } | null = null;
let testEmbedder: Embedder | null = null;
let indexBase = defaults.base;
let modelReady = defaults.modelReady;
let installModel: (model: RoutingModel) => void = defaults.installModel;
const cache = new Map<string, SemanticRouting>();

/** The index of the chosen jurisdiction and the model it was built on; null where there is none. */
function current(): { base: string; index: SemanticIndexData; model: RoutingModel } | null {
  if (process.env.LEX_SEMANTIC_ROUTING === "0") return null;
  const base = indexBase();
  if (!base) return null;
  let index: SemanticIndexData | null | undefined = testIndex ? testIndex.index : indexes.get(base);
  if (index === undefined) {
    index = readSemanticIndex(base);
    indexes.set(base, index);
  }
  const model = index ? routingModelFor(index.model) : null;
  return index && model && model.dimensions === index.dimensions ? { base, index, model } : null;
}

export function semanticRoutingAvailable(): boolean {
  const found = current();
  return Boolean(found && modelReady(found.model));
}

/** For tests: the index, the embedder, the model check and fetch to use (no arguments: the defaults). */
export function setSemanticRouting(
  options: { index?: SemanticIndexData | null; embedder?: Embedder | null; modelReady?: () => boolean; indexBase?: () => string | null; installModel?: () => void } = {}
): void {
  const testing = Object.keys(options).length > 0;
  testIndex = "index" in options ? { index: options.index ?? null } : null;
  testEmbedder = options.embedder ?? null;
  indexBase = options.indexBase ?? (testing ? () => SEMANTIC_INDEX_BASE : defaults.base);
  modelReady = options.modelReady ? () => options.modelReady!() : defaults.modelReady;
  installModel = options.installModel ? () => options.installModel!() : testing ? () => undefined : defaults.installModel;
  embedders.clear();
  indexes.clear();
  cache.clear();
}

/** The neighbours' vote for one question; null without the model, on failure or past the limit. */
export async function semanticRouting(text: string, limitMs = QUERY_LIMIT_MS): Promise<SemanticRouting | null> {
  const query = text.trim().slice(0, MAX_CHARS);
  if (!query) return null;
  const found = current();
  if (!found) return null;
  if (!modelReady(found.model)) {
    installModel(found.model);
    return null;
  }
  const key = `${found.base}\n${query}`;
  const known = cache.get(key);
  if (known) return inCountryCodes(known);
  let embedder = testEmbedder ?? embedders.get(found.model.key);
  if (!embedder) {
    embedder = embedderFor(found.model);
    embedders.set(found.model.key, embedder);
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const vectors = await Promise.race([
      embedder.embed([query], "query"),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), limitMs);
      })
    ]);
    if (!vectors?.[0] || vectors[0].length !== found.index.dimensions) return null;
    const vote = semanticVote(found.index, vectors[0]);
    if (cache.size > 200) cache.clear();
    cache.set(key, vote);
    return inCountryCodes(vote);
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Downloads the model of the chosen jurisdiction's index when missing, then starts the worker and
 * loads it in the background, so the first question does not wait.
 */
export function warmSemanticRouting(): void {
  const found = current();
  if (!found) return;
  void ensureModel(found.model).then((ready) => {
    if (ready && semanticRoutingAvailable()) void semanticRouting("Sąsiad zalał mi mieszkanie.", 60_000);
  });
}
