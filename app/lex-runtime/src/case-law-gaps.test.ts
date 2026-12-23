import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase, SECONDARY_ORIGIN, type CaseLawSource } from "./case-law-db.js";
import { gapState, gapsDue, gapsFailed, gapsPass, gapsProgress, splitWindow, yearWindows, type GapProbe } from "./case-law-gaps.js";
import { GAP_PROBES, SyncContext, dzuAdapter, kioDetails, reconcileSecondary, runAdapter, sejmAdapter, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-gaps-")));
const now = () => new Date("2026-12-23T12:00:00Z");
const none: SyncFetch = async (url) => { throw new Error(`unexpected ${url}`); };
const context = (db: CaseLawDatabase, fetcher: SyncFetch = none, budget = 1_000) => new SyncContext(db, fetcher, budget, 0, now);
const card = (source: CaseLawSource, sourceId: string, date: string, signature = sourceId, extra: object = {}) =>
  ({ source, sourceId, court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: [signature], date, kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://x", modified: null, ...extra });

/** A source of rulings by day; the requests made to it are counted. */
function fakeSource(official: Map<string, string>) {
  const asked: string[] = [];
  const within = (from: string, to: string) => [...official].filter(([, date]) => date >= from && date <= to);
  const probe = (db: CaseLawDatabase, listAt = 2, unavailable = new Set<string>()): GapProbe => ({
    source: "SN",
    ready: () => true,
    roots: async () => yearWindows("2010-01-01", 2020, "2026-12-23"),
    count: async (ctx, item) => { ctx.requests += 1; asked.push(`${item.level} ${item.from}`); return within(item.from, item.to).length; },
    held: (held, item) => held.countBetween("SN", item.from, item.to),
    split: (item, count) => (count <= listAt ? null : splitWindow(item)),
    list: async (_ctx, item) => within(item.from, item.to).map(([id, date]) => ({ id, fetch: async () => { asked.push(`GET ${id}`); if (!unavailable.has(id)) db.upsert(card("SN", id, date), null, []); return true; } }))
  });
  return { asked, probe };
}

describe("kontrola braków: rok, miesiąc, 7 dni, dzień, identyfikatory", () => {
  it("dzieli okresy bez luk i nakładania", () => {
    const covers = (parts: Array<{ from: string; to: string }>, from: string, to: string) => {
      const sorted = [...parts].sort((a, b) => a.from.localeCompare(b.from));
      expect(sorted[0]!.from).toBe(from);
      expect(sorted.at(-1)!.to).toBe(to);
      for (let i = 1; i < sorted.length; i += 1) expect(Date.parse(sorted[i]!.from) - Date.parse(sorted[i - 1]!.to)).toBe(86_400_000);
    };
    const years = yearWindows("1900-01-01", 1995, "2026-12-23");
    covers(years, "1900-01-01", "2026-12-23");
    const leap = years.find((item) => item.from === "2024-01-01")!;
    const months = splitWindow(leap)!;
    expect(months).toHaveLength(12);
    covers(months, "2024-01-01", "2024-12-31");
    const february = months.find((item) => item.from === "2024-02-01")!;
    const weeks = splitWindow(february)!;
    covers(weeks, "2024-02-01", "2024-02-29");
    covers(splitWindow(weeks.at(-1)!)!, "2024-02-01", "2024-02-07");
    covers(splitWindow(years.at(-1)!)!, "1900-01-01", "1994-12-31");
    expect(splitWindow(splitWindow(weeks.at(-1)!)![0]!)).toBeNull();
  });

  it("pobiera tylko brakujące, a zgodne lata kosztują jedno zapytanie", async () => {
    const db = database();
    const official = new Map<string, string>();
    for (let i = 0; i < 60; i += 1) official.set(`a${i}`, `2023-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, "0")}`);
    for (let i = 0; i < 10; i += 1) official.set(`b${i}`, `2021-05-${10 + i}`);
    official.set("stare", "2012-06-01");
    for (const [id, date] of official) if (!["a7", "a33", "stare"].includes(id)) db.upsert(card("SN", id, date), null, []);
    const { asked, probe } = fakeSource(official);
    const ctx = context(db);
    expect(await gapsPass(ctx, probe(db))).toBe(true);
    expect(asked.filter((item) => item.startsWith("GET")).sort()).toEqual(["GET a33", "GET a7", "GET stare"]);
    expect(asked.filter((item) => item.includes(" 2021"))).toEqual(["YEAR 2021-01-01"]);
    expect(db.count("SN")).toBe(official.size);
    expect(gapState(db, "SN")).toMatchObject({ filled: 3, unavailable: [] });
    expect(gapsProgress(db, "SN")).toMatch(/kontrola braków 2026-12-23: w źródle 71, uzupełniono 3/u);
  });

  it("po przerwaniu wraca w to samo miejsce i nie pobiera dwa razy", async () => {
    const db = database();
    const official = new Map(Array.from({ length: 40 }, (_, i) => [`d${i}`, `2022-0${1 + (i % 9)}-15`] as const));
    const { asked, probe } = fakeSource(official);
    let runs = 0;
    while (!(await gapsPass(context(db, none, 3), probe(db, 5))) && runs < 100) runs += 1;
    expect(runs).toBeGreaterThan(1);
    expect(db.count("SN")).toBe(40);
    const gets = asked.filter((item) => item.startsWith("GET"));
    expect(new Set(gets).size).toBe(gets.length);
    expect(Object.values(gapState(db, "SN")!.counts).reduce((a, b) => a + b, 0)).toBe(40);
  });

  it("dokument bez treści w źródle nie zatrzymuje kontroli i nie wymusza przeglądania roku co tydzień", async () => {
    const db = database();
    const { asked, probe } = fakeSource(new Map([["x1", "2024-03-01"], ["x2", "2024-03-02"], ["x3", "2024-09-02"]]));
    const checked = probe(db, 1, new Set(["x2"]));
    expect(await gapsPass(context(db), checked)).toBe(true);
    expect(gapState(db, "SN")!.unavailable).toEqual(["x2"]);
    expect(gapsDue(db, checked, now())).toBe(false);
    expect(gapsDue(db, checked, new Date("2026-12-31T12:00:00Z"))).toBe(true);
    asked.length = 0;
    expect(await gapsPass(context(db), checked)).toBe(true);
    expect(asked.filter((item) => item.includes("2024"))).toEqual(["YEAR 2024-01-01"]);
  });

  it("błąd kontroli nie blokuje pobierania: po trzech zerwaniach albo błędzie źródła czeka dobę", () => {
    const db = database();
    const { probe } = fakeSource(new Map());
    expect(gapsFailed(context(db), "SN", "fetch failed", true)).toBe(false);
    expect(gapsDue(db, probe(db), now())).toBe(true);
    expect(gapsFailed(context(db), "SN", "fetch failed", true)).toBe(false);
    expect(gapsFailed(context(db), "SN", "fetch failed", true)).toBe(true);
    expect(gapsDue(db, probe(db), now())).toBe(false);
    expect(gapsDue(db, probe(db), new Date("2026-12-24T13:00:00Z"))).toBe(true);
  });
});

describe("błędy, przez które powstawały braki", () => {
  it("Sejm: zerwana lista druków nie jest pustą listą (kadencja nie jest pomijana)", async () => {
    const db = database();
    const fetcher: SyncFetch = async (url) => {
      if (url.endsWith("/sejm/term")) return Response.json([{ num: 10, current: true }]);
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    };
    const run = await runAdapter(sejmAdapter, db, fetcher, 50, 0, now);
    expect(run.error).toMatch(/ECONNRESET/u);
    expect(db.state<{ term: number; kind: string }>("SEJM")?.kind ?? "prints").toBe("prints");
  });

  it("Sejm: listy pominięte wcześniej są uzupełniane, a bieżąca zostaje pełnemu pobieraniu", async () => {
    const db = database();
    db.saveState("SEJM", { phase: "FULL", term: 9, kind: "prints", index: 5, since: null, current: 10 });
    const asked: string[] = [];
    const fetcher: SyncFetch = async (url) => {
      asked.push(url);
      if (url.endsWith("/term10/prints")) return Response.json([{ number: "1", title: "Druk pierwszy", documentDate: "2024-01-02" }, { number: "2", title: "Druk drugi", documentDate: "2024-01-03" }]);
      if (url.includes("/term10/processes?")) return Response.json([]);
      throw new Error(`unexpected ${url}`);
    };
    db.upsert({ ...card("SEJM", "druk:10/1", "2024-01-02") }, "Druk pierwszy", []);
    expect(await gapsPass(context(db, fetcher), GAP_PROBES.SEJM!)).toBe(true);
    expect(db.holds("SEJM", "druk:10/2")).toBe(true);
    expect(asked.some((url) => url.includes("/term9/"))).toBe(false);
  });

  it("dzienniki: rok odrzucany przez dziennik (HTTP 400) nie przerywa pobierania pozostałych", async () => {
    const db = database();
    db.saveState("DZU", { year: 2009, woj: 15, offset: 0, completedAt: null, missed: ["2:2009"] });
    const fetcher: SyncFetch = async (url) => url.includes("lublin") && url.includes("/2009")
      ? new Response("bad", { status: 400 })
      : Response.json({ items: url.includes("POL_WOJ_ZP/2009") ? [{ pos: 7, title: "Uchwała", type: "Uchwała", promulgation: "2009-02-02" }] : [], totalCount: url.includes("POL_WOJ_ZP/2009") ? 1 : 0 });
    const run = await runAdapter(dzuAdapter, db, fetcher, 50, 0, now);
    expect(run.error).toBeUndefined();
    expect(db.holds("DZU", "ZP/2009/7")).toBe(true);
    expect(db.state<{ completedAt: string | null; missed: string[] }>("DZU")).toMatchObject({ missed: ["2:2009"] });
    expect(db.state<{ completedAt: string | null }>("DZU")!.completedAt).not.toBeNull();
  });

  it("KIO: wyroki sądów po skardze i sygnatury z ukośnikiem są rozpoznawane", () => {
    const page = (rest: string) => `<div>Organ wydający ${rest} Tryb postępowania</div>`;
    expect(kioDetails(page("Sąd Okręgowy Warszawa Rodzaj dokumentu postanowienie Data wydania rozstrzygnięcia 30-06-2011 Przewodniczący X Sygnatura akt / Sygnatura KIO / Sposób rozstrzygnięcia V Ca 1209/11 / KIO/KD 29/11 / odrzuca skargę")))
      .toEqual({ signature: "V Ca 1209/11", date: "2011-06-30", kind: "postanowienie", court: "Sąd Okręgowy Warszawa", reviewed: "KIO/KD 29/11" });
    expect(kioDetails(page("Sąd Okręgowy w Szczecinie Rodzaj dokumentu wyrok Sygnatura akt / Sygnatura KIO / Sposób rozstrzygnięcia II Ca 1211/09 / 1348/09 / oddala skargę"))).toMatchObject({ signature: "II Ca 1211/09", reviewed: "1348/09" });
    expect(kioDetails(page("Krajowa Izba Odwoławcza Rodzaj dokumentu postanowienie Sygnatura akt / Sposób rozstrzygnięcia KIO/W 1/23 / odmowa"))).toMatchObject({ signature: "KIO/W 1/23", court: null });
    expect(kioDetails(page("Krajowa Izba Odwoławcza Rodzaj dokumentu wyrok Sygnatura akt / Sposób rozstrzygnięcia KIO/UZP 12/08 / oddala"))).toMatchObject({ signature: "KIO/UZP 12/08", court: null });
    expect(kioDetails(page("Krajowa Izba Odwoławcza Rodzaj dokumentu wyrok Sygnatura akt / Sposób rozstrzygnięcia KIO 5177/26 / oddala"))).toMatchObject({ signature: "KIO 5177/26", court: null });
  });

  it("KIO: numer pusty w źródle jest zapamiętany, numer z błędem pobrania nie", async () => {
    const db = database();
    db.saveState("KIO", { next: 4, max: 3, completedAt: "2026-12-14T00:00:00Z" });
    db.upsert(card("KIO", "1", "2020-01-01"), null, []);
    const fetcher: SyncFetch = async (url) => (url.endsWith("/2") ? new Response("<div>brak</div>") : new Response("x", { status: 500 }));
    expect(await gapsPass(context(db, fetcher), GAP_PROBES.KIO!)).toBe(true);
    expect(db.state("KIO:EMPTY")).toEqual(["2"]);
    expect(gapState(db, "KIO")!.unavailable).toEqual(["2", "3"]);
  });
});

describe("duplikaty z PrawMi w bazie SN", () => {
  const words = (from: number, count: number) => Array.from({ length: count }, (_, i) => `słowo${from + i}rozstrzygnięcia`).join(" ");
  it("usuwa kopię, gdy w bazie jest orzeczenie urzędowe, także przy gorszym zapisie tekstu; oryginał i jedyne egzemplarze zostają", async () => {
    const db = database();
    const text = words(0, 200);
    const secondary = { origin: SECONDARY_ORIGIN };
    db.upsert(card("SN", "of1", "2020-01-01", "I CSK 1/20"), `${words(0, 160)} ${words(900, 40)}`, []);
    db.upsert(card("SN", "prawmi-1", "2020-01-01", "I CSK 1/20", secondary), text, []);
    db.upsert(card("SN", "prawmi-2", "2020-01-01", "I CSK 2/20", secondary), text, []);
    db.upsert(card("SN", "of3", "2020-01-01", "I CSK 3/20"), null, []);
    db.upsert(card("SN", "prawmi-3", "2020-01-01", "I CSK 3/20", secondary), text, []);
    db.upsert(card("SN", "of4", "2020-01-01", "I CSK 4/20"), words(5_000, 200), []);
    db.upsert(card("SN", "prawmi-4", "2020-01-01", "I CSK 4/20", secondary), text, []);
    db.upsert(card("SN", "of5", "2020-01-01", "I CSK 5/20"), text, []);
    db.upsert(card("SN", "prawmi-5", "2020-01-01", "I CSK 5/20", { ...secondary, kind: "postanowienie" }), text, []);
    expect(await reconcileSecondary(context(db), "SN")).toBe(true);
    expect(["of1", "of3", "of4", "of5"].every((id) => db.holds("SN", id))).toBe(true);
    expect(["prawmi-1", "prawmi-2", "prawmi-3", "prawmi-4", "prawmi-5"].filter((id) => db.holds("SN", id))).toEqual(["prawmi-2", "prawmi-3", "prawmi-4", "prawmi-5"]);
    expect(db.state("SN:RECONCILE")).toMatchObject({ checked: 5, removed: 1, noOfficial: 2, noText: 1, differs: 1 });
  });

  it("w bazie wielu sądów (SP) ta sama sygnatura nie wystarcza: próg tekstu zostaje wysoki", async () => {
    const db = database();
    db.upsert(card("SP", "of", "2020-01-01", "I ACa 1/20"), `${words(0, 160)} ${words(900, 40)}`, []);
    db.upsert(card("SP", "prawmi-x", "2020-01-01", "I ACa 1/20", { origin: SECONDARY_ORIGIN }), words(0, 200), []);
    await reconcileSecondary(context(db), "SP");
    expect(db.holds("SP", "prawmi-x")).toBe(true);
  });
});
