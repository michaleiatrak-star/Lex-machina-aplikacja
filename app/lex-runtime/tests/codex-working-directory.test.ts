import fs from "node:fs";
import { expect, it } from "vitest";
import { codexWorkingDirectory } from "../src/providers/account-session.js";

// Codex writes the folder into the first lines of every prompt: another folder, no cache.
it("every Codex call of the process works in the same, empty folder", async () => {
  const [first, second] = [await codexWorkingDirectory(), await codexWorkingDirectory()];
  expect(second).toBe(first);
  expect(fs.readdirSync(first)).toEqual([]);
  fs.rmSync(first, { recursive: true });
  const again = await codexWorkingDirectory();
  expect(fs.existsSync(again)).toBe(true);
});
