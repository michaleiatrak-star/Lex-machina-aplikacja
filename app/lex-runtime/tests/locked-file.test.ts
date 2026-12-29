import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rename, whileHeld } from "../src/locked-file.js";

const failure = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });

describe("a file held by another program on Windows", () => {
  it.each(["EPERM", "EACCES", "EBUSY"])("%s passes: the save is repeated and succeeds", async (code) => {
    let calls = 0;
    const result = await whileHeld(async () => {
      calls += 1;
      if (calls < 4) throw failure(code);
      return "saved";
    }, "win32", [0, 0, 0, 0]);
    expect(result).toBe("saved");
    expect(calls).toBe(4);
  });

  it("held for good: the same error comes back after the last attempt", async () => {
    let calls = 0;
    await expect(whileHeld(async () => { calls += 1; throw failure("EPERM"); }, "win32", [0, 0])).rejects.toMatchObject({ code: "EPERM" });
    expect(calls).toBe(3);
  });

  it("other errors and other systems are not repeated", async () => {
    let calls = 0;
    await expect(whileHeld(async () => { calls += 1; throw failure("ENOENT"); }, "win32", [0])).rejects.toMatchObject({ code: "ENOENT" });
    await expect(whileHeld(async () => { calls += 1; throw failure("EPERM"); }, "linux", [0])).rejects.toMatchObject({ code: "EPERM" });
    expect(calls).toBe(2);
  });

  it("rename replaces an existing file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "lex-held-"));
    try {
      await writeFile(path.join(dir, "a"), "new");
      await writeFile(path.join(dir, "b"), "old");
      await rename(path.join(dir, "a"), path.join(dir, "b"));
      expect(await readFile(path.join(dir, "b"), "utf8")).toBe("new");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
