import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { CaseLawDatabase, caseLawDisk } from "../src/case-law-db.js";
import { interruptedRun, SyncContext } from "../src/case-law-sync.js";

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.LEX_DISK_WAIT_MS;
});

const context = () => new SyncContext(new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-disk-wait-"))), async () => new Response("treść"), 10, 0, () => new Date());

it("waits for a busy disk and goes on with the download", async () => {
  process.env.LEX_DISK_WAIT_MS = "50";
  const check = vi.spyOn(caseLawDisk, "check").mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const ctx = context();
  expect(await ctx.html("https://example.test/")).toBe("treść");
  expect(check).toHaveBeenCalledTimes(2);
  expect(ctx.held).toBe(false);
});

it("names the disk, not the source, when the disk stays silent, and the build tries again", async () => {
  process.env.LEX_DISK_WAIT_MS = "1";
  vi.spyOn(caseLawDisk, "check").mockResolvedValue(false);
  const error = await context().html("https://example.test/").then(() => "", (caught: Error) => caught.message);
  expect(error).toMatch(/^DISK_SILENT: dysk/u);
  expect(error).not.toMatch(/brak odpowiedzi źródła/u);
  expect(interruptedRun(error)).toBe(true);
});
