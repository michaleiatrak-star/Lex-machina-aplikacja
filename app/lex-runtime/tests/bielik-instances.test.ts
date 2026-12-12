import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bielikModelId, bielikVersionOfId, discoverBielikInstances, validBielikInstance } from "../src/bielik-instances.js";
import { LocalModelRuntime } from "../src/local-model-runtime.js";
import { configureDomainFallback, domainFallbackTarget, setDomainFallbackLocalResolver } from "../src/domain-fallback.js";

const SHA = (digit: string) => digit.repeat(64);
const REV = (digit: string) => digit.repeat(40);

// The publisher's repositories as the Hugging Face API lists them (read 2026-12-10, shortened).
function hub(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    "https://huggingface.co/api/models?author=speakleash&search=Bielik-11B-v&limit=500": [
      { id: "speakleash/Bielik-11B-v3.0-Instruct-GGUF" },
      { id: "speakleash/Bielik-11B-v3.1-Instruct-GGUF" },
      { id: "speakleash/Bielik-11B-v3.2-Instruct-GGUF" },
      { id: "speakleash/Bielik-11B-v3.2-DFlash-GGUF" },
      { id: "speakleash/Bielik-11B-v3.2-Instruct-MLX-4bit" },
      { id: "speakleash/Bielik-11B-v2.6-Instruct-GGUF" }
    ],
    "https://huggingface.co/api/models/speakleash/Bielik-11B-v3.2-Instruct-GGUF?expand[]=sha&expand[]=gguf&expand[]=cardData": {
      sha: REV("7"),
      cardData: { license: "apache-2.0" },
      gguf: { context_length: 32_768 }
    },
    [`https://huggingface.co/api/models/speakleash/Bielik-11B-v3.2-Instruct-GGUF/tree/${REV("7")}`]: [
      { path: "Bielik-11B-v3.2-Instruct.Q4_K_M.gguf", size: 6_724_115_232, lfs: { oid: SHA("e"), size: 6_724_115_232 } },
      { path: "Bielik-11B-v3.2-Instruct.Q8_0.gguf", size: 11_868_875_552, lfs: { oid: SHA("d"), size: 11_868_875_552 } }
    ],
    "https://huggingface.co/api/models/speakleash/Bielik-11B-v3.1-Instruct-GGUF?expand[]=sha&expand[]=gguf&expand[]=cardData": {
      sha: REV("8"),
      cardData: { license: "apache-2.0" },
      gguf: { context_length: 32_768 }
    },
    [`https://huggingface.co/api/models/speakleash/Bielik-11B-v3.1-Instruct-GGUF/tree/${REV("8")}`]: [
      { path: "Bielik-11B-v3.1-Instruct.Q4_K_M.gguf", size: 6_724_115_232, lfs: { oid: SHA("2"), size: 6_724_115_232 } }
    ],
    ...overrides
  };
  const asked: string[] = [];
  const fetchImpl = async (url: string) => {
    asked.push(url);
    return url in answers
      ? { ok: true, status: 200, json: async () => answers[url] }
      : { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, asked };
}

