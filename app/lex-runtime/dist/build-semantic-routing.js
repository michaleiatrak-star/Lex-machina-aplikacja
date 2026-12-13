/**
 * Builds the vectors of domain routing by meaning (semantic-routing.ts): storage/routing-semantic-index.json
 * and .bin, from storage/routing-semantic-rows.json (tests/fixtures/build-semantic-rows.py: the
 * hand-labelled cases, 36 situations per DR module and their paraphrases). The pack's test part and the
 * holdout are never read here. Rebuild after a change of the rows or of the model. Needs the routing
 * model (routingModelDir or --model) and Python with onnxruntime and tokenizers (LEX_STORAGE_PYTHON).
 *
 * npx tsx src/build-semantic-routing.ts [--model DIR]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROUTING_MODEL_DIMENSIONS, ROUTING_MODEL_FILES, routingEmbedder, routingModelDir } from "./routing-model.js";
import { SEMANTIC_INDEX_BASE } from "./semantic-routing.js";
const here = path.dirname(fileURLToPath(import.meta.url));
const storage = path.resolve(here, "../../storage");
const modelArg = process.argv.indexOf("--model");
const modelDir = modelArg >= 0 ? process.argv[modelArg + 1] : routingModelDir();
const rows = JSON.parse(fs.readFileSync(path.join(storage, "routing-semantic-rows.json"), "utf8")).rows;
const domainClasses = [...new Set(rows.map((row) => row.dr))].sort();
const embedder = routingEmbedder(modelDir, process.env.LEX_STORAGE_PYTHON);
const DIMENSIONS = ROUTING_MODEL_DIMENSIONS;
const matrix = new Int8Array(rows.length * DIMENSIONS);
const scales = new Float32Array(rows.length);
const started = Date.now();
for (let start = 0; start < rows.length; start += 64) {
    const vectors = await embedder.embed(rows.slice(start, start + 64).map((row) => row.q), "query");
    vectors.forEach((vector, offset) => {
        if (vector.length !== DIMENSIONS)
            throw new Error(`model gives ${vector.length} dimensions, expected ${DIMENSIONS}`);
        const row = start + offset;
        let peak = 0;
        for (const value of vector)
            peak = Math.max(peak, Math.abs(value));
        const scale = peak / 127 || 1;
        scales[row] = scale;
        for (let i = 0; i < DIMENSIONS; i += 1)
            matrix[row * DIMENSIONS + i] = Math.round(vector[i] / scale);
    });
    if (start % 640 === 0)
        console.log(`${start}/${rows.length} (${Math.round((Date.now() - started) / 1000)} s)`);
}
embedder.close();
fs.writeFileSync(`${SEMANTIC_INDEX_BASE}.bin`, Buffer.concat([Buffer.from(matrix.buffer), Buffer.from(scales.buffer)]));
fs.writeFileSync(`${SEMANTIC_INDEX_BASE}.json`, JSON.stringify({
    model: ROUTING_MODEL_FILES[0].sha256,
    dimensions: DIMENSIONS,
    k: 15,
    rows: rows.length,
    domainClasses,
    domain: rows.map((row) => domainClasses.indexOf(row.dr))
}));
console.log(`rows ${rows.length}`);
