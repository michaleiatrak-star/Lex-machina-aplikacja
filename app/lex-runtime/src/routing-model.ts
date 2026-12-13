import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WorkerEmbedder } from "./case-law-semantic.js";
import { downloadVerified, sizeOf, type FetchLike, type VerifiedFile } from "./verified-download.js";

/**
 * The model of domain routing by meaning (semantic-routing.ts): sdadas/mmlw-roberta-base
 * (Apache-2.0, trained for Polish, 768 dimensions), int8 ONNX made by
 * app/installer/convert-routing-model.py and published as release routing-model-mmlw-1. CLS token,
 * prefix "zapytanie: ". Measured 2026-12-13 against multilingual-e5-small (the case-law model, which
 * routed before), full pipeline, first domain: routing-10000 93.2% -> 94.2%, DR pack test
 * 78.4% -> 80.9%, holdout 95% -> 97%, 100 matters in everyday words 80% -> 85%.
 *
 * Downloaded once (128 MB) in the background after start, checked by SHA-256; separate from the
 * case-law model, so routing by meaning works without the case-law search turned on.
 * LEX_SEMANTIC_ROUTING=0 turns both the download and the routing off.
 */

const RELEASE = "https://github.com/michaleiatrak-star/Lex-machina-aplikacja/releases/download/routing-model-mmlw-1";
export const ROUTING_MODEL_FILES: VerifiedFile[] = [
  { filename: "model.onnx", url: `${RELEASE}/model.onnx`, sha256: "e2857eaf334dc12bf213dd2ae56614b03e54b0bb7b03b06e86f979851128ec99", bytes: 125_064_776 },
  { filename: "tokenizer.json", url: `${RELEASE}/tokenizer.json`, sha256: "c3b158a9b77c286c6a9257b9d7a9c309d0e459bff96696d5d6552aa2918040a2", bytes: 3_355_789 }
];
export const ROUTING_MODEL_DIMENSIONS = 768;
export const ROUTING_WORKER_OPTIONS = ["--pooling", "cls", "--query-prefix", "zapytanie: ", "--passage-prefix", ""];

export function routingModelDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "models", "mmlw-roberta-base") : path.join(os.homedir(), ".lex-machina", "models", "mmlw-roberta-base");
}

export function routingModelInstalled(dir = routingModelDir()): boolean {
  return ROUTING_MODEL_FILES.every((file) => sizeOf(path.join(dir, file.filename)) === file.bytes);
}

export async function installRoutingModel(dir = routingModelDir(), fetchImpl?: FetchLike): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of ROUTING_MODEL_FILES) await downloadVerified(file, path.join(dir, file.filename), "ROUTING_MODEL", undefined, fetchImpl);
}

export function routingEmbedder(dir = routingModelDir(), python?: string): WorkerEmbedder {
  return new WorkerEmbedder(dir, python, undefined, ROUTING_WORKER_OPTIONS);
}

let installing: Promise<boolean> | null = null;

/**
 * Downloads the model when it is missing (once per run; a failure is retried at the next start).
 * Resolves true when the model is on this computer.
 */
export function ensureRoutingModel(fetchImpl?: FetchLike, dir = routingModelDir()): Promise<boolean> {
  if (process.env.LEX_SEMANTIC_ROUTING === "0") return Promise.resolve(false);
  if (routingModelInstalled(dir)) return Promise.resolve(true);
  installing ??= installRoutingModel(dir, fetchImpl)
    .then(() => true)
    .catch((error) => {
      process.stderr.write(`LEX_ROUTING_MODEL:${error instanceof Error ? error.message : String(error)}\n`);
      return false;
    });
  return installing;
}
