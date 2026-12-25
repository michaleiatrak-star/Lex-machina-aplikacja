import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as nodeCrypto from "node:crypto";
import { derivePasswordKey } from "../src/auth/crypto.js";

const POLICY = { algorithm: "ARGON2ID" as const, version: 19 as const, memoryKiB: 65_536, iterations: 3, parallelism: 1, keyLength: 32 };

describe("logowanie, gdy pula wątków jest zajęta", () => {
  it("klucz jest ten sam co z argon2 z puli", async () => {
    const salt = Buffer.alloc(16, 7);
    const expected = (nodeCrypto as unknown as { argon2Sync(name: string, parameters: object): Buffer }).argon2Sync("argon2id", {
      message: Buffer.from("zażółć gęślą"), nonce: salt, parallelism: 1, tagLength: 32, memory: 65_536, passes: 3
    });
    expect((await derivePasswordKey("zażółć gęślą", salt, POLICY)).equals(expected)).toBe(true);
  });

  it.skipIf(process.platform === "win32")("nie czeka na wolne odczyty dysku", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-pool-"));
    const pipes = Array.from({ length: 24 }, (_, index) => path.join(directory, `p${index}`));
    execFileSync("mkfifo", pipes);
    // Each open waits for a writer, as a read of a disk that does not answer.
    const reads = pipes.map((file) => fs.promises.open(file, "r"));
    let released = false;
    const release = setTimeout(() => {
      released = true;
      for (const file of pipes) fs.closeSync(fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
    }, 6_000);
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await derivePasswordKey("poprawne-haslo", Buffer.alloc(16, 1), POLICY);
      expect(released).toBe(false);
    } finally {
      clearTimeout(release);
      // A held-open writer lets every waiting read finish.
      const writers = pipes.map((file) => fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
      for (const handle of await Promise.all(reads)) await handle.close();
      writers.forEach((descriptor) => fs.closeSync(descriptor));
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 20_000);
});
