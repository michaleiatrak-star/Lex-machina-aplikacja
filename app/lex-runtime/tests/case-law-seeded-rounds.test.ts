import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
vi.hoisted(() => {
  process.env.LEX_SYNC_RETRY_MS = "0";
});
import { CaseLawDatabase } from "../src/case-law-db.js";
import { rioAdapter, runAdapter, ureAdapter } from "../src/case-law-sync.js";

// RIO "part 1 of 11" for days (user 2026-12-24): every dropped connection sent the walk back to the
// first page, and only 20 pages of results were read (Bydgoszcz has 96).
const made: string[] = [];
let db: CaseLawDatabase;
beforeEach(() => {
  made.push(fs.mkdtempSync(path.join(os.tmpdir(), "lex-rounds-")));
  db = new CaseLawDatabase(made.at(-1)!);
});
afterAll(() => made.forEach((item) => fs.rmSync(item, { recursive: true, force: true })));
const now = () => new Date("2026-12-24T19:00:00Z");
const page = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });
const dropped = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
type State = { rounds: number; left: string[]; cursors: Record<string, { queue: string[]; seen: string[] }> };

/** The chambers' BIP: Warszawa's first phrase has 25 pages of 50 (48 of them no resolution, to keep the test short). */
function bip(options: { fail?: (url: string) => boolean } = {}) {
  const asked: string[] = [];
  const fetcher = (async (url: string) => {
    asked.push(url);
    if (options.fail?.(url)) throw dropped();
    const target = new URL(url);
    if (target.pathname.startsWith("/api/attachments/")) return page(`<main>${`Uchwała ${target.pathname} kolegium izby w sprawie budżetu gminy. `.repeat(3)}</main>`);
    if (target.pathname === "/wyszukiwanie") {
      const at = Number(target.searchParams.get("page"));
      const full = target.host === "bip.warszawa.rio.gov.pl" && target.searchParams.get("searchPhrase") === "uchwała kolegium" && at < 25;
      return page(full ? [`<a href="/kategorie/1-a/artykuly/${at + 1}-uchwala-nr-${at + 1}">Uchwała nr ${at + 1}/2026</a>`, ...Array.from({ length: 49 }, (_, i) => `<a href="/kategorie/2-b/artykuly/${at}${i}-ogloszenie">Ogłoszenie</a>`)].join("") : "<p>brak</p>");
    }
    if (/\/artykuly\//u.test(url)) return page(`<h1>Uchwała ${target.pathname}</h1><a href="https://bip-api.${target.host.split(".")[1]}.rio.gov.pl/api/attachments/${/artykuly\/(\d+)/u.exec(url)![1]}">plik</a>`);
    return page("<p>brak</p>");
  }) as never;
  return { asked, fetcher };
}

it("search results are read to the last page, not to the twentieth", async () => {
  const site = bip();
  const run = await runAdapter(rioAdapter, db, site.fetcher, 5_000, 0, now);
  expect(run.error).toBeUndefined();
  expect(db.count("RIO")).toBe(25);
  expect(db.state<State>("RIO")).toMatchObject({ rounds: 1 });
});

it("after a dropped connection the walk goes on from the page it was reading", async () => {
  let broken = true;
  // Every chamber is out, so that the run ends on the error.
  const site = bip({ fail: (url) => broken && (/[?&]page=7&/u.test(url) || !/warszawa/u.test(url)) });
  const run = await runAdapter(rioAdapter, db, site.fetcher, 5_000, 0, now);
  expect(run.error).toMatch(/fetch failed/u);
  expect(db.state<State>("RIO")!.cursors["rio-warszawa"]!.queue[0]).toMatch(/[?&]page=7&/u);
  expect(rioAdapter.progress(db)).toMatch(/do ponowienia: rio-warszawa/u);
  broken = false;
  site.asked.length = 0;
  await runAdapter(rioAdapter, db, site.fetcher, 5_000, 0, now);
  expect(site.asked.some((url) => /warszawa.*[?&]page=[0-6]&/u.test(url) && /kolegium/u.test(decodeURIComponent(url)))).toBe(false);
  expect(db.count("RIO")).toBe(25);
});

it("a chamber that does not answer does not hold the others; the round ends only once it is read", async () => {
  let broken = true;
  const site = bip({ fail: (url) => broken && /warszawa/u.test(url) });
  const run = await runAdapter(rioAdapter, db, site.fetcher, 5_000, 0, now);
  expect(run.error).toMatch(/fetch failed/u);
  expect(db.state<State>("RIO")).toMatchObject({ rounds: 0, left: ["rio-warszawa"] });
  broken = false;
  await runAdapter(rioAdapter, db, site.fetcher, 5_000, 0, now);
  expect(db.count("RIO")).toBe(25);
  expect(db.state<State>("RIO")).toMatchObject({ rounds: 1 });
  expect(rioAdapter.progress(db)).toMatch(/^pełny przegląd zakończony \d{4}-\d\d-\d\d; następny przegląd zacznie się od początku$/u);
});

it("a site that never answers is never taken as read, and the state of 0.2.117 is taken over", async () => {
  db.saveState("URE", { seed: 2, rounds: 1, lastRoundAt: "2026-12-20T00:00:00.000Z", cursor: { queue: ["https://bip.ure.gov.pl/x"], seen: ["https://bip.ure.gov.pl/y"] } });
  expect(ureAdapter.progress(db)).toBe("pełny przegląd zakończony 2026-12-20; ponowny przegląd: dział 3 z 6 (inne-decyzje-informacj)");
  for (let i = 0; i < 4; i += 1) expect((await runAdapter(ureAdapter, db, (async () => { throw dropped(); }) as never, 50, 0, now)).error).toMatch(/fetch failed/u);
  expect(db.state<State>("URE")).toMatchObject({ rounds: 1, left: ["ure-inne-decyzje-informacj", "ure-paliwa-ciekle", "ure-paliwa-gazowe", "ure-wodor"] });
});