describe("newer Bielik versions from the publisher's repository", () => {
  it("finds Instruct GGUF versions newer than v3.0, pinned to the revision and the LFS hash", async () => {
    const { fetchImpl, asked } = hub();
    const found = await discoverBielikInstances({ fetchImpl, base: { minimumContext: 32_000, maximumRuntimeContext: 200_000 } });
    expect(found.skipped).toEqual([]);
    expect(found.instances.map((item) => item.id)).toEqual(["local/bielik-11b-v3.2-q4km", "local/bielik-11b-v3.1-q4km"]);
    expect(found.instances[0]).toMatchObject({
      filename: "Bielik-11B-v3.2-Instruct.Q4_K_M.gguf",
      sha256: SHA("e"),
      url: `https://huggingface.co/speakleash/Bielik-11B-v3.2-Instruct-GGUF/resolve/${REV("7")}/Bielik-11B-v3.2-Instruct.Q4_K_M.gguf`,
      nativeContext: 32_768,
      minimumContext: 32_000,
      sizeBytes: 6_724_115_232,
      license: "apache-2.0",
      version: "3.2"
    });
    // DFlash (a draft model), MLX and older versions are not asked about.
    expect(asked.some((url) => url.includes("DFlash") || url.includes("MLX") || url.includes("v2.6") || url.includes("v3.0"))).toBe(false);
  });

  it("skips a repository with another license or without the file, and goes on with the others", async () => {
    const { fetchImpl } = hub({
      "https://huggingface.co/api/models/speakleash/Bielik-11B-v3.2-Instruct-GGUF?expand[]=sha&expand[]=gguf&expand[]=cardData": {
        sha: REV("7"),
        cardData: { license: "other" },
        gguf: { context_length: 32_768 }
      },
      [`https://huggingface.co/api/models/speakleash/Bielik-11B-v3.1-Instruct-GGUF/tree/${REV("8")}`]: [{ path: "README.md", size: 10 }]
    });
    const found = await discoverBielikInstances({ fetchImpl, base: {} });
    expect(found.instances).toEqual([]);
    expect(found.skipped).toEqual([
      { repository: "speakleash/Bielik-11B-v3.2-Instruct-GGUF", reason: "BIELIK_HF_LICENSE:other" },
      { repository: "speakleash/Bielik-11B-v3.1-Instruct-GGUF", reason: "BIELIK_HF_FILE_MISSING:Bielik-11B-v3.1-Instruct.Q4_K_M.gguf" }
    ]);
  });

  it("ids: v3.0 keeps the release's id, newer ones carry the version", () => {
    expect(bielikModelId([3, 0])).toBe("local/bielik-11b-v3-q4km");
    expect(bielikModelId([3, 2])).toBe("local/bielik-11b-v3.2-q4km");
    expect(bielikVersionOfId("local/bielik-11b-v3-q4km")).toEqual([3, 0]);
    expect(bielikVersionOfId("local/bielik-11b-v3.2-q4km")).toEqual([3, 2]);
    expect(bielikVersionOfId("local/bielik-11b-v3-lex-20261130-101500-q4km")).toEqual([3, 0]);
    expect(bielikVersionOfId("local/mistral-nemo-12b-q4km")).toBeNull();
  });

  it("an entry changed after the check (address, hash, id) is not accepted", async () => {
    const { fetchImpl } = hub();
    const [entry] = (await discoverBielikInstances({ fetchImpl, base: {} })).instances;
    expect(validBielikInstance(entry)).not.toBeNull();
    expect(validBielikInstance({ ...entry, url: "https://example.com/Bielik-11B-v3.2-Instruct.Q4_K_M.gguf" })).toBeNull();
    expect(validBielikInstance({ ...entry, sha256: "abc" })).toBeNull();
    expect(validBielikInstance({ ...entry, id: "local/bielik-11b-v3-q4km" })).toBeNull();
    expect(validBielikInstance({ ...entry, filename: "../x.gguf" })).toBeNull();
  });
});

