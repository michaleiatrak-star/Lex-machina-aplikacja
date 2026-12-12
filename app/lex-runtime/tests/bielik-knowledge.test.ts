import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exportKnowledge, importKnowledge, inspectKnowledge, KNOWLEDGE_MANIFEST } from "../src/bielik-knowledge.js";
import { learnedFingerprints, learnedSummary, recordLearned, trainingLedger } from "../src/bielik-learned.js";
import { oldRuns } from "../src/bielik-training.js";

// What a model learned, carried to another computer (user 2026-12-12): the next run continues from
// the package's adapter and learns only what its ledger does not hold.
const BASE = "speakleash/Bielik-11B-v3.2-Instruct";

function trainedRoot(): { root: string; adapter: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-"));
  const run = path.join(root, "20261201-100000");
  fs.mkdirSync(path.join(run, "dataset"), { recursive: true });
  fs.writeFileSync(path.join(run, "state.json"), "{}");
  fs.writeFileSync(path.join(run, "dataset", "learned-keys.tsv"), "aaaa\tDU/2020/1#1\tc1\nbbbb\trouting:x\tc2\n");
  const adapter = path.join(run, "lora");
  fs.mkdirSync(adapter);
  fs.writeFileSync(path.join(adapter, "adapter_config.json"), '{"r":16}');
  fs.writeFileSync(path.join(adapter, "adapter_model.safetensors"), Buffer.alloc(4096, 7));
  fs.writeFileSync(`${adapter}.complete`, "");
  recordLearned(root, trainingLedger(BASE, "LAW"), run, adapter, "2026-12-01T10:00:00Z", true);
  return { root, adapter };
}

describe("knowledge package", () => {
  it("exports the adapter and ledger, and the import makes them the point the next run continues from", async () => {
    const { root } = trainedRoot();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-out-"));
    const { dir, manifest } = await exportKnowledge({ root, base: BASE, targetDir: out, now: new Date("2026-12-12T08:00:00Z") });
    expect(manifest.tracks.LAW).toMatchObject({ examples: 2, adapter: true });
    expect(manifest.tracks.ROUTING).toBeUndefined();
    expect(manifest.files.map((file) => file.path).sort()).toEqual(["prawo/ledger.json", "prawo/ledger.keys", "prawo/lora/adapter_config.json", "prawo/lora/adapter_model.safetensors"]);
    // No path of the exporting computer in the package.
    expect(fs.readFileSync(path.join(dir, "prawo", "ledger.json"), "utf8")).toContain('"adapterDir":"lora"');
    expect(inspectKnowledge(path.join(dir, KNOWLEDGE_MANIFEST)).base).toBe(BASE);

    const other = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-other-"));
    const imported = await importKnowledge({ root: other, source: dir });
    expect(imported).toMatchObject({ base: BASE, tracks: ["LAW"], replaced: [], model: null });
    const summary = learnedSummary(other, trainingLedger(BASE, "LAW"));
    expect(summary.examples).toBe(2);
    expect(summary.adapterDir).toMatch(new RegExp(`imported.+prawo.lora$`, "u"));
    expect(fs.existsSync(path.join(summary.adapterDir!, "adapter_model.safetensors"))).toBe(true);
    expect([...learnedFingerprints(other, trainingLedger(BASE, "LAW"))].sort()).toEqual(["aaaa", "bbbb"]);
    // The import is kept while its adapter is the one training continues from.
    expect(oldRuns(other).paths).toEqual([]);
  });

  it("refuses a damaged package and does not replace a ledger without consent", async () => {
    const { root } = trainedRoot();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-out-"));
    const { dir } = await exportKnowledge({ root, base: BASE, targetDir: out });
    const target = trainedRoot().root;
    await expect(importKnowledge({ root: target, source: dir })).rejects.toThrow("TRAIN_KNOWLEDGE_LEDGER_EXISTS");
    const replaced = await importKnowledge({ root: target, source: dir, replace: true, now: new Date("2026-12-12T09:00:00Z") });
    expect(replaced.replaced).toEqual(["LAW"]);
    expect(fs.existsSync(path.join(target, "imported", "20261212-090000", "prawo", "poprzedni", "ledger.json"))).toBe(true);

    fs.writeFileSync(path.join(dir, "prawo", "lora", "adapter_model.safetensors"), Buffer.alloc(4096, 8));
    await expect(importKnowledge({ root: fs.mkdtempSync(path.join(os.tmpdir(), "lex-k-")), source: dir })).rejects.toThrow("TRAIN_KNOWLEDGE_DAMAGED");
  });

  it("refuses a manifest whose paths leave the package", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-bad-"));
    const files = [{ path: "prawo/../../evil.json", bytes: 2, sha256: createHash("sha256").update("{}").digest("hex") }];
    fs.writeFileSync(path.join(dir, KNOWLEDGE_MANIFEST), JSON.stringify({ format: "lex-machina/bielik-knowledge", version: 1, base: BASE, tracks: { LAW: {} }, files }));
    expect(() => inspectKnowledge(dir)).toThrow("TRAIN_KNOWLEDGE_FORMAT");
    expect(() => inspectKnowledge("relative/path")).toThrow("TRAIN_IMPORT_NOT_ABSOLUTE");
  });

  it("carries the finished model and checks it", async () => {
    const { root } = trainedRoot();
    const gguf = path.join(root, "bielik-lex.Q4_K_M.gguf");
    fs.writeFileSync(gguf, "GGUF-test");
    const sha256 = createHash("sha256").update("GGUF-test").digest("hex");
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "lex-knowledge-out-"));
    const model = { ggufPath: gguf, sha256, filename: "Bielik-11B-v3.2-Lex-20261201.Q4_K_M.gguf", id: "local/bielik-11b-v3.2-lex-20261201-q4km", displayName: "Bielik", quantization: "Q4_K_M" };
    const { dir, manifest } = await exportKnowledge({ root, base: BASE, targetDir: out, model });
    expect(manifest.model?.filename).toBe(model.filename);
    const imported = await importKnowledge({ root: fs.mkdtempSync(path.join(os.tmpdir(), "lex-k-")), source: dir });
    expect(fs.readFileSync(imported.model!.ggufPath, "utf8")).toBe("GGUF-test");
    await expect(exportKnowledge({ root, base: BASE, targetDir: out, model: { ...model, sha256: "0".repeat(64) } })).rejects.toThrow("TRAIN_EXPORT_VERIFY_FAILED");
  });
});
