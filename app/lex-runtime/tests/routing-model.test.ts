import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureRoutingModel, installRoutingModel, ROUTING_MODEL_FILES, ROUTING_WORKER_OPTIONS, routingModelDir, routingModelInstalled } from "../src/routing-model.js";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lex-routing-model-"));
const body = (bytes: Buffer) => ({ ok: true, status: 200, body: (async function* () { yield new Uint8Array(bytes); })() });

describe("routing model download", () => {
  afterEach(() => {
    delete process.env.LEX_SEMANTIC_ROUTING;
  });

  it("downloads from the project's release, pinned by SHA-256 and size, next to the case-law model", () => {
    for (const file of ROUTING_MODEL_FILES) {
      expect(file.url).toMatch(/^https:\/\/github\.com\/michaleiatrak-star\/Lex-machina-aplikacja\/releases\/download\/routing-model-mmlw-1\//);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.bytes).toBeGreaterThan(1_000_000);
    }
    expect(routingModelDir({ LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" } as NodeJS.ProcessEnv)).toContain(path.join("LexMachina", "models", "mmlw-roberta-base"));
    expect(ROUTING_WORKER_OPTIONS).toEqual(["--pooling", "cls", "--query-prefix", "zapytanie: ", "--passage-prefix", ""]);
  });

  it("refuses a file whose hash differs and keeps nothing of it", async () => {
    const dir = temp();
    const fake = Buffer.alloc(ROUTING_MODEL_FILES[0]!.bytes, 1);
    await expect(installRoutingModel(dir, async () => body(fake))).rejects.toThrow(/ROUTING_MODEL_CHECKSUM_MISMATCH:model\.onnx/);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(routingModelInstalled(dir)).toBe(false);
    expect(createHash("sha256").update(fake).digest("hex")).not.toBe(ROUTING_MODEL_FILES[0]!.sha256);
  });

  it("does not download when routing by meaning is turned off, and reports a failed download as not ready", async () => {
    process.env.LEX_SEMANTIC_ROUTING = "0";
    let calls = 0;
    expect(await ensureRoutingModel(async () => (calls++, body(Buffer.alloc(1))), temp())).toBe(false);
    expect(calls).toBe(0);
    delete process.env.LEX_SEMANTIC_ROUTING;
    expect(await ensureRoutingModel(async () => ({ ok: false, status: 404, body: null }), temp())).toBe(false);
  });
});
