/**
 * Builds the vectors of domain routing by meaning (semantic-routing.ts): storage/routing-semantic-index.json
 * and .bin. Rows: the hand-labelled cases and half of the DR pack (by hash); half loses nothing
 * measured (2026-12-13) at half the size. The pack's test part and the holdout are never read here.
 * Rebuild after a change of the training cases. Needs the e5 model
 * (semanticModelDir or --model) and Python with onnxruntime and tokenizers (LEX_STORAGE_PYTHON).
 *
 * npx tsx src/build-semantic-routing.ts [--model DIR]
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { E5_FILES, semanticModelDir, WorkerEmbedder } from "./case-law-semantic.js";
import { SEMANTIC_INDEX_BASE } from "./semantic-routing.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const storage = path.resolve(here, "../../storage");
const modelArg = process.argv.indexOf("--model");
const modelDir = modelArg >= 0 ? process.argv[modelArg + 1]! : semanticModelDir();
const share = (text: string) => createHash("sha256").update(text).digest().readUInt32BE(0) / 2 ** 32;

type Case = { id: string; q: string; legal: boolean; dr: string | null; holdout?: boolean | null };
const read = (file: string) => (JSON.parse(fs.readFileSync(path.join(storage, file), "utf8")) as { cases: Case[] }).cases;
const usable = (item: Case) => item.legal && typeof item.dr === "string" && !item.holdout;

const PACK_SHARE = 0.5;

const rows: Array<{ q: string; domain: string }> = [];
const seen = new Set<string>();
const questions = [...read("routing-training-cases.json").filter(usable), ...read("routing-training-cases-dr.json").filter(usable).filter((item) => share(item.q) < PACK_SHARE)];
for (const item of questions.sort((a, b) => share(a.q) - share(b.q))) {
  const q = item.q.trim();
  if (!q || seen.has(q)) continue;
  seen.add(q);
  rows.push({ q, domain: item.dr! });
}
const domainClasses = [...new Set(rows.map((row) => row.domain))].sort();
const embedder = new WorkerEmbedder(modelDir);
const DIMENSIONS = 384;
const matrix = new Int8Array(rows.length * DIMENSIONS);
const scales = new Float32Array(rows.length);
const started = Date.now();
for (let start = 0; start < rows.length; start += 64) {
  const vectors = await embedder.embed(rows.slice(start, start + 64).map((row) => row.q), "query");
  vectors.forEach((vector, offset) => {
    const row = start + offset;
    let peak = 0;
    for (const value of vector) peak = Math.max(peak, Math.abs(value));
    const scale = peak / 127 || 1;
    scales[row] = scale;
    for (let i = 0; i < DIMENSIONS; i += 1) matrix[row * DIMENSIONS + i] = Math.round(vector[i]! / scale);
  });
  if (start % 6400 === 0) console.log(`${start}/${rows.length} (${Math.round((Date.now() - started) / 1000)} s)`);
}
embedder.close();
fs.writeFileSync(`${SEMANTIC_INDEX_BASE}.bin`, Buffer.concat([Buffer.from(matrix.buffer), Buffer.from(scales.buffer)]));
fs.writeFileSync(
  `${SEMANTIC_INDEX_BASE}.json`,
  JSON.stringify({
    model: E5_FILES[0]!.sha256,
    dimensions: DIMENSIONS,
    k: 15,
    rows: rows.length,
    domainClasses,
    domain: rows.map((row) => domainClasses.indexOf(row.domain))
  })
);
console.log(`rows ${rows.length}`);
