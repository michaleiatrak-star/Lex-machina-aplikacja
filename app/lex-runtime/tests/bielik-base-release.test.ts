import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Bielik 11B v3.2 is the base local model (2026-12-11): first in both release sources, pinned to the
// publisher's revision and the SHA-256 of its LFS file; v3.0 stays for installations that use it.
const REVISION = "7efdc5ab7b166405cda3519b3377235a2a095b8d";
const FILE = "Bielik-11B-v3.2-Instruct.Q4_K_M.gguf";

describe("Bielik v3.2 as the release's base model", () => {
  for (const source of ["windows-release-source.json", "macos-release-source.json"]) {
    it(source, () => {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../installer", source), "utf8"));
      const models = manifest.models.localLlm as Array<Record<string, unknown>>;
      expect(models[0]).toMatchObject({
        id: "local/bielik-11b-v3.2-q4km",
        updateFamily: "BIELIK",
        filename: FILE,
        url: `https://huggingface.co/speakleash/Bielik-11B-v3.2-Instruct-GGUF/resolve/${REVISION}/${FILE}?download=true`,
        sha256: "e416b191328c0ef938e5e64ba8deb006f8cd95530041fab8d6266279883e0d2c",
        sizeBytes: 6_724_115_232,
        nativeContext: 32_768,
        license: "Apache-2.0"
      });
      expect(models.map((item) => item.id)).toContain("local/bielik-11b-v3-q4km");
    });
  }
});