describe("a newer Bielik in the local AI", () => {
  function runtime() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-bielik-instances-"));
    const runtimeRoot = path.join(root, "runtime");
    fs.mkdirSync(runtimeRoot, { recursive: true });
    fs.writeFileSync(
      path.join(runtimeRoot, "release-source.json"),
      JSON.stringify({
        models: {
          localLlm: [
            { id: "local/bielik-11b-v3-q4km", displayName: "Bielik 11B v3 Instruct Q4_K_M", filename: "Bielik-11B-v3.0-Instruct.Q4_K_M.gguf", url: "https://x/b.gguf", sha256: SHA("1"), quantization: "Q4_K_M", nativeContext: 32_768, minimumContext: 32_000, maximumRuntimeContext: 200_000, license: "Apache-2.0" }
          ]
        }
      })
    );
    return { root, models: new LocalModelRuntime({ rootDir: path.join(root, "local"), runtimeRoot, port: 54_341 }) };
  }

  it("joins the model list next to the installed one, with its source", async () => {
    const { root, models } = runtime();
    const { fetchImpl } = hub();
    const checked = await models.checkBielikInstances(fetchImpl);
    expect(checked.models.map((item) => item.id)).toEqual(["local/bielik-11b-v3.2-q4km", "local/bielik-11b-v3.1-q4km"]);
    const listed = models.listModels();
    expect(listed.map((item) => item.id)).toEqual(["local/bielik-11b-v3-q4km", "local/bielik-11b-v3.2-q4km", "local/bielik-11b-v3.1-q4km"]);
    expect(listed[1]).toMatchObject({ installed: false, minimumContextWindow: 32_000, instance: { origin: "HF_SPEAKLEASH", repository: "speakleash/Bielik-11B-v3.2-Instruct-GGUF", revision: REV("7") } });
    // A tampered list on disk drops the entry instead of downloading from elsewhere.
    const file = path.join(root, "local", "model-instances.json");
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    saved.models[0].url = "https://example.com/evil.gguf";
    fs.writeFileSync(file, JSON.stringify(saved));
    expect(models.listModels().map((item) => item.id)).toEqual(["local/bielik-11b-v3-q4km", "local/bielik-11b-v3.1-q4km"]);
  });

  it("the provisioner gets a manifest naming only the newer version, the rest of the release kept", async () => {
    const { models } = runtime();
    const [entry] = (await models.checkBielikInstances(hub().fetchImpl)).models;
    const instance = models.bielikInstances().find((item) => item.id === entry!.id)!;
    const staged = (models as unknown as { stageInstanceManifest(value: unknown): string }).stageInstanceManifest(instance);
    const manifest = JSON.parse(fs.readFileSync(staged, "utf8"));
    expect(manifest.models.localLlm).toEqual([
      expect.objectContaining({ id: "local/bielik-11b-v3.2-q4km", url: instance.url, sha256: SHA("e"), filename: "Bielik-11B-v3.2-Instruct.Q4_K_M.gguf" })
    ]);
    expect(manifest.models.localLlm[0].instanceSource).toBeUndefined();
  });

  it("the Bielik a setting names is the installed newest one (domain fallback, routing)", async () => {
    const { root, models } = runtime();
    await models.checkBielikInstances(hub().fetchImpl);
    expect(models.bielikFamilyMember("local/bielik-11b-v3-q4km")).toBe("local/bielik-11b-v3-q4km");
    fs.mkdirSync(path.join(root, "local", "models"), { recursive: true });
    fs.writeFileSync(path.join(root, "local", "models", "Bielik-11B-v3.1-Instruct.Q4_K_M.gguf"), "x");
    expect(models.bielikFamilyMember("local/bielik-11b-v3-q4km")).toBe("local/bielik-11b-v3.1-q4km");
    expect(models.bielikFamilyMember("local/mistral-nemo-12b-q4km")).toBe("local/mistral-nemo-12b-q4km");

    configureDomainFallback(null);
    setDomainFallbackLocalResolver((id) => models.bielikFamilyMember(id));
    try {
      expect(domainFallbackTarget("local/bielik-11b-v3-q4km", { provider: "anthropic", model: "x" })).toEqual({ provider: "openai", model: "local/bielik-11b-v3.1-q4km" });
    } finally {
      setDomainFallbackLocalResolver(null);
    }
  });

  it("a model trained here is installed from its GGUF, checked by hash", async () => {
    const { root, models } = runtime();
    const gguf = path.join(root, "bielik-lex.Q4_K_M.gguf");
    fs.writeFileSync(gguf, "GGUF-trained");
    const sha256 = "2cc0cc3a2e7c7b5ba4b4fa20d0d4a5b3c9d06f74d4bf1f8b5d35a1a0d4e15d73";
    await expect(
      models.installTrainedBielik({ ggufPath: gguf, sha256, filename: "Bielik-11B-v3.0-Lex-20261130-101500.Q4_K_M.gguf", id: "local/bielik-11b-v3-lex-20261130-101500-q4km", displayName: "Bielik Lex", quantization: "Q4_K_M" })
    ).rejects.toThrow("LOCAL_MODEL_TRAINED_HASH_MISMATCH");
    const real = (await import("node:crypto")).createHash("sha256").update("GGUF-trained").digest("hex");
    const installed = await models.installTrainedBielik({ ggufPath: gguf, sha256: real, filename: "Bielik-11B-v3.0-Lex-20261130-101500.Q4_K_M.gguf", id: "local/bielik-11b-v3-lex-20261130-101500-q4km", displayName: "Bielik Lex", quantization: "Q4_K_M" });
    expect(installed).toMatchObject({ id: "local/bielik-11b-v3-lex-20261130-101500-q4km", installed: true, instance: { origin: "LEX_TRAINED" } });
    expect(models.listModels().map((item) => item.id)).toContain("local/bielik-11b-v3-lex-20261130-101500-q4km");
  });

  it("a newer Bielik trained here keeps its version: source, name and context", async () => {
    const { root, models } = runtime();
    const gguf = path.join(root, "bielik-v31-lex.Q4_K_M.gguf");
    fs.writeFileSync(gguf, "GGUF-v31");
    const sha256 = (await import("node:crypto")).createHash("sha256").update("GGUF-v31").digest("hex");
    const id = "local/bielik-11b-v3.1-lex-20261211-070000-q4km";
    const installed = await models.installTrainedBielik({ ggufPath: gguf, sha256, filename: "Bielik-11B-v3.1-Lex-20261211-070000.Q4_K_M.gguf", id, displayName: "Bielik 11B v3.1 Lex", quantization: "Q4_K_M" });
    expect(installed).toMatchObject({ id, installed: true, instance: { origin: "LEX_TRAINED" } });
    expect(models.bielikInstances().find((item) => item.id === id)).toMatchObject({ version: "3.1", sourceModel: "speakleash/Bielik-11B-v3.1-Instruct" });
    // The file and the id must name the same version.
    await expect(models.installTrainedBielik({ ggufPath: gguf, sha256, filename: "Bielik-11B-v3.0-Lex-20261211-070000.Q4_K_M.gguf", id, displayName: "x", quantization: "Q4_K_M" })).rejects.toThrow("LOCAL_MODEL_TRAINED_ENTRY_INVALID");
  });

  it("trained names: one per version", async () => {
    const { trainedBielikVersion, bielikVersionOfId } = await import("../src/bielik-instances.js");
    expect(trainedBielikVersion("local/bielik-11b-v3-lex-20261130-101500-q4km")).toBe("3.0");
    expect(trainedBielikVersion("local/bielik-11b-v3.1-lex-20261211-q4km")).toBe("3.1");
    // Trained on the short skill catalog (bielik-training.ts catalogMarker).
    expect(trainedBielikVersion("local/bielik-11b-v3.2-lex-ks-20261211-101500-q4km")).toBe("3.2");
    expect(trainedBielikVersion("local/bielik-11b-v3.0-lex-20261211-q4km")).toBeNull();
    expect(trainedBielikVersion("local/bielik-11b-v3.1-q4km")).toBeNull();
    expect(bielikVersionOfId("local/bielik-11b-v3.2-lex-20261211-q4km")).toEqual([3, 2]);
  });

  it("a Mistral NeMo trained here is installed too, and is not taken for a Bielik", async () => {
    const { root, models } = runtime();
    const gguf = path.join(root, "bielik-lex.Q4_K_M.gguf");
    fs.writeFileSync(gguf, "GGUF-mistral");
    const sha256 = (await import("node:crypto")).createHash("sha256").update("GGUF-mistral").digest("hex");
    const id = "local/mistral-nemo-12b-lex-20261210-101500-q4km";
    const installed = await models.installTrainedBielik({ ggufPath: gguf, sha256, filename: "Mistral-Nemo-12B-Lex-20261210-101500.Q4_K_M.gguf", id, displayName: "Mistral NeMo 12B Lex", quantization: "Q4_K_M" });
    expect(installed).toMatchObject({ id, installed: true, instance: { origin: "LEX_TRAINED" } });
    expect(models.listModels().map((item) => item.id)).toContain(id);
    expect(models.bielikFamilyMember("local/bielik-11b-v3-q4km")).not.toBe(id);
  });
});
