import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase, SECONDARY_ORIGIN, type CaseLawSource } from "./case-law-db.js";
import { gapState, gapsDue, gapsFailed, gapsPass, gapsProgress, splitWindow, yearWindows, type GapProbe } from "./case-law-gaps.js";
import { GAP_PROBES, SyncContext, dzuAdapter, kioDetails, reconcileSecondary, runAdapter, sejmAdapter, tkAdapter, type SyncFetch } from "./case-law-sync.js";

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

  it("dokument, którego raz nie udało się pobrać, wraca: rok wciąż różny jest po 28 dniach przeglądany ponownie", async () => {
    const db = database();
    const official = new Map([["x1", "2023-03-01"], ["x2", "2023-03-02"], ["x3", "2023-03-03"]]);
    const { asked, probe } = fakeSource(official);
    const failing = new Set(["x2"]);
    const later = (days: number) => new SyncContext(db, none, 1_000, 0, () => new Date(now().getTime() + days * 86_400_000));
    await gapsPass(later(0), probe(db, 5, failing));
    expect(db.count("SN")).toBe(2);
    failing.clear();
    asked.length = 0;
    await gapsPass(later(8), probe(db, 5, failing));
    await gapsPass(later(16), probe(db, 5, failing));
    expect(asked.filter((item) => item.startsWith("GET"))).toEqual([]);
    await gapsPass(later(30), probe(db, 5, failing));
    expect(asked.filter((item) => item.startsWith("GET"))).toEqual(["GET x2"]);
    expect(db.count("SN")).toBe(3);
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
  it("po trzech zerwaniach połączenia kontrola wraca po godzinie, po odmowie albo obrazku z kodem po dobie; postęp zeruje licznik", async () => {
    const hours = (db: CaseLawDatabase) => (Date.parse(gapState(db, "SN")!.retryAt!) - now().getTime()) / 3_600_000;
    for (const [message, broken, expected] of [["fetch failed (UND_ERR_SOCKET)", true, 1], ["SP_CAPTCHA: kod z obrazka", true, 24], ["EUREKA_COUNT_MISSING", false, 24]] as const) {
      const db = database();
      for (let run = 0; run < 3 && !gapsFailed(context(db), "SN", message, broken); run += 1);
      expect(hours(db)).toBe(expected);
    }
    // A pause of a day saved by an earlier version after a broken connection is not waited out (user 2026-12-29).
    for (const [error, due] of [["fetch failed (Response does not match the HTTP/1.1 protocol (Invalid header value char))", true], ["The operation was aborted due to timeout (TIMEOUT)", true], ["SP_CAPTCHA: kod z obrazka", false]] as const) {
      const db = database();
      gapsFailed(context(db), "SN", error, false);
      expect(hours(db)).toBe(24);
      expect(gapsDue(db, fakeSource(new Map()).probe(db), now())).toBe(due);
    }
    const db = database();
    const { probe } = fakeSource(new Map());
    gapsFailed(context(db), "SN", "fetch failed", true);
    db.saveState("SN:GAPS", { ...gapState(db, "SN")!, finishedAt: null, fails: 2, queue: yearWindows("2025-01-01", 2025, "2026-12-23") });
    await gapsPass(context(db), probe(db));
    expect(gapState(db, "SN")!.fails).toBe(0);
  });

  it("Sejm: plik ponad limit nie jest pobierany, a druk zostaje z pozostałymi plikami", async () => {
    const db = database();
    db.saveState("SEJM", { phase: "FULL", term: 6, kind: "prints", index: 0, since: null, current: 10 });
    let read = false;
    const fetcher: SyncFetch = async (url) => {
      if (/sejm\/term$/u.test(url)) return Response.json([{ num: 10, current: true }]);
      if (/term6\/prints$/u.test(url)) return Response.json([{ number: "527", title: "Rządowy projekt ustawy o zmianie ustawy o dokumentach paszportowych oraz ustawy o opłacie skarbowej.", attachments: ["527.pdf"] }]);
      if (url.endsWith("527.pdf")) return new Response(new ReadableStream({ pull(controller) { read = true; controller.error(new Error("aborted due to timeout")); } }, { highWaterMark: 0 }), { headers: { "content-length": "57549578" } });
      return Response.json([]);
    };
    await runAdapter(sejmAdapter, db, fetcher, 5, 0, now);
    expect(read).toBe(false);
    expect(db.has("SEJM", "druk:6/527")).toBe(true);
    expect(db.state("SEJM:SKIP")).toBeNull();
  });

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
  const words = (from: number, count: number) => Array.from({ length: count }, (_, i) => createHash("sha256").update(String(from + i)).digest("hex").slice(0, 14)).join(" ");
  it("inne orzeczenie o tej samej sygnaturze, dacie i formie nie jest kopią (IV KK 166/23: trzej skazani, trzy postanowienia)", async () => {
    const db = database();
    const official = words(0, 200);
    db.upsert(card("SN", "an", "2023-05-23", "IV KK 166/23"), official, []);
    // A short formula wholly contained in the long one, and a ruling with 60% in common.
    db.upsert(card("SN", "prawmi-zj", "2023-05-23", "IV KK 166/23", { origin: SECONDARY_ORIGIN }), words(0, 20), []);
    db.upsert(card("SN", "prawmi-ag", "2023-05-23", "IV KK 166/23", { origin: SECONDARY_ORIGIN }), `${words(0, 120)} ${words(700, 80)}`, []);
    await reconcileSecondary(context(db), "SN");
    expect(db.holds("SN", "prawmi-zj") && db.holds("SN", "prawmi-ag")).toBe(true);
  });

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

describe("dokumenty zapisane, zanim były kompletne", () => {
  const tkPage = (signature: string, ...titles: string[]) => `<form><div>Sygnatura ${signature}</div>${titles.map((title, i) => `<a href="#sprawaForm:tabView:dok_${i}">${title}</a>`).join("")}${titles.map((title, i) => `<div id="sprawaForm:tabView:dok_${i}">${title} ${"treść orzeczenia ".repeat(10)}</div>`).join("")}</form>`;

  it("TK: sprawa odczytana przed wyrokiem i sprawa pominięta są sprawdzane ponownie", async () => {
    const db = database();
    db.saveState("TK", { next: 4, max: 3, completedAt: "2026-12-01T00:00:00Z" });
    db.saveState("TK:SKIP", { count: 1, last: [1] });
    const asked: number[] = [];
    const fetcher: SyncFetch = async (url) => {
      if (url.includes("Szukaj")) return new Response("sprawa=3");
      const id = Number(/sprawa=(\d+)/u.exec(url)![1]);
      asked.push(id);
      return new Response(id === 2 ? tkPage("K 2/26") : tkPage(`K ${id}/26`, "Wyrok z dnia 22 września 2026"));
    };
    expect((await runAdapter(tkAdapter, db, fetcher, 50, 0, now)).error).toBeUndefined();
    expect(asked).toEqual([1, 1, 2, 3]);
    expect(["1-0", "2-0", "3-0"].map((id) => db.holds("TK", id))).toEqual([true, false, true]);
    asked.length = 0;
    await runAdapter(tkAdapter, db, fetcher, 50, 0, now);
    expect(asked).toEqual([]);
    await runAdapter(tkAdapter, db, fetcher, 50, 0, () => new Date("2027-01-10T00:00:00Z"));
    expect(asked).toEqual([1, 2, 3]);
  });

  it("TK: od najnowszych spraw, po kilka naraz; miejsce nie przechodzi za sprawę bez odpowiedzi", async () => {
    const db = database();
    db.saveState("TK", { next: 3, max: 20, completedAt: null });
    let running = 0, most = 0, broken = true;
    const asked: number[] = [];
    const fetcher: SyncFetch = async (url) => {
      if (url.includes("Szukaj")) return new Response("sprawa=20");
      const id = Number(/sprawa=(\d+)/u.exec(url)![1]);
      asked.push(id);
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      if (id === 12 && broken) throw new Error("SOURCE_BROKEN");
      return new Response(id % 5 ? "<html>brak sprawy</html>" : tkPage(`K ${id}/26`, "Wyrok z dnia 22 września 2026"));
    };
    expect((await runAdapter(tkAdapter, db, fetcher, 100, 0, now)).error).toContain("SOURCE_BROKEN");
    expect(asked.slice(0, 6).sort((a, b) => b - a)).toEqual([20, 19, 18, 17, 16, 15]);
    expect(most).toBe(6);
    expect(db.state("TK")).toMatchObject({ down: 12, completedAt: null });
    expect(tkAdapter.progress(db)).toContain("od najnowszych: nr 12");
    broken = false;
    asked.length = 0;
    expect((await runAdapter(tkAdapter, db, fetcher, 100, 0, now)).error).toBeUndefined();
    // Numbers 1 and 2 were read by the former walk from the oldest; the newest cases are then read again once.
    expect(Math.min(...asked.slice(0, 9))).toBe(3);
    expect(["5-0", "10-0", "15-0", "20-0"].every((id) => db.holds("TK", id))).toBe(true);
    expect(tkAdapter.progress(db)).toContain("pobrane w całości");
  });

  const journal = (text: () => Response): SyncFetch => async (url) => {
    if (url.endsWith("/text.pdf")) return text();
    const held = url.includes("POL_WOJ_ZP/2026");
    return Response.json({ items: held ? [{ pos: 7, title: "Rozstrzygnięcie nadzorcze nr 1", type: "Rozstrzygnięcie nadzorcze", promulgation: "2026-02-02" }] : [], totalCount: held ? 1 : 0 });
  };
  const start = { year: 2026, woj: 15, offset: 0, completedAt: "2026-12-01T00:00:00Z" };

  it("dzienniki: zerwane połączenie nie zapisuje samego tytułu; po trzeciej próbie akt zostaje z tytułem", async () => {
    const db = database();
    db.saveState("DZU", start);
    db.saveState("DZU:TEXTS", { after: "DZU:", finishedAt: "2026-12-01T00:00:00Z", checked: 0, filled: 0 });
    const broken = journal(() => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); });
    for (let run = 0; run < 2; run += 1) {
      expect((await runAdapter(dzuAdapter, db, broken, 50, 0, now)).error).toMatch(/ECONNRESET/u);
      expect(db.holds("DZU", "ZP/2026/7")).toBe(false);
    }
    await runAdapter(dzuAdapter, db, broken, 50, 0, now);
    expect(db.holds("DZU", "ZP/2026/7")).toBe(true);
  });

  it("dzienniki: akt zapisany samym tytułem dostaje treść, uchwała i akt z treścią zostają", async () => {
    const db = database();
    db.saveState("DZU", start);
    const act = (id: string, kind: string, title: string) => card("DZU", id, "2025-01-01", id, { kind, summary: title, court: "Dziennik", url: `https://dziennik.example/${id}/text.pdf` });
    const title = "Rozstrzygnięcie nadzorcze Wojewody w sprawie uchwały rady gminy";
    db.upsert(act("LB/2025/1", "rozstrzygnięcie nadzorcze", title), title, []);
    db.upsert(act("LB/2025/2", "uchwała", title), title, []);
    db.upsert(act("LB/2025/3", "rozstrzygnięcie nadzorcze", title), `${title} ${"pełna treść ".repeat(30)}`, []);
    const asked: string[] = [];
    const base = journal(() => new Response(`<p>${"stwierdza nieważność uchwały ".repeat(20)}</p>`, { headers: { "content-type": "text/html" } }));
    const run = await runAdapter(dzuAdapter, db, async (url, init) => { if (url.includes("example")) asked.push(url); return base(url, init); }, 80, 0, now);
    expect(run.error).toBeUndefined();
    expect(asked).toEqual(["https://dziennik.example/LB/2025/1/text.pdf"]);
    expect(db.state("DZU:TEXTS")).toMatchObject({ checked: 1, filled: 1 });
    expect(db.titleOnly("DZU", "DZU:", 100).cards.map((item) => item.sourceId)).toEqual(["LB/2025/2"]);
  });
});

describe("tempo zapytań", () => {
  it("SN: kolejne zapytania dzieli przerwa należna źródłu", async () => {
    const at: number[] = [];
    const fetcher: SyncFetch = async () => { at.push(Date.now()); return Response.json({ liczba_wynikow: 5, orzeczenia: [] }); };
    const ctx = new SyncContext(database(), fetcher, 100, 60, now);
    const [first, second] = yearWindows("2025-01-01", 2025, "2026-12-23");
    expect(await GAP_PROBES.SN!.count(ctx, first!)).toBe(5);
    await GAP_PROBES.SN!.count(ctx, second!);
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(55);
  });
});
