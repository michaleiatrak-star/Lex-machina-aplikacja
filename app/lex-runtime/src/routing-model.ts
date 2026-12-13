import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { E5_FILES, semanticModelDir, semanticModelInstalled, WorkerEmbedder } from "./case-law-semantic.js";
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
 *
 * Polish law routes on this model. Another country's law routes on multilingual-e5-small (the model of
 * the case-law search), on an index its jurisdiction pack ships: the index names its model by the hash
 * of model.onnx (routingModelFor).
 */

const RELEASE = "https://github.com/michaleiatrak-star/Lex-machina-aplikacja/releases/download/routing-model-mmlw-1";
export const ROUTING_MODEL_FILES: VerifiedFile[] = [
  { filename: "model.onnx", url: `${RELEASE}/model.onnx`, sha256: "ab56951d1727656d15086e41a8c9bc8946ba4cc7122cb543ee5cb831f38cdda7", bytes: 125_089_422 },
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

/** A model routing by meaning: its files, vector size and the worker's pooling and prefixes. */
export type RoutingModel = { key: "mmlw" | "e5"; files: VerifiedFile[]; dimensions: number; options: string[]; dir: () => string };

export const MMLW_ROUTING: RoutingModel = {
  key: "mmlw",
  files: ROUTING_MODEL_FILES,
  dimensions: ROUTING_MODEL_DIMENSIONS,
  options: ROUTING_WORKER_OPTIONS,
  dir: () => routingModelDir()
};

/** Routing's own copy of e5, so that fetching it does not start the case-law indexing (startSemanticSearch). */
export function e5RoutingDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA?.trim();
  return base ? path.join(base, "LexMachina", "models", "multilingual-e5-small-routing") : path.join(os.homedir(), ".lex-machina", "models", "multilingual-e5-small-routing");
}

export const E5_ROUTING: RoutingModel = {
  key: "e5",
  files: E5_FILES,
  dimensions: 384,
  options: [],
  // The case-law search's copy when the administrator turned that search on: no second download.
  dir: () => (semanticModelInstalled() ? semanticModelDir() : e5RoutingDir())
};

const ROUTING_MODELS = [MMLW_ROUTING, E5_ROUTING];

/** The model an index was built on (its "model": the SHA-256 of model.onnx); null for an unknown one. */
export function routingModelFor(sha256: string | undefined): RoutingModel | null {
  return ROUTING_MODELS.find((model) => model.files[0]!.sha256 === sha256) ?? null;
}

export function modelInstalled(model: RoutingModel, dir = model.dir()): boolean {
  return model.files.every((file) => sizeOf(path.join(dir, file.filename)) === file.bytes);
}

export function embedderFor(model: RoutingModel, dir = model.dir(), python?: string): WorkerEmbedder {
  return new WorkerEmbedder(dir, python, undefined, model.options);
}

const fetching = new Map<string, Promise<boolean>>();

/** ensureRoutingModel for any routing model: once per run, verified; true when it is on this computer. */
export function ensureModel(model: RoutingModel, fetchImpl?: FetchLike): Promise<boolean> {
  if (model.key === "mmlw") return ensureRoutingModel(fetchImpl);
  if (process.env.LEX_SEMANTIC_ROUTING === "0") return Promise.resolve(false);
  if (modelInstalled(model)) return Promise.resolve(true);
  const dir = e5RoutingDir();
  let running = fetching.get(model.key);
  if (!running) {
    running = (async () => {
      fs.mkdirSync(dir, { recursive: true });
      for (const file of model.files) await downloadVerified(file, path.join(dir, file.filename), "ROUTING_MODEL", undefined, fetchImpl);
      return true;
    })().catch((error) => {
      process.stderr.write(`LEX_ROUTING_MODEL:${error instanceof Error ? error.message : String(error)}\n`);
      return false;
    });
    fetching.set(model.key, running);
  }
  return running;
}
