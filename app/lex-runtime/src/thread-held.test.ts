import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { runAdapter, SyncContext, type SyncAdapter, type SyncFetch } from "./case-law-sync.js";
import { ThreadWatch, threadWatch } from "./thread-held.js";

afterEach(() => vi.restoreAllMocks());

it("reports a stop of the thread and tells the requests of that time from the others", () => {
  let now = 1_000_000;
  const heard: number[] = [];
  const watch = new ThreadWatch((ms) => heard.push(ms), () => now);
  for (let second = 0; second < 5; second += 1) { now += 1_100; watch.tick(); }
  expect(heard).toEqual([]);
  const before = now;
  now += 76_000;
  watch.tick();
  expect(heard).toEqual([75_000]);
  expect(watch.heldSince(before)).toBe(true);
  expect(watch.heldSince(now)).toBe(false);
});

it("asks the source again, beyond its usual tries, when the application itself stood still", async () => {
  process.env.LEX_SYNC_RETRY_MS = "1";
  let calls = 0;
  const fetcher: SyncFetch = async () => {
    calls += 1;
    if (calls <= 4) throw Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } });
    return new Response("jest");
  };
  const context = () => new SyncContext(new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-held-"))), fetcher, 10, 0, () => new Date());
  try {
    await expect(context().html("https://example.test/")).rejects.toThrow(/terminated/u);
    expect(calls).toBe(3);
    calls = 0;
    vi.spyOn(threadWatch, "heldSince").mockReturnValue(true);
    expect(await context().html("https://example.test/")).toBe("jest");
    // A thread that stands still all the time does not keep the run for ever.
    calls = -100;
    await expect(context().html("https://example.test/")).rejects.toThrow(/terminated/u);
    expect(calls).toBe(-92);
  } finally {
    delete process.env.LEX_SYNC_RETRY_MS;
  }
});

it("does not call the application's own stop the source's silence or fault", async () => {
  const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-held-")));
  const breaks = { source: "RF", label: "", progress: () => "", run: async (ctx: SyncContext) => { ctx.lastHost = "example.test"; throw Object.assign(new TypeError("terminated"), { cause: { code: "UND_ERR_SOCKET" } }); } } as unknown as SyncAdapter;
  const slow = { ...breaks, run: () => new Promise<void>((resolve) => setTimeout(resolve, 400)) } as unknown as SyncAdapter;
  const run = (adapter: SyncAdapter, stallMs?: number) => runAdapter(adapter, database(), async () => new Response(""), 5, 0, undefined, null, async () => "diagnoza źródła", stallMs);
  expect((await run(breaks)).error).toContain("diagnoza źródła");
  expect((await run(slow, 100)).error).toMatch(/RUN_STALLED/u);
  const held = vi.spyOn(threadWatch, "heldSince").mockReturnValue(true);
  expect((await run(breaks)).error).toContain("przyczyna po stronie komputera");
  expect((await run(slow, 100)).error).toBeUndefined();
  expect(held).toHaveBeenCalled();
});
