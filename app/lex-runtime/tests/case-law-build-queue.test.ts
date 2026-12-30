import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";
vi.hoisted(() => {
  process.env.LEX_CASE_LAW_PARALLEL_BUILDS = "1";
  process.env.LEX_CASE_LAW_SYNC = "0";
});
import { CaseLawDatabase, caseLawDisk, setSharedCaseLawDatabase } from "../src/case-law-db.js";
import { buildCaseLawSource, caseLawSyncStatus, rfAdapter, runAdapter, startCaseLawSync, stopCaseLawBuild, type SyncAdapter } from "../src/case-law-sync.js";

// The window of 2026-12-24: eight sources showed "the disk does not answer" from 19:00 on, while the
// others, on the same disk, were downloading.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lex-queue-"));
process.env.LEX_CASE_LAW_DB_DIR = directory;
const db = new CaseLawDatabase(directory);
setSharedCaseLawDatabase(db);
let free = () => {};
const long: SyncAdapter = { source: "SN", label: "SN (test)", progress: () => "", run: () => new Promise<void>((resolve) => { free = resolve; }) };
let kioRun = false;
let seen: unknown = "not run";
const kio: SyncAdapter = { source: "KIO", label: "KIO (test)", progress: () => "", async run() { if (!kioRun) seen = status("KIO")?.lastRun; kioRun = true; } };
const status = (source: string) => caseLawSyncStatus().sources.find((item) => item.source === source);
const stop = startCaseLawSync({ adapters: [long, kio], fetcher: async () => new Response("ok"), budget: 2, gapMs: 0, waitRetryMs: 10, intervalMs: 3_600_000 });
afterAll(() => {
  stop();
  setSharedCaseLawDatabase(null);
  fs.rmSync(directory, { recursive: true, force: true });
});

it("a source whose disk answers again says it waits for its turn, and nothing of the disk once it runs", async () => {
  const silent = vi.spyOn(caseLawDisk, "answers", "get").mockReturnValue(false);
  buildCaseLawSource("KIO");
  expect(status("KIO")?.lastRun).toMatchObject({ held: true, waiting: expect.stringMatching(/^dysk z bazą/u) });
  silent.mockRestore();
  buildCaseLawSource("SN");
  buildCaseLawSource("KIO");
  expect(status("KIO")?.lastRun).toMatchObject({ held: true, waiting: expect.stringMatching(/^czeka na swoją kolej/u) });
  stopCaseLawBuild("SN");
  free();
  // The place is taken by the waiting source by itself.
  await vi.waitFor(() => expect(kioRun).toBe(true));
  expect(seen).toBeNull();
});

it("the source waiting longest gets the free place, not the one that has just left it", async () => {
  const order: string[] = [];
  const batch = (source: string): SyncAdapter => ({ source, label: source, progress: () => "", async run(ctx) { order.push(source); await ctx.get("https://example.test/a"); await ctx.get("https://example.test/b"); } }) as SyncAdapter;
  const end = startCaseLawSync({ adapters: ["TK", "UODO", "KNF"].map(batch), fetcher: async () => new Response("ok"), budget: 2, gapMs: 0, waitRetryMs: 5, intervalMs: 3_600_000 });
  for (const source of ["TK", "UODO", "KNF"]) buildCaseLawSource(source);
  await vi.waitFor(() => expect(order.length).toBeGreaterThanOrEqual(9), { timeout: 5_000 });
  for (const source of ["TK", "UODO", "KNF"]) stopCaseLawBuild(source);
  end();
  expect(order.slice(0, 9)).toEqual(["TK", "UODO", "KNF", "TK", "UODO", "KNF", "TK", "UODO", "KNF"]);
});

it("a build that has not run yet says it waits for its turn, and a long run gives its place up", async () => {
  process.env.LEX_CASE_LAW_TURN_MS = "20";
  let turns = 0;
  const slow: SyncAdapter = { source: "TK", label: "TK", progress: () => "", async run(ctx) { turns += 1; while (ctx.open) await new Promise((resolve) => setTimeout(resolve, 5)); if (turns > 3) ctx.requests = 0; } } as SyncAdapter;
  let ran = 0;
  const quick: SyncAdapter = { source: "WSD", label: "WSD", progress: () => "", async run() { ran += 1; } } as SyncAdapter;
  const end = startCaseLawSync({ adapters: [slow, quick], fetcher: async () => new Response("ok"), budget: 600, gapMs: 0, waitRetryMs: 5, intervalMs: 3_600_000 });
  buildCaseLawSource("TK");
  buildCaseLawSource("WSD");
  expect(status("WSD")).toMatchObject({ building: true, lastRun: { at: null, held: true, waiting: expect.stringMatching(/^czeka na swoją kolej.*\(1\. w kolejce\)$/u) } });
  await vi.waitFor(() => expect(ran).toBe(1));
  // The long one goes on from its place: it was not taken for finished.
  await vi.waitFor(() => expect(turns).toBeGreaterThan(1));
  expect(status("TK")?.building).toBe(true);
  stopCaseLawBuild("TK");
  delete process.env.LEX_CASE_LAW_TURN_MS;
  end();
});

it("a PDF that cannot be read does not stop the Rzecznik Finansowy: its card is kept, the next one is read", async () => {
  db.saveState("RF:archive", { at: "2026-12-24T00:00:00.000Z" });
  const broken = new Uint8Array(17 * 1024 * 1024);
  broken.set([0x25, 0x50, 0x44, 0x46]);
  const site = (async (url: string) => {
    if (/raport\.pdf$/u.test(url)) return new Response(broken, { headers: { "content-type": "application/pdf" } });
    if (/drugi\/$/u.test(url)) return new Response(`<article>${"Stanowisko w sprawie reklamacji. ".repeat(20)}</article>`, { headers: { "content-type": "text/html" } });
    return new Response('<a href="/wp-content/uploads/raport.pdf">Raport</a><a href="/istotne-poglady/drugi/">Drugi</a>', { headers: { "content-type": "text/html" } });
  }) as never;
  const run = await runAdapter(rfAdapter, db, site, 50, 0, () => new Date("2026-12-24T19:00:00Z"));
  expect(run.error).toBeUndefined();
  expect(db.count("RF")).toBe(2);
});
