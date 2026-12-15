/**
 * Stores the routing model's vector of every case of a fixture ({ cases: [{ q, ... }] }) as "vec": int8
 * values and the float32 scale, base64, so a test can vote without the model.
 *
 * npx tsx tests/fixtures/embed-routing-fixture.ts FILE [--model DIR]
 */
import fs from "node:fs";
import { routingEmbedder, routingModelDir } from "../../src/routing-model.js";

const file = process.argv[2]!;
const modelArg = process.argv.indexOf("--model");
const embedder = routingEmbedder(modelArg >= 0 ? process.argv[modelArg + 1]! : routingModelDir(), process.env.LEX_STORAGE_PYTHON);
const data = JSON.parse(fs.readFileSync(file, "utf8")) as { cases: Array<{ q: string; vec?: string }> };
for (let start = 0; start < data.cases.length; start += 64) {
  const batch = data.cases.slice(start, start + 64);
  const vectors = await embedder.embed(batch.map((item) => item.q), "query");
  vectors.forEach((vector, offset) => {
    let peak = 0;
    for (const value of vector) peak = Math.max(peak, Math.abs(value));
    const scale = peak / 127 || 1;
    const bytes = Buffer.alloc(vector.length + 4);
    vector.forEach((value, i) => bytes.writeInt8(Math.round(value / scale), i));
    bytes.writeFloatLE(scale, vector.length);
    batch[offset]!.vec = bytes.toString("base64");
  });
}
embedder.close();
fs.writeFileSync(file, JSON.stringify(data, null, 0) + "\n");
console.log(`${data.cases.length} vectors`);
