import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
vi.hoisted(() => {
  delete process.env.LEX_CASE_LAW_SYNC;
});
import { CaseLawDatabase, setSharedCaseLawDatabase } from "../src/case-law-db.js";
import { buildCaseLawSource, caseLawSyncStatus, REFRESH_EVERY_MS, startCaseLawSync, stopCaseLawBuild, type SyncAdapter } from "../src/case-law-sync.js";
import { checkedSourceFetcher } from "../src/eli/checked-source-fetcher.js";

// User 2026-12-24: "a czy po zakończeniu pobierania będzie mechanizm badania czy są nowe".
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-refresh-"));
const db = new CaseLawDatabase(directory);
setSharedCaseLawDatabase(db);
const runs: string[] = [];
const adapter = (source: string, progress: string, waiting = false): SyncAdapter => ({
  source, label: source, progress: () => progress,
  async run(ctx) { runs.push(source); if (waiting) ctx.waiting = "kod z obrazka"; await ctx.get("https://example.test/"); }
}) as SyncAdapter;
const start = (adapters: SyncAdapter[], server = false) => startCaseLawSync({ adapters, isServerMode: () => server, database: () => db, fetcher: async () => new Response("ok"), budget: 5, gapMs: 0, waitRetryMs: 5, reconnectMs: 5, intervalMs: 20 });
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
const FULL = "pobrane w całości (2026-12-01); dociąganie nowych";
afterAll(() => {
  setSharedCaseLawDatabase(null);
  fs.rmSync(directory, { recursive: true, force: true });
});

it("on a desktop a source downloaded in full is looked at once a day; one not started or stopped half-way is not", async () => {
  const stop = start([adapter("TK", FULL), adapter("KIO", "nie rozpoczęto"), adapter("KNF", "pełne pobieranie w toku")]);
  await settle();
  expect(runs).toEqual(["TK"]);
  // A day later it is due again.
  db.saveState("BUILD:refreshed", { TK: new Date(Date.now() - REFRESH_EVERY_MS - 1000).toISOString() });
  await settle();
  stop();
  expect(runs).toEqual(["TK", "TK"]);
});

it("a look waiting for the user's check ends and is not kept over a restart; the user's own build waits", async () => {
  runs.length = 0;
  db.saveState("BUILD:refreshed", null);
  const stop = start([adapter("SP", FULL, true)]);
  await settle();
  expect(runs).toEqual(["SP"]);
  expect(db.state("BUILD:sources")).toBeNull();
  buildCaseLawSource("SP");
  await vi.waitFor(() => expect(runs.length).toBeGreaterThan(3));
  expect(caseLawSyncStatus().sources.find((item) => item.source === "SP")).toMatchObject({ building: true, refreshing: false });
  stopCaseLawBuild("SP");
  // Stopped by the administrator: not started again ten minutes later.
  await settle();
  const count = runs.length;
  await settle();
  expect(runs.length).toBe(count);
  stop();
});

it("a look nobody asked for opens no window for the check", async () => {
  const opened: boolean[] = [];
  const source = { host: "example.test", url: "https://example.test/", isCheck: (html: string) => html.includes("kod"), visibleOnly: true };
  const ask = (quiet: boolean) => checkedSourceFetcher(source, async () => new Response("kod"), { quiet, open: async (_url, _host, headless) => { opened.push(headless); return null; } })("https://example.test/a");
  await ask(true);
  expect(opened).toEqual([]);
  await ask(false);
  await vi.waitFor(() => expect(opened).toEqual([false]));
});
