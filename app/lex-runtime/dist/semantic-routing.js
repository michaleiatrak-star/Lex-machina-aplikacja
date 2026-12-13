import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { activeCountry, activeJurisdictionPack, jurisdictionCorpus } from "./jurisdiction.js";
import { embedderFor, ensureModel, modelInstalled, routingModelFor } from "./routing-model.js";
const SHARPNESS = 20;
const here = path.dirname(fileURLToPath(import.meta.url));
export const SEMANTIC_INDEX_BASE = path.resolve(here, "../../storage/routing-semantic-index");
export function readSemanticIndex(base = SEMANTIC_INDEX_BASE) {
    try {
        const meta = JSON.parse(fs.readFileSync(`${base}.json`, "utf8"));
        const bytes = fs.readFileSync(`${base}.bin`);
        const rows = meta.rows;
        if (bytes.length !== rows * meta.dimensions + rows * 4 || meta.domain.length !== rows)
            return null;
        const matrix = new Int8Array(bytes.buffer, bytes.byteOffset, rows * meta.dimensions);
        const scales = new Float32Array(bytes.buffer.slice(bytes.byteOffset + rows * meta.dimensions, bytes.byteOffset + bytes.length));
        return { ...meta, matrix, scales };
    }
    catch {
        return null;
    }
}
/** The vote of the k nearest rows (cosine; the vectors are normalised), weighted by similarity. */
export function semanticVote(index, query) {
    const { dimensions: d, matrix, scales, k } = index;
    const scores = [];
    const labels = [];
    for (let row = 0; row < scales.length; row += 1) {
        let dot = 0;
        const offset = row * d;
        for (let i = 0; i < d; i += 1)
            dot += matrix[offset + i] * query[i];
        const score = dot * scales[row];
        if (scores.length === k && score <= scores[k - 1])
            continue;
        let at = scores.length;
        while (at > 0 && scores[at - 1] < score)
            at -= 1;
        scores.splice(at, 0, score);
        labels.splice(at, 0, index.domain[row]);
        if (scores.length > k) {
            scores.pop();
            labels.pop();
        }
    }
    const votes = new Map();
    let total = 0;
    scores.forEach((score, i) => {
        const weight = Math.exp(score * SHARPNESS);
        const code = index.domainClasses[labels[i]];
        votes.set(code, (votes.get(code) ?? 0) + weight);
        total += weight;
    });
    return { domains: total ? Object.fromEntries([...votes].map(([code, value]) => [code, value / total])) : {} };
}
// The first question also starts the worker and loads the model (2-4 s, done at start-up by
// warmSemanticRouting); a warm question takes ~20 ms. Past the limit the turn goes on without it.
const QUERY_LIMIT_MS = 1_500;
const MAX_CHARS = 2_000;
const embedders = new Map();
const indexes = new Map();
/** Where the chosen jurisdiction's index is: storage for Polish law, the pack's routing/ for another country's. */
export function jurisdictionIndexBase() {
    if (activeCountry() === "PL")
        return SEMANTIC_INDEX_BASE;
    const root = jurisdictionCorpus();
    const pack = activeJurisdictionPack();
    return root && pack ? path.join(root, pack, "routing", "semantic-index") : null;
}
const defaults = {
    base: jurisdictionIndexBase,
    modelReady: (model) => modelInstalled(model),
    // Polish law chosen after start, or a pack with its index installed: the model is fetched at the first question.
    installModel: (model) => void ensureModel(model)
};
let testIndex = null;
let testEmbedder = null;
let indexBase = defaults.base;
let modelReady = defaults.modelReady;
let installModel = defaults.installModel;
const cache = new Map();
/** The index of the chosen jurisdiction and the model it was built on; null where there is none. */
function current() {
    if (process.env.LEX_SEMANTIC_ROUTING === "0")
        return null;
    const base = indexBase();
    if (!base)
        return null;
    let index = testIndex ? testIndex.index : indexes.get(base);
    if (index === undefined) {
        index = readSemanticIndex(base);
        indexes.set(base, index);
    }
    const model = index ? routingModelFor(index.model) : null;
    return index && model && model.dimensions === index.dimensions ? { base, index, model } : null;
}
export function semanticRoutingAvailable() {
    const found = current();
    return Boolean(found && modelReady(found.model));
}
/** For tests: the index, the embedder, the model check and fetch to use (no arguments: the defaults). */
export function setSemanticRouting(options = {}) {
    const testing = Object.keys(options).length > 0;
    testIndex = "index" in options ? { index: options.index ?? null } : null;
    testEmbedder = options.embedder ?? null;
    indexBase = options.indexBase ?? (testing ? () => SEMANTIC_INDEX_BASE : defaults.base);
    modelReady = options.modelReady ? () => options.modelReady() : defaults.modelReady;
    installModel = options.installModel ? () => options.installModel() : testing ? () => undefined : defaults.installModel;
    embedders.clear();
    indexes.clear();
    cache.clear();
}
/** The neighbours' vote for one question; null without the model, on failure or past the limit. */
export async function semanticRouting(text, limitMs = QUERY_LIMIT_MS) {
    const query = text.trim().slice(0, MAX_CHARS);
    if (!query)
        return null;
    const found = current();
    if (!found)
        return null;
    if (!modelReady(found.model)) {
        installModel(found.model);
        return null;
    }
    const key = `${found.base}\n${query}`;
    const known = cache.get(key);
    if (known)
        return known;
    let embedder = testEmbedder ?? embedders.get(found.model.key);
    if (!embedder) {
        embedder = embedderFor(found.model);
        embedders.set(found.model.key, embedder);
    }
    let timer;
    try {
        const vectors = await Promise.race([
            embedder.embed([query], "query"),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(null), limitMs);
            })
        ]);
        if (!vectors?.[0] || vectors[0].length !== found.index.dimensions)
            return null;
        const vote = semanticVote(found.index, vectors[0]);
        if (cache.size > 200)
            cache.clear();
        cache.set(key, vote);
        return vote;
    }
    catch {
        return null;
    }
    finally {
        if (timer)
            clearTimeout(timer);
    }
}
/**
 * Downloads the model of the chosen jurisdiction's index when missing, then starts the worker and
 * loads it in the background, so the first question does not wait.
 */
export function warmSemanticRouting() {
    const found = current();
    if (!found)
        return;
    void ensureModel(found.model).then((ready) => {
        if (ready && semanticRoutingAvailable())
            void semanticRouting("Sąsiad zalał mi mieszkanie.", 60_000);
    });
}
