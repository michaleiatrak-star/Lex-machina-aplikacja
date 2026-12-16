import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureRoutingModel, ROUTING_MODEL_FILES, routingEmbedder, routingModelInstalled } from "./routing-model.js";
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
        return { ...meta, matrix, scales, texts: readRowTexts(path.join(path.dirname(base), "routing-semantic-rows.json"), meta) };
    }
    catch {
        return null;
    }
}
/** The questions of the rows, only when they match the index row by row (same count, same domains). */
function readRowTexts(file, meta) {
    try {
        const rows = JSON.parse(fs.readFileSync(file, "utf8")).rows;
        if (rows.length !== meta.domain.length || rows.some((row, i) => meta.domainClasses[meta.domain[i]] !== row.dr))
            return undefined;
        return rows.map((row) => row.q);
    }
    catch {
        return undefined;
    }
}
/** The vote of the k nearest rows (cosine; the vectors are normalised), weighted by similarity. */
export function semanticVote(index, query) {
    const { dimensions: d, matrix, scales, k } = index;
    const scores = [];
    const labels = [];
    const rowsAt = [];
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
        rowsAt.splice(at, 0, row);
        if (scores.length > k) {
            scores.pop();
            labels.pop();
            rowsAt.pop();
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
    const domains = total ? Object.fromEntries([...votes].map(([code, value]) => [code, value / total])) : {};
    const texts = index.texts;
    if (!texts)
        return { domains };
    return { domains, examples: rowsAt.map((row, i) => ({ text: texts[row], domain: index.domainClasses[labels[i]], score: scores[i] })) };
}
// The first question also starts the worker and loads the model (2-4 s, done at start-up by
// warmSemanticRouting); a warm question takes ~20 ms. Past the limit the turn goes on without it.
const QUERY_LIMIT_MS = 1_500;
const MAX_CHARS = 2_000;
let embedder = null;
let loaded;
let modelReady = () => routingModelInstalled();
const cache = new Map();
export function semanticRoutingAvailable() {
    if (process.env.LEX_SEMANTIC_ROUTING === "0")
        return false;
    if (loaded === undefined)
        loaded = readSemanticIndex();
    return Boolean(loaded && loaded.model === ROUTING_MODEL_FILES[0].sha256 && modelReady());
}
/** For tests: the index, the embedder and the model check to use (no arguments: the defaults). */
export function setSemanticRouting(options = {}) {
    loaded = "index" in options ? options.index : undefined;
    embedder = options.embedder ?? null;
    modelReady = options.modelReady ?? (() => routingModelInstalled());
    cache.clear();
}
/** The neighbours' vote for one question; null without the model, on failure or past the limit. */
export async function semanticRouting(text, limitMs = QUERY_LIMIT_MS) {
    const query = text.trim().slice(0, MAX_CHARS);
    if (!query || !semanticRoutingAvailable())
        return null;
    const known = cache.get(query);
    if (known)
        return known;
    embedder ??= routingEmbedder();
    let timer;
    try {
        const vectors = await Promise.race([
            embedder.embed([query], "query"),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(null), limitMs);
            })
        ]);
        if (!vectors?.[0] || vectors[0].length !== loaded.dimensions)
            return null;
        const vote = semanticVote(loaded, vectors[0]);
        if (cache.size > 200)
            cache.clear();
        cache.set(query, vote);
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
 * Downloads the model when missing, then starts the worker and loads it in the background, so the
 * first question does not wait.
 */
export function warmSemanticRouting() {
    if (process.env.LEX_SEMANTIC_ROUTING === "0")
        return;
    void ensureRoutingModel().then((ready) => {
        if (ready && semanticRoutingAvailable())
            void semanticRouting("Sąsiad zalał mi mieszkanie.", 60_000);
    });
}
