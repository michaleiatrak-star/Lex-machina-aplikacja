import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { setSnRepositoryRetryDelays } from "./case-law-verifier.js";
import { searchLocalDatabase } from "./case-law-search.js";
// The repository is asked again after a failure; no pause in tests.
setSnRepositoryRetryDelays([0, 0]);
import { DISCIPLINARY_NOT_PUBLISHED, DISCIPLINARY_SEEDS, SyncContext, disciplinarySeedAdapter, knfSearchUrl, runAdapter, snAdapter, sourceBodies, spPortalAdapter, spSearchUrl, wsdAdapter, type SyncFetch } from "./case-law-sync.js";

// No system browser in the tests.
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-sync-")));
const now = () => new Date("2026-01-03T12:00:00Z");

function spListing(day: string, ids: string[], total: number): string {
  return `<span class="big_number">${total}</span>` + ids.map((id) => `<div class="single_result"><div class="title"><h4><a href="/details/$N/${id}">I C ${id}/25</a></h4><p>wyrok</p><p>Sąd Rejonowy w Testowie</p><p>Data orzeczenia: ${day}</p><p>Data publikacji: ${day}</p></div></div>`).join("");
}

/** A Portal Orzeczeń stand-in: two rulings on 2026-01-02, none on other days, text pages per id. */
function spPortal(calls: string[]): SyncFetch {
  return async (url) => {
    calls.push(url);
    if (url.includes("/content/")) return new Response(`<div class="single_result">Treść orzeczenia ${url.split("/").pop()} ${"uzasadnienie ".repeat(10)}</div>Deklaracja dostępności`);
    if (url === spSearchUrl("2026-01-02", "2026-01-02", 1)) return new Response(spListing("2026-01-02", ["1", "2"], 2));
    if (url.includes("datapublikacji")) return new Response(spListing("2026-01-02", ["1"], 1));
    return new Response(url.includes("2026-01-01/2026-01-31") || url.includes("2026-01-01/2026-12-31") ? spListing("2026-01-02", ["1"], 2) : `<span class="big_number">0</span>`);
  };
}

describe("pobieranie całych baz: wznawianie i deduplikacja", () => {
  it("przerwany przebieg wznawia się od zapisanego miejsca, a po komplecie dociąga tylko nowe", async () => {
    const db = database();
    db.saveState("SP", { phase: "FULL", day: "2026-01-01", page: 1, since: null, v: 2 });
    const calls: string[] = [];
    // One more request than before: the year is probed first (an empty year costs one request).
    const first = await runAdapter(spPortalAdapter, db, spPortal(calls), 5, 0, now);
    expect(first.stored).toBe(1);
    const second = await runAdapter(spPortalAdapter, db, spPortal(calls), 20, 0, now);
    expect(second.stored).toBe(1);
    expect(db.count("SP")).toBe(2);
    expect(db.state<{ phase: string }>("SP")?.phase).toBe("INCREMENTAL");
    const third = await runAdapter(spPortalAdapter, db, spPortal(calls), 20, 0, now);
    expect(third.stored).toBe(0);
  });

  it("to samo orzeczenie z drugiej oficjalnej bazy nie jest zapisywane drugi raz", () => {
    const db = database();
    const ctx = new SyncContext(db, (async () => new Response("")) as SyncFetch, 10, 0, now);
    const card = { courtType: "ADMINISTRATIVE", division: null, signatures: ["II SA/Wa 1/25"], date: "2025-02-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, modified: null };
    expect(ctx.store({ ...card, source: "CBOSA", sourceId: "A", court: "WSA w Warszawie", url: "https://orzeczenia.nsa.gov.pl/doc/A" }, "treść ".repeat(20))).toBe(true);
    expect(ctx.store({ ...card, source: "SP", sourceId: "B", court: "WSA w Warszawie", url: "https://orzeczenia.ms.gov.pl/details/$N/B" }, "treść ".repeat(20))).toBe(false);
    expect(ctx.duplicates).toBe(1);
  });

  it("WSD: numery ponad pierwszą stroną rejestru (nowe orzeczenia WSD) są pobierane", async () => {
    const db = database();
    // The register's first page shows numbers 1..3 (old WKD); the numbers run on to 47 with a few gaps.
    const held = new Set(Array.from({ length: 47 }, (_, i) => i + 1).filter((n) => n !== 10 && n !== 31));
    const fetcher: SyncFetch = async (url) => {
      if (url.endsWith("/rejestry/showMain/orzecznictwo-19")) return new Response([1, 2, 3].map((n) => `<a href="https://wsd.adwokatura.pl/rejestry/show/orzeczenie-${n}">x</a>`).join(""));
      const n = Number(/\/rejestry\/show\/(\d+)$/u.exec(url)?.[1]);
      // An empty number is a page with the portal's menu ("Orzecznictwo") and no ruling.
      if (!held.has(n)) return new Response('<ol class="breadcrumb">Orzecznictwo</ol><h1></h1><article>Orzecznictwo</article>');
      return new Response(`<ol class="breadcrumb">Orzecznictwo</ol><h1>Orzeczenie WSD z dnia 12 lutego 2022 r.</h1><article>Orzecznictwo Sygnatura: WSD ${n}/21 Tagi treść ${"uzasadnienie ".repeat(20)}</article>`);
    };
    await runAdapter(wsdAdapter, db, fetcher, 500, 0, now);
    expect(db.count("WSD")).toBe(45);
  });

  it("WSD: pobieranie od najnowszych numerów; zakres nie rośnie bez nowych orzeczeń; stary stan rosnący przejęty", async () => {
    const held = new Set(Array.from({ length: 47 }, (_, i) => i + 1));
    const asked: number[] = [];
    const fetcher: SyncFetch = async (url) => {
      if (url.endsWith("/rejestry/showMain/orzecznictwo-19")) return new Response('<a href="https://wsd.adwokatura.pl/rejestry/show/orzeczenie-3">x</a>');
      const n = Number(/\/rejestry\/show\/(\d+)$/u.exec(url)?.[1]);
      asked.push(n);
      if (!held.has(n)) return new Response('<ol class="breadcrumb">Orzecznictwo</ol><h1></h1><article>Orzecznictwo</article>');
      return new Response(`<ol class="breadcrumb">Orzecznictwo</ol><h1>Orzeczenie WSD z dnia 12 lutego 2022 r.</h1><article>Orzecznictwo Sygnatura: WSD ${n}/21 Tagi treść ${"uzasadnienie ".repeat(20)}</article>`);
    };
    // A small budget: the probe and the newest numbers only.
    const db = database();
    await runAdapter(wsdAdapter, db, fetcher, 20, 0, now);
    const stored = db.count("WSD");
    expect(stored).toBeGreaterThan(0);
    for (const n of [43, 42, 41].slice(0, stored)) expect(db.has("WSD", String(n))).toBe(true);
    expect(db.has("WSD", "1")).toBe(false);
    expect(wsdAdapter.progress(db)).toMatch(/^pobieranie od najnowszych: nr \d+ \(zakres 1–63\)$/u);
    // Further runs finish the walk down; with no new rulings the range stays where it was.
    for (let run = 0; run < 6; run++) await runAdapter(wsdAdapter, db, fetcher, 40, 0, now);
    expect(db.count("WSD")).toBe(47);
    expect(db.state<{ max: number }>("WSD")?.max).toBe(67);
    expect(wsdAdapter.progress(db)).toMatch(/^pobrane w całości .*dociąganie nowych od nr 68$/u);
    // A state saved by the former ascending walk: numbers below its `next` are not asked again.
    const legacy = database();
    legacy.saveState("WSD", { next: 30, max: 47, completedAt: null });
    asked.length = 0;
    await runAdapter(wsdAdapter, legacy, fetcher, 500, 0, now);
    expect(asked.filter((n) => n < 30)).toEqual([]);
    expect(legacy.count("WSD")).toBe(18);
    // Eight runs and a few hundred database writes: 0.2 s here, 5.3 s on a loaded CI runner
    // (publish of 0.2.35, 2026-12-09), past the default 5 s.
  }, 30_000);

  it("izby: każda izba z liczbą orzeczeń, izby bez publikacji z powodem, strona orzeczeń jednej izby", () => {
    const db = database();
    const ctx = new SyncContext(db, (async () => new Response("")) as SyncFetch, 10, 0, now);
    const gdansk = DISCIPLINARY_SEEDS.find((seed) => seed.id === "oirp-gdansk")!;
    for (const n of [1, 2, 3]) {
      ctx.store({ source: "OSD", sourceId: `g${n}`, court: gdansk.body, courtType: "DISCIPLINARY", division: null, signatures: [`D ${n}/22`], date: `2022-0${n}-01`, kind: "orzeczenie", judges: [], keywords: [], legalBases: [], summary: null, url: `https://oirp.gda.pl/${n}.pdf`, modified: null }, "treść ".repeat(30));
    }
    const bodies = sourceBodies(db, "OSD");
    expect(bodies.find((item) => item.body === gdansk.body)).toMatchObject({ documents: 3, run: "OSD:oirp-gdansk" });
    expect(bodies.filter((item) => item.notPublished)).toHaveLength(DISCIPLINARY_NOT_PUBLISHED.length);
    expect(bodies.some((item) => /Izby Adwokackiej w Krakowie/u.test(item.body) && item.notPublished)).toBe(true);
    // Two separate self-governments: 24 bar chambers, 19 chambers of legal advisers and their higher court.
    expect(bodies.filter((item) => item.group === "ADWOKACI")).toHaveLength(24);
    expect(bodies.filter((item) => item.group === "RADCOWIE")).toHaveLength(20);
    const page = db.list("OSD", gdansk.body, 0, 2);
    expect(page.total).toBe(3);
    expect(page.cards.map((card) => card.signatures[0])).toEqual(["D 3/22", "D 2/22"]);
    expect(disciplinarySeedAdapter("oirp-gdansk")?.source).toBe("OSD:oirp-gdansk");
    expect(disciplinarySeedAdapter("nie-ma")).toBeNull();
  });

  it("SN bez sesji z okna sn.pl czeka na potwierdzenie i niczego nie gubi", async () => {
    const db = database();
    const blocked: SyncFetch = async () => new Response("<html>captcha</html>", { status: 403 });
    const run = await runAdapter(snAdapter, db, blocked, 10, 0, now);
    expect(run.waiting).toMatch(/oknie sn\.pl/u);
    expect(run.error).toBeUndefined();
    expect(snAdapter.progress(db)).toMatch(/czeka na potwierdzenie/u);
  });

  it("SN: orzeczenie, którego treść raz po raz nie przychodzi, nie trzyma budowy; stary komunikat o potwierdzeniu znika (user 2026-12-04)", async () => {
    const db = database();
    db.saveState("SN", { phase: "FULL", day: "2016-03-01", page: 28, since: null });
    db.saveState("SN:waiting", { at: "2026-12-04T10:00:00Z" });
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    const fetcher: SyncFetch = async (url) => {
      const target = decodeURIComponent(String(url));
      if (/OrzeczeniePlikHtml/u.test(target)) {
        if (target.includes("BAD")) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
        return json({ data: [{ success: true, data: { raw: Buffer.from("<html>Treść orzeczenia SN ".repeat(5) + "</html>", "utf8").toString("base64") } }] });
      }
      if (target.includes("2016-03-01") && /strona"?[=:]"?28/u.test(target)) {
        return json({ data: [{ data: [{ id: "BAD", sygnatura_sprawy: "I CSK 1/16", data_wydania: "2016-03-10" }, { id: "GOOD", sygnatura_sprawy: "I CSK 2/16", data_wydania: "2016-03-11" }] }] });
      }
      return json({ data: [{ data: [] }] });
    };
    const day = () => new Date("2016-04-15T12:00:00Z");
    for (let run = 0; run < 3; run += 1) await runAdapter(snAdapter, db, fetcher, 20, 0, day);
    expect(db.has("SN", "GOOD")).toBe(true);
    // Past March 2016 (to the end of the search here, then to new rulings).
    expect(db.state<{ phase: string; day: string; page: number }>("SN")).not.toMatchObject({ day: "2016-03-01", page: 28 });
    expect(db.state("SN:waiting")).toBeNull();
    expect(snAdapter.progress(db)).toMatch(/pominięto 1/u);
    expect(snAdapter.progress(db)).not.toMatch(/czeka na potwierdzenie/u);
  });

  it("SN: strona wyszukiwania z błędem sn.pl (5xx, 429, zerwane połączenie) nie jest pomijana; następny przebieg pyta o tę samą (user 2026-12-08)", async () => {
    for (const failure of [() => new Response("busy", { status: 502 }), () => new Response("slow down", { status: 429 }), () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); }]) {
      const db = database();
      db.saveState("SN:REWALK1", { at: "x" });
      db.saveState("SN", { phase: "FULL", day: "2010-05-01", page: 3, since: null });
      process.env.LEX_SYNC_RETRY_MS = "0";
      for (let run = 0; run < 4; run += 1) await runAdapter(snAdapter, db, async () => failure(), 5, 0, now);
      delete process.env.LEX_SYNC_RETRY_MS;
      expect(db.state("SN")).toMatchObject({ phase: "FULL", day: "2010-05-01", page: 3 });
      expect(snAdapter.progress(db)).not.toMatch(/pominięto/u);
    }
  });

  it("SN: treść orzeczenia z 429/5xx kończy przebieg zamiast pomijać orzeczenie", async () => {
    const db = database();
    db.saveState("SN:REWALK1", { at: "x" });
    db.saveState("SN", { phase: "FULL", day: "2016-03-01", page: 1, since: null });
    const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
    const fetcher: SyncFetch = async (url) => {
      const target = decodeURIComponent(String(url));
      if (/OrzeczeniePlikHtml/u.test(target)) return new Response("", { status: 429 });
      return json({ data: [{ data: [{ id: "A", sygnatura_sprawy: "I CSK 1/16", data_wydania: "2016-03-10" }] }] });
    };
    for (let run = 0; run < 4; run += 1) await runAdapter(snAdapter, db, fetcher, 5, 0, () => new Date("2016-04-15T12:00:00Z"));
    expect(db.has("SN", "A")).toBe(false);
    expect(db.state("SN")).toMatchObject({ day: "2016-03-01", page: 1 });
    expect(snAdapter.progress(db)).not.toMatch(/pominięto/u);
  });

  it("SN: po wersji, która pomijała strony, wyszukiwanie przechodzi raz od początku bez ponownego pobierania", async () => {
    const db = database();
    db.saveState("SN", { phase: "INCREMENTAL", day: "2026-10-01", page: 1, since: "2026-12-07T00:00:00Z" });
    db.saveState("SN:SKIP", { count: 40, last: ["2016-03-01 s. 2"] });
    let calls = 0;
    await runAdapter(snAdapter, db, async () => { calls += 1; throw new Error("SN_SEARCH_HTTP_502"); }, 5, 0, now);
    expect(calls).toBeGreaterThan(0);
    expect(db.state("SN")).toMatchObject({ phase: "FULL", day: "1995-01-01", page: 1 });
    expect(db.state("SN:SKIP")).toBeNull();
    // Once only.
    db.saveState("SN", { phase: "INCREMENTAL", day: "2026-10-01", page: 1, since: "2026-12-08T00:00:00Z" });
    db.saveState("SN:SKIP", { count: 1, last: ["x"] });
    await runAdapter(snAdapter, db, async () => new Response("x", { status: 502 }), 5, 0, now);
    expect(db.state("SN")).toMatchObject({ phase: "INCREMENTAL" });
  });

  it("wyszukiwanie orzeczeń czyta najpierw bazę serwera", () => {
    const db = database();
    db.upsert({ source: "SP", sourceId: "X", court: "Sąd Okręgowy w Testowie", courtType: "COMMON", division: null, signatures: ["I C 5/25"], date: "2025-03-01", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: "https://orzeczenia.ms.gov.pl/details/$N/X", modified: null }, "zachowek darowizna doliczenie ".repeat(5), []);
    const result = searchLocalDatabase({ source: "SAOS", query: "zachowek darowizna" }, "zachowek darowizna", 5, db);
    expect(result?.candidates[0]?.sourceUrl).toBe("https://orzeczenia.ms.gov.pl/details/$N/X");
    expect(searchLocalDatabase({ source: "CBOSA", query: "zachowek" }, "zachowek", 5, db)).toBeNull();
  });
});

describe("sądy dyscyplinarne izb: sygnatura i data z treści", () => {
  it("sygnatura z treści, z etykiety albo z nazwy pliku; data tylko z nagłówka orzeczenia", async () => {
    const { disciplinarySignature, rulingDate } = await import("./case-law-sync.js");
    expect(disciplinarySignature("Pobierz PDF", "Sygn. akt OS 1/26 POSTANOWIENIE")).toBe("OS 1/26");
    expect(disciplinarySignature("OSD 32 25")).toBe("OSD 32/25");
    expect(disciplinarySignature("Pobierz PDF", "", "OS-1_26-an.pdf")).toBe("OS 1/26");
    expect(rulingDate("POSTANOWIENIE z dnia (…) r. w składzie: … ustawy z dnia 6 lipca 1982 r.")).toBeNull();
    expect(rulingDate("ORZECZENIE z dnia 14 maja 2024 r. w składzie")).toBe("2024-05-14");
  });
});

describe("sądy dyscyplinarne izb: PDF wysłany jako application/octet-stream", () => {
  it("plik rozpoznany po pierwszych bajtach trafia do odczytu PDF (OCR dla skanu)", async () => {
    const { SyncContext, disciplinaryAdapter, DISCIPLINARY_SEEDS } = await import("./case-law-sync.js");
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { CaseLawDatabase } = await import("./case-law-db.js");
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-osd-")));
    const index = DISCIPLINARY_SEEDS.findIndex((seed) => seed.id === "oirp-rzeszow");
    db.saveState("OSD", { seed: index, rounds: 0, lastRoundAt: null });
    const pdf = new TextEncoder().encode("%PDF-1.4 skan");
    const seen: number[][] = [];
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { seen.push(pages); return pages.map((page) => ({ page, text: "ORZECZENIE Sygn. akt OSD 39/21 z dnia 12 maja 2021 r. w składzie" })); } };
    const fetcher = (async (url: string) => {
      if (url.includes("item.php")) return new Response(pdf, { headers: { "content-type": "application/octet-stream" } });
      return new Response('<a href="/item.php?id=1240">OSD 39 21</a>', { headers: { "content-type": "text/html" } });
    }) as never;
    const extractor = await import("./pdf-text-extractor.js");
    const original = extractor.LocalPdfTextExtractor.prototype.extract;
    extractor.LocalPdfTextExtractor.prototype.extract = async () => ({ text: "", pages: 1, bytes: pdf.length, pageTexts: [""] });
    try {
      const ctx = new SyncContext(db, fetcher, 2, 0, () => new Date("2026-11-14T00:00:00Z"), ocr as never);
      await disciplinaryAdapter.run(ctx);
    } finally {
      extractor.LocalPdfTextExtractor.prototype.extract = original;
    }
    expect(seen).toEqual([[1]]);
    expect(db.count("OSD")).toBe(1);
  });
});

describe("izba adwokacka na WordPressie: wpisy i sama biblioteka plików", () => {
  it("orzeczenie bez wpisu (tylko plik SD 30/21) trafia do bazy obok orzeczenia z wpisu, inne pliki nie", async () => {
    const { SyncContext, disciplinaryAdapter, DISCIPLINARY_SEEDS } = await import("./case-law-sync.js");
    const db = database();
    db.saveState("OSD", { seed: DISCIPLINARY_SEEDS.findIndex((seed) => seed.id === "ora-poznan"), rounds: 0, lastRoundAt: null });
    const files = "https://ora.poznan.pl/wp-content/uploads";
    const fetcher = (async (url: string) => {
      if (url.includes("/wp/v2/posts")) return Response.json([{ link: "https://ora.poznan.pl/2024/11/07/orzeczenie-sd-18-24/", title: { rendered: "Orzeczenie Sądu Dyscyplinarnego Izby Adwokackiej w Poznaniu o sygn. akt: SD 18/24 z dnia 14.05.2024 r." }, content: { rendered: `<p>${"treść orzeczenia ".repeat(40)}</p>` } }]);
      if (url.includes("/wp/v2/media")) return Response.json([
        { source_url: `${files}/2024/05/orzeczenie-SD-30-21.pdf`, title: { rendered: "orzeczenie SD 30 21" } },
        { source_url: `${files}/2021/02/Sedziowie-Sadu-Dyscyplinarnego.pdf`, title: { rendered: "Sędziowie Sądu Dyscyplinarnego" } },
        { source_url: `${files}/2020/01/orzeczenie-lekarskie.pdf`, title: { rendered: "orzeczenie lekarskie wzór" } }
      ]);
      if (url.endsWith("skan0118.pdf")) return new Response("", { status: 404 });
      return new Response("SD 30/21 Orzeczenie Dnia 18 stycznia 2022 r. Sąd Dyscyplinarny Izby Adwokackiej w Poznaniu", { headers: { "content-type": "text/plain" } });
    }) as never;
    await disciplinaryAdapter.run(new SyncContext(db, fetcher, 5, 0, now));
    const held = db.list("OSD", "Sąd Dyscyplinarny Izby Adwokackiej w Poznaniu", 0, 10).cards;
    expect(held.map((card) => [card.signatures[0], card.date]).sort()).toEqual([["SD 18/24", "2024-05-14"], ["SD 30/21", "2022-01-18"]]);
  });
});

describe("sądy dyscyplinarne: pliki bez wpisu, archiwum zamkniętego portalu, skany", () => {
  const seedAt = (id: string) => ({ seed: DISCIPLINARY_SEEDS.findIndex((seed) => seed.id === id), rounds: 0, lastRoundAt: null });
  const scanPdf = "%PDF-1.4";

  it("WSD KIRP: orzeczenia z kopii Internet Archive, bez plików, które orzeczeniami nie są; drugi przebieg bez pobierania", async () => {
    const db = database();
    const asked: string[] = [];
    const file = "https://wsd.kirp.pl/wp-content/uploads";
    const fetcher = (async (url: string) => {
      asked.push(url);
      if (url.includes("/cdx/")) return Response.json([["original", "timestamp"], [`${file}/2024/07/wo-104.23.pdf`, "20240801101010"], [`${file}/2024/07/regulamin.pdf`, "20240801101011"]]);
      if (url.endsWith("wo-104.23.pdf")) return new Response(`TEZA: teza orzeczenia. Sygn. akt WO-104/23 ORZECZENIE Dnia 12 kwietnia 2024 r. Wyższy Sąd Dyscyplinarny Krajowej Izby Radców Prawnych ${"treść ".repeat(20)}`, { headers: { "content-type": "text/plain" } });
      return new Response("Regulamin szkoleń zawodowych dla radców prawnych, tekst jednolity z załącznikami", { headers: { "content-type": "text/plain" } });
    }) as never;
    const adapter = disciplinarySeedAdapter("wsd-kirp")!;
    expect((await runAdapter(adapter, db, fetcher, 10, 0, now)).error).toBeUndefined();
    const { cards } = db.list("OSD", "Wyższy Sąd Dyscyplinarny Krajowej Izby Radców Prawnych", 0, 10);
    expect(cards.map((card) => [card.signatures[0], card.date, card.origin, card.url])).toEqual([["WO-104/23", "2024-04-12", "internet-archive", `https://web.archive.org/web/20240801101010id_/${file}/2024/07/wo-104.23.pdf`]]);
    expect(db.bySignature("WO 104/23")[0]?.text).toContain("teza orzeczenia");
    const before = asked.length;
    await runAdapter(adapter, db, fetcher, 10, 0, now);
    expect(asked.length).toBe(before);
  });

  it("budżet kończy się w środku archiwum: następny przebieg idzie dalej od miejsca przerwania", async () => {
    const db = database();
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      if (url.includes("/cdx/")) return Response.json([["original", "timestamp"], ...[1, 2, 3].map((n) => [`https://wsd.kirp.pl/wp-content/uploads/wo-${n}-23.pdf`, "20240801101010"])]);
      const n = /wo-(\d)/u.exec(url)![1];
      return new Response(`Sygn. akt WO-${n}/23 Dnia ${n} kwietnia 2024 r. Wyższy Sąd Dyscyplinarny ${"treść ".repeat(20)}`, { headers: { "content-type": "text/plain" } });
    }) as never;
    const adapter = disciplinarySeedAdapter("wsd-kirp")!;
    await runAdapter(adapter, db, fetcher, 2, 0, now);
    expect(db.count("OSD")).toBe(1);
    await runAdapter(adapter, db, fetcher, 10, 0, now);
    expect(db.count("OSD")).toBe(3);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("skan trzymany bez treści dostaje ją, gdy OCR jest już zainstalowany; nieudany odczyt nie jest ponawiany przy każdym przebiegu", async () => {
    const db = database();
    const scan = "https://ora.poznan.pl/wp-content/uploads/2022/10/skan0118.pdf";
    let asked = 0;
    const answers = { text: "" };
    const fetcher = (async (url: string) => {
      if (url !== scan) return Response.json([]);
      asked += 1;
      return new Response(answers.text || scanPdf, { headers: { "content-type": answers.text ? "text/plain" : "application/pdf" } });
    }) as never;
    const run = async (ocr: unknown, at = now) => {
      db.saveState("OSD", seedAt("ora-poznan"));
      const { SyncContext, disciplinaryAdapter } = await import("./case-law-sync.js");
      await disciplinaryAdapter.run(new SyncContext(db, fetcher, 3, 0, at, ocr as never));
    };
    await run(null);
    expect(db.bySignature("SD 20/22")[0]).toMatchObject({ card: { date: "2022-06-07" }, text: null });
    await run(null);
    expect(asked).toBe(1);
    const ocr = { recognizePages: async () => [] };
    await run(ocr);
    await run(ocr);
    expect(asked).toBe(2);
    answers.text = `SD 20/22 Orzeczenie Dnia 7 czerwca 2022 r. Sąd Dyscyplinarny Izby Adwokackiej w Poznaniu ${"treść ".repeat(20)}`;
    await run(ocr, () => new Date(now().getTime() + 8 * 86_400_000));
    expect(db.bySignature("SD 20/22")[0]?.text).toContain("Izby Adwokackiej");
    expect(db.count("OSD")).toBe(1);
  });
});

describe("NIL na sesji użytkownika i tekst DOCX", () => {
  it("DOCX: tekst z word/document.xml; NIL bez sesji z okna czeka, nie pobiera", async () => {
    const { docxText, nilAdapter, runAdapter } = await import("./case-law-sync.js");
    const docx = Buffer.from("UEsDBBQAAAAIACx0bl3HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgALHRuXVBLvCF2AAAAsAAAABEAAAB3b3JkL2RvY3VtZW50LnhtbLMpt0rJTy7NTc0rsbMpt0rKT6kE0QUgoghElNj5B0W5Oke5+nm6KgRXpufpKSRmlyj4BfsoBKUW6CkY6xuZ2OiD1IHIIjBZgG5ElUJKXmaigrlCbmJRcqKCkYGRiUKRnkK5QnH20abElKrMVCxG6MOco4/kRgBQSwECFAMUAAAACAAsdG5dxxwXPAoAAAAIAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIACx0bl1QS7whdgAAALAAAAARAAAAAAAAAAAAAACAATsAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAgACAIAAAADgAAAAAAA=", "base64");
    expect(docxText(new Uint8Array(docx))).toContain("NSL Rep. 3/24");
    // The share link answers 403: no guest session, the run waits for the user's window.
    const refused = (async () => new Response("", { status: 403 })) as never;
    const run = await runAdapter(nilAdapter, database(), refused, 10, 0, now);
    expect(run.waiting).toMatch(/folderu NIL/u);
    expect(run.requests).toBe(1);
  });

  it("NIL bez okna: sesja gościa z linku udostępniającego, potem foldery i pliki", async () => {
    const { nilAdapter, runAdapter } = await import("./case-law-sync.js");
    const db = database();
    const seen: string[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).cookie ?? "-"}`);
      if (url.includes("/:f:/s/POS/")) return new Response("", { status: 302, headers: { location: "https://naczelnaizbalekarska.sharepoint.com/sites/POS/x", "set-cookie": "FedAuth=gosc; path=/" } });
      if (url.endsWith("/sites/POS/x")) return new Response("<html></html>");
      if (url.includes("/Folders?")) return Response.json({ value: [] });
      if (url.includes("/Files?") && url.includes("NSL")) return Response.json({ value: [{ Name: "NSL Rep. 3-24.docx", ServerRelativeUrl: "/sites/POS/Shared Documents/PRAWOMOCNE ORZECZENIA/NSL/NSL Rep. 3-24.docx" }] });
      if (url.includes("/Files?")) return Response.json({ value: [] });
      return new Response(new Uint8Array([1, 2, 3]));
    }) as never;
    const run = await runAdapter(nilAdapter, db, fetcher, 50, 0, now);
    expect(run.waiting).toBeUndefined();
    expect(run.error).toBeUndefined();
    expect(db.count("NIL")).toBe(1);
    expect(seen.filter((line) => line.includes("/_api/")).every((line) => line.endsWith("FedAuth=gosc"))).toBe(true);
  });
});

describe("NIL: folder tylko do podglądu", () => {
  it("pobranie pliku 403: wpis z nazwą i odnośnikiem bez treści, bez czekania na okno", async () => {
    const { nilAdapter, runAdapter } = await import("./case-law-sync.js");
    const db = database();
    const fetcher = (async (url: string) => {
      if (url.includes("/:f:/s/POS/")) return new Response("", { status: 302, headers: { location: "https://naczelnaizbalekarska.sharepoint.com/sites/POS/x", "set-cookie": "FedAuth=gosc; path=/" } });
      if (url.endsWith("/sites/POS/x")) return new Response("<html></html>");
      if (url.includes("/Folders?")) return Response.json({ value: [] });
      if (url.includes("/Files?") && url.includes("OSL")) return Response.json({ value: [{ Name: "OSL - 0025-25.pdf", ServerRelativeUrl: "/sites/POS/Shared Documents/PRAWOMOCNE ORZECZENIA/OSL/OSL - 0025-25.pdf" }] });
      if (url.includes("/Files?")) return Response.json({ value: [] });
      return new Response("<m:error>Access is denied.</m:error>", { status: 403 });
    }) as never;
    const run = await runAdapter(nilAdapter, db, fetcher, 50, 0, now);
    expect(run.waiting).toBeUndefined();
    expect(run.error).toBeUndefined();
    expect(db.count("NIL")).toBe(1);
    expect(nilAdapter.progress(db)).toMatch(/tylko do podglądu/u);
  });
});

describe("NIL: PDF z podglądu przez OCR", () => {
  it("bez okna PDF czeka; z oknem strony podglądu idą do OCR, a wpis dostaje treść", async () => {
    const { nilAdapter, runAdapter, setCaseLawImageOcr } = await import("./case-law-sync.js");
    const pages = await import("./eli/law-source-window-pages.js");
    const db = database();
    const fetcher = (async (url: string) => {
      if (url.includes("/:f:/s/POS/")) return new Response("", { status: 302, headers: { location: "https://naczelnaizbalekarska.sharepoint.com/sites/POS/x", "set-cookie": "FedAuth=gosc; path=/" } });
      if (url.endsWith("/sites/POS/x")) return new Response("<html></html>");
      if (url.includes("/Folders?")) return Response.json({ value: [] });
      if (url.includes("/Files?") && url.includes("NSL")) return Response.json({ value: [{ Name: "NSL - 0069-25.pdf", ServerRelativeUrl: "/sites/POS/Shared Documents/PRAWOMOCNE ORZECZENIA/NSL/NSL - 0069-25.pdf", UniqueId: "da88" }] });
      if (url.includes("/Files?")) return Response.json({ value: [] });
      return new Response("denied", { status: 403 });
    }) as never;
    const seen: number[] = [];
    setCaseLawImageOcr({ recognizeImage: async (data: Uint8Array) => ({ page: 1, text: `strona ${data[0]} orzeczenie Naczelnego Sądu Lekarskiego w sprawie przewinienia zawodowego` }) });
    try {
      const first = await runAdapter(nilAdapter, db, fetcher, 50, 0, now);
      expect(first.waiting).toBeUndefined();
      expect(nilAdapter.progress(db)).toMatch(/wykaz pobrany .*w kolejce do odczytu 1/u);
      // The desktop window serves the viewer's pages: two pages, then the document ends.
      const nil = "naczelnaizbalekarska.sharepoint.com";
      pages.windowPageRequests(nil);
      const serving = setInterval(() => {
        for (const request of pages.windowPageRequests(nil)) {
          expect(request.url).toContain("embed.aspx?UniqueId=da88");
          seen.push(request.capture ?? 0);
          pages.resolveWindowPage(request.id, { status: 200, contentType: "image/png; pages=2; page=" + request.capture, body: new Uint8Array([request.capture ?? 0]) });
        }
      }, 5);
      const second = await runAdapter(nilAdapter, db, fetcher, 50, 0, now);
      clearInterval(serving);
      expect(second.stored).toBe(1);
      expect(seen).toEqual([1, 2]);
      expect(nilAdapter.progress(db)).toMatch(/pobrane w całości .*przez OCR 1 z 1/u);
      expect(nilAdapter.progress(db)).not.toMatch(/w kolejce/u);
    } finally {
      setCaseLawImageOcr(null);
    }
  });
});

describe("RPO na sesji użytkownika i sygnatury urzędów", () => {
  it("RPO za kontrolą Imperva czeka na weryfikację; sygnatury URE i RPO rozpoznawane", async () => {
    const { rpoAdapter, runAdapter, authoritySignature } = await import("./case-law-sync.js");
    const check = '<html><body><iframe src="/_Incapsula_Resource?SWUDNSAI=31">Request unsuccessful. Incapsula incident ID: 1</iframe></body></html>';
    const run = await runAdapter(rpoAdapter, database(), (async () => new Response(check, { status: 200, headers: { "content-type": "text/html" } })) as never, 10, 0, now);
    expect(run.waiting).toMatch(/BIP RPO/u);
    expect(authoritySignature("(629 KB) Ciepło 289/2026 1 października 2026")).toBe("Ciepło 289/2026");
    expect(authoritySignature("EE 282/2025 23 grudnia 2025")).toBe("EE 282/2025");
    expect(authoritySignature("Minister Zdrowia VII.501.12.2025 2025-03-01")).toBe("VII.501.12.2025");
  });

  it("skrypt Imperva wstrzyknięty w prawdziwą stronę to nie strona kontroli: lista RPO z okna trafia do bazy (user 2026-12-05)", async () => {
    const { rpoAdapter, isImpervaPage, RPO_HOST } = await import("./case-law-sync.js");
    const { windowPageRequests } = await import("./eli/law-source-window-pages.js");
    const injected = '<script type="text/javascript" src="/_Incapsula_Resource?SWJIYLWA=719d34d31c8e3a6e6fffd425f7e032f3"></script>';
    const check = `<html><head>${injected}</head><body><iframe id="main-iframe" src="/_Incapsula_Resource?SWUDNSAI=31&xinfo=1">Request unsuccessful. Incapsula incident ID: 1</iframe></body></html>`;
    expect(isImpervaPage(check)).toBe(true);
    expect(isImpervaPage(`<html><head>${injected}</head><body></body></html>`)).toBe(true);
    const list = `<html><head>${injected}</head><body><table><tr><th>Adresat</th></tr><tr><td><a href="/sprawy-generalne/index.php?id=1">Minister Zdrowia VII.501.12.2025 2025-03-01</a></td></tr></table></body></html>`;
    expect(isImpervaPage(list)).toBe(false);
    const item = `<html><head>${injected}</head><body><nav><a href="/">BIP</a></nav><article>Wystąpienie do Ministra Zdrowia w sprawie dostępu do leczenia.</article></body></html>`;
    windowPageRequests(RPO_HOST);
    const db = database();
    const fetcher: SyncFetch = async (url) => new Response(/p_rodzaj=8779/u.test(url) ? list : item, { status: 200, headers: { "content-type": "text/html" } });
    const ctx = new SyncContext(db, fetcher, 10, 0, now, null);
    await rpoAdapter.run(ctx);
    expect(ctx.waiting).toBeNull();
    expect(db.count("RPO")).toBe(1);
    expect(rpoAdapter.progress(db)).toMatch(/^pobrane w całości/u);
  });

  it("lista BIP RPO w blokach div.wynik: każda sprawa z sygnaturą i datą (2026-12-08: 4 z 5084)", async () => {
    const { rpoListRows, rpoField } = await import("./case-law-sync.js");
    const block = (n: number, sig: string, date: string) => `<div class="row mb-4 wynik" style="x">
      <div class="col-md-2 mb-1">Adresat:</div><div class="col-md-10 mb-1"><b>Minister Zdrowia</b></div>
      <div class="col-md-2 mb-1">Sygnatura:</div><div class="col-md-10 mb-1"><b>${sig}</b></div>
      <div class="col-md-2 mb-1">Data sprawy:</div><div class="col-md-10 mb-1"><b>${date}</b></div>
      <div class="col-md-2 mb-1">Opis sprawy:</div><div class="col-md-10 mb-1"><b>Wystąpienie w sprawie dostępu do leczenia.</b></div>
      <div class="col-md-10 mb-1"><a href="index.php?sprawa=${n}">Zobacz całą sprawę</a></div></div>`;
    const rows = rpoListRows(`<h3>Ilość odnalezionych wyników: 3</h3>${block(1, "V.7013.58.2014", "2014-10-02")}${block(2, "KMP.570.12.2020", "2026-11-26")}${block(3, "VII.501.1.2025", "2025-01-03")}`);
    expect(rows).toHaveLength(3);
    expect(rpoField(rows[1]!, "Sygnatura")).toBe("KMP.570.12.2020");
    expect(rpoField(rows[1]!, "Data sprawy")).toBe("2026-11-26");
    expect(rows[2]).toMatch(/sprawa=3/u);
  });

  it("RPO bez żadnego dokumentu nie jest „pobrane w całości” (user 2026-12-03)", async () => {
    const { rpoAdapter } = await import("./case-law-sync.js");
    const db = database();
    db.saveState("RPO", { completedAt: "2026-12-02T10:00:00.000Z" });
    expect(rpoAdapter.progress(db)).toMatch(/^nie rozpoczęto/u);
  });
});

describe("czat czyta bazę serwera: źródło BAZA i pełny tekst", () => {
  it("BAZA zwraca orzeczenia sądów dyscyplinarnych z kartą i bazą; tekst do doczytania po sygnaturze", async () => {
    const { setSharedCaseLawDatabase } = await import("./case-law-db.js");
    const { caseTextPortion } = await import("./case-law-texts.js");
    const db = database();
    db.upsert({ source: "OSD", sourceId: "K1", court: "Okręgowy Sąd Dyscyplinarny OIRP w Kielcach", courtType: "DISCIPLINARY", division: null, signatures: ["OSD 40/22"], date: "2022-11-10", kind: "orzeczenie", judges: [], keywords: [], legalBases: [], summary: null, url: "https://www.oirpkielce.pl/x/OSD_40-XI-22.pdf", modified: null }, "tajemnica zawodowa radcy prawnego naruszenie ".repeat(5), []);
    const baza = searchLocalDatabase({ source: "BAZA", query: "tajemnica zawodowa" }, "tajemnica zawodowa", 5, db);
    expect(baza?.candidates[0]).toMatchObject({ database: "OSD", sourceUrl: "https://www.oirpkielce.pl/x/OSD_40-XI-22.pdf" });
    // No hit in the base asked: NOT_FOUND with the base searched and how much of it is held (not null).
    expect(searchLocalDatabase({ source: "BAZA", query: "tajemnica zawodowa", bases: ["NIL"] }, "tajemnica zawodowa", 5, db)).toMatchObject({ status: "NOT_FOUND", candidates: [], coverage: [{ base: "NIL", held: 0, hits: 0 }] });
    expect(searchLocalDatabase({ source: "SAOS", query: "tajemnica zawodowa" }, "tajemnica zawodowa", 5, db)).toBeNull();
    setSharedCaseLawDatabase(db);
    try {
      expect(JSON.parse(caseTextPortion("OSD 40/22", 0))).toMatchObject({ status: "OK", source: "OSD" });
    } finally {
      setSharedCaseLawDatabase(null);
    }
  });
});

describe("KNF, UKE, RIO, KRRiT, RF: sygnatury i daty urzędów", () => {
  it("numer uchwały RIO, znak sprawy UKE, data z linii miejscowości; RF bez sesji czeka", async () => {
    const { authoritySignature, letterDate, rfAdapter, runAdapter, CASE_LAW_ADAPTERS } = await import("./case-law-sync.js");
    expect(authoritySignature("Garwolin (gmina) Uchwała Kolegium Nr 23.284.2026 z dnia 3 listopada 2026 r.")).toBe("Nr 23.284.2026");
    expect(authoritySignature("dr.wwm.6171.21.2026.91.PDF")).toBe("DR.WWM.6171.21.2026");
    expect(letterDate("PREZES UKE Warszawa, dnia 12 sierpnia 2026 r. DR.WWM.6171.21.2026 DECYZJA ... wniosku z dnia 9 listopada 2023 r.")).toBe("2026-08-12");
    // The archive answers directly; rf.gov.pl behind Imperva's check waits for its verification.
    const rfDb = database();
    const archive = (async (url: string) => {
      if (!url.startsWith("https://archiwum.rf.gov.pl/")) return new Response('<iframe src="/_Incapsula_Resource?SWUDNSAI=31">Request unsuccessful. Incapsula incident ID: 1</iframe>', { headers: { "content-type": "text/html" } });
      if (url.endsWith(".pdf")) return new Response(new Uint8Array([1]), { headers: { "content-type": "application/pdf" } });
      return new Response('<a href="/wp-content/uploads/2023/12/Poglad-1.pdf">Istotny pogląd Rzecznika Finansowego</a>', { headers: { "content-type": "text/html" } });
    }) as never;
    const run = await runAdapter(rfAdapter, rfDb, archive, 10, 0, now);
    expect(run.error).toBeUndefined();
    expect(run.waiting).toMatch(/Rzecznika Finansowego/u);
    expect(rfDb.count("RF")).toBe(1);
    expect(CASE_LAW_ADAPTERS.map((adapter) => adapter.source)).toEqual(expect.arrayContaining(["KNF", "UKE", "RIO", "KRRIT", "RF"]));
  });
});

describe("biblioteka orzeczeń w czacie obejmuje bazę serwera", () => {
  it("search_case_law_library zwraca orzeczenie z bazy serwera także przy wyłączonej bibliotece", async () => {
    const { setSharedCaseLawDatabase } = await import("./case-law-db.js");
    const db = database();
    db.upsert({ source: "KNF", sourceId: "kary-2025", court: "Komisja Nadzoru Finansowego", courtType: "AUTHORITY", division: null, signatures: ["Wykaz kar nałożonych przez KNF w 2025"], date: null, kind: "wykaz kar", judges: [], keywords: [], legalBases: [], summary: null, url: "https://knf.gov.pl/knf/pl/komponenty/img/kary_KNF_2025.pdf", modified: null }, "kara pieniężna nałożona na dom maklerski ".repeat(5), []);
    setSharedCaseLawDatabase(db);
    try {
      const { searchCaseLawLibraryForTest } = await import("./verification-tool-runtime.js");
      const result = JSON.parse(searchCaseLawLibraryForTest({ query: "dom maklerski" }));
      expect(result.status).toBe("FOUND");
      expect(result.entries[0]).toMatchObject({ database: "KNF" });
    } finally {
      setSharedCaseLawDatabase(null);
    }
  });
});

describe("lista wystąpień RPO", () => {
  it("wiersze tabeli, a bez tabeli pozycje listy prowadzące do spraw generalnych", async () => {
    const { rpoListRows } = await import("./case-law-sync.js");
    expect(rpoListRows('<table><tr><td><a href="/sprawy-generalne/index.php?id=1">Minister Zdrowia, V.7010.1.2026, 2026-11-02, opieka</a></td></tr></table>')).toHaveLength(1);
    const items = '<ul><li><a href="/">Strona główna BIP RPO</a></li><li><a href="/sprawy-generalne/index.php?id=77">Minister Sprawiedliwości, II.519.3.2026 z 2026-10-01</a></li></ul>';
    const rows = rpoListRows(items);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("id=77");
    expect(rpoListRows("<p>Brak wyników</p>")).toEqual([]);
  });
});

describe("UOKiK: rejestr klauzul bez weryfikacji, decyzje za F5", () => {
  const clausePage = (id: number, number: number) => `<div id="details"><div class="row"><div class="columns small-12 large-3 gray">
    <p><b class="brand">Numer postanowienia: ${number}</b></p>
    <p class="small">Sygnatura akt: XVII AmC 677/16<br />Data wyroku: 2018-09-19<br />Data wpisu: 2023-01-13<br />Branża: NIERUCHOMOŚCI<br />Zagadnienie: </p>
    <p class="small">Sąd Okręgowy w Warszawie, XVII Wydział Sąd Ochrony Konkurencji i Konsumentów </p>
    <p class="small">Pozwany: [pozwany zanonimizowany]</p><p class="small">Powód: [powód zanonimizowany]</p>
    <p class="small">Uzasadnienie: nie<br /></p><p class="small">Widnieje w rejestrze </p></div>
    <div class="columns small-12 large-8 large-offset-1 text"><div class="text"><p>„Klauzula ${id}: Nabywca traci uprawnienia z rękojmi w zakresie prac dodatkowych"</p><p></p></div></div></div></div>`;
  const rejected = "<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.<br><br>Your support ID is: &lt;1&gt;</body></html>";

  it("karta klauzuli: numer, sygnatura, daty, sąd, status i treść; pusta strona to brak klauzuli", async () => {
    const { uokikClause, uokikRegisterTop, uokikDecisionId, isF5RejectPage } = await import("./case-law-sync.js");
    expect(uokikClause(clausePage(7477, 7786))).toMatchObject({
      number: "7786", signature: "XVII AmC 677/16", judgmentDate: "2018-09-19", entryDate: "2023-01-13", branch: "NIERUCHOMOŚCI", issue: null,
      court: "Sąd Okręgowy w Warszawie, XVII Wydział Sąd Ochrony Konkurencji i Konsumentów", status: "Widnieje w rejestrze"
    });
    expect(uokikClause(clausePage(7477, 7786))?.text).toMatch(/^„Klauzula 7477: Nabywca traci/u);
    expect(uokikClause("<div id=\"details\"></div>")).toBeNull();
    expect(uokikRegisterTop('<tr data-click="wyszukiwanie.php?details=7477#details"></tr><tr data-click="wyszukiwanie.php?details=7476#details"></tr>')).toBe(7477);
    expect(uokikDecisionId("https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/1/08C9EA76A3B11BACC125848E003F2116?OpenDocument&act=Decyzja")).toBe("08C9EA76A3B11BACC125848E003F2116");
    expect(uokikDecisionId("https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/Decyzje?OpenView&Start=31")).toBeNull();
    expect(isF5RejectPage(rejected)).toBe(true);
    expect(isF5RejectPage("<html><body><a href=\"/bp/dec_prez.nsf/1/x\">Decyzja RŁO-4/2019</a></body></html>")).toBe(false);
  });

  it("decyzje za F5 czekają na weryfikację, a rejestr pobiera się dalej; klauzula nie jest duplikatem wyroku z Portalu Orzeczeń", async () => {
    const { uokikAdapter, runAdapter, CASE_LAW_ADAPTERS, CASE_LAW_NOT_BULK, CHECKED_SOURCES } = await import("./case-law-sync.js");
    const db = database();
    // The judgment the clauses come from, held from the courts' portal under the same signature and date.
    db.upsert({ source: "SP", sourceId: "x", court: "Sąd Okręgowy w Warszawie", courtType: "COMMON", division: null, signatures: ["XVII AmC 677/16"], date: "2018-09-19", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null }, "wyrok ".repeat(20), []);
    const fetcher: SyncFetch = async (url) => {
      if (url.startsWith("https://decyzje.uokik.gov.pl/")) return new Response(rejected, { headers: { "content-type": "text/html" } });
      if (url.includes("index.php?page=1")) return new Response('<tr data-click="wyszukiwanie.php?details=3#details"></tr>', { headers: { "content-type": "text/html" } });
      const id = Number(/details=(\d+)/u.exec(url)?.[1]);
      return new Response(id === 2 || id > 3 ? "<div id=\"details\"></div>" : clausePage(id, id + 300), { headers: { "content-type": "text/html" } });
    };
    const run = await runAdapter(uokikAdapter, db, fetcher, 50, 0, now);
    expect(run.error).toBeUndefined();
    expect(run.waiting).toMatch(/serwisu UOKiK \(baza decyzji\)/u);
    expect(db.count("UOKIK")).toBe(2);
    expect(uokikAdapter.progress(db)).toMatch(/rejestr klauzul: pobrane w całości.*decyzje: pełne pobieranie w toku/u);
    expect(CASE_LAW_ADAPTERS.map((adapter) => adapter.source)).toContain("UOKIK");
    expect(CASE_LAW_NOT_BULK.map((item) => item.source)).not.toContain("UOKiK");
    expect(CHECKED_SOURCES.UOKIK?.host).toBe("decyzje.uokik.gov.pl");
  });

  it("rejestr za kontrolą JavaScript czeka na weryfikację, zamiast udawać pusty („One moment, please...”, 2026-12-08)", async () => {
    const { uokikAdapter, runAdapter, isUokikRegisterCheck, MORE_CHECKED_SOURCES } = await import("./case-law-sync.js");
    const check = '<html><head><title>One moment, please...</title></head><body><div id="text">Please wait while your request is being verified...</div></body></html>';
    expect(isUokikRegisterCheck(check)).toBe(true);
    // The same check in Polish (accept-language: pl, as the server's requests), 2026-12-08.
    expect(isUokikRegisterCheck('<html lang="en"><head><title>Proszę czekać…</title></head><body><div id="outer-container"><div id="container"><div class="throbber"></div><div id="text">Proszę czekać na weryfikację żądania…</div></div></div></body></html>')).toBe(true);
    expect(isUokikRegisterCheck('<tr data-click="wyszukiwanie.php?details=1#details"><td>1</td></tr>')).toBe(false);
    expect(MORE_CHECKED_SOURCES.UOKIK?.[0]?.host).toBe("rejestr.uokik.gov.pl");
    const db = database();
    const fetcher: SyncFetch = async (url) => new Response(url.startsWith("https://rejestr.uokik.gov.pl/") ? check : rejected, { headers: { "content-type": "text/html" } });
    const run = await runAdapter(uokikAdapter, db, fetcher, 20, 0, now);
    expect(run.error).toBeUndefined();
    expect(run.waiting).toMatch(/serwisu UOKiK \(rejestr klauzul niedozwolonych, baza decyzji\)/u);
    expect(uokikAdapter.progress(db)).toMatch(/rejestr klauzul: nie rozpoczęto.*rejestr klauzul niedozwolonych, baza decyzji/u);
  });

  it("rejestr z eksportu CSV (Windows-1250, „;”): wszystkie postanowienia jednym zapytaniem, z uwagami o apelacji; odświeżenie raz na dobę", async () => {
    const { uokikAdapter, uokikCsvClauses, semicolonCsv, UOKIK_REGISTER_CSV } = await import("./case-law-sync.js");
    const header = 'Nr;"Data wydania wyroku";Sygnatura;"Nazwa i siedziba sądu, który wydał wyrok";"Oznaczenie stron oraz informacja o udziale w postępowaniu prokuratora lub organizacji społecznej - POWÓD";"Oznaczenie stron oraz informacja o udziale w postępowaniu prokuratora lub organizacji społecznej - POZWANI";"Postanowienie wzorca umowy uznane za niedozwolone";"Data dokonania wpisu";"Uwagi (wszelkie wpisy dodatkowe)";Branża';
    const csv = [header,
      '1;2002-03-11;"XVII Amc 30/01";"Sąd Okręgowy w Warszawie - Sąd Antymonopolowy";"[powód zanonimizowany]";"[pozwany zanonimizowany]";"W przypadku odstąpienia od umowy sprzedający zwróci sumę pomniejszoną o 5% wartości mieszkania";2002-06-11;;NIERUCHOMOŚCI',
      '5950;2012-06-22;"XVII AmC 5417/11";"Sąd Okręgowy w Warszawie";"[powód zanonimizowany]";"[pozwany zanonimizowany]";"Opłata manipulacyjna ""10%"" nie podlega\nzwrotowi";2015-01-20;"Wyrok Sądu Apelacyjnego w Warszawie z dnia 26 kwietnia 2013 r. sygn. akt VI ACa 1571/12 zmienia zaskarżony wyrok";"TURYSTYKA"'].join("\r\n");
    // Windows-1250 as the register serves it (Polish letters re-encoded from UTF-8).
    const encoded = Uint8Array.from([...csv].map((char) => ({ "ą": 0xb9, "ć": 0xe6, "ę": 0xea, "ł": 0xb3, "ń": 0xf1, "ó": 0xf3, "ś": 0x9c, "ź": 0x9f, "ż": 0xbf, "Ą": 0xa5, "Ć": 0xc6, "Ę": 0xca, "Ł": 0xa3, "Ń": 0xd1, "Ó": 0xd3, "Ś": 0x8c, "Ź": 0x8f, "Ż": 0xaf } as Record<string, number>)[char] ?? char.charCodeAt(0)));
    expect(semicolonCsv('a;"b;""c""";d\r\n1;2;3')).toEqual([["a", 'b;"c"', "d"], ["1", "2", "3"]]);
    const clauses = uokikCsvClauses(encoded)!;
    expect(clauses).toHaveLength(2);
    expect(clauses[1]).toMatchObject({ number: "5950", signature: "XVII AmC 5417/11", judgmentDate: "2012-06-22", entryDate: "2015-01-20", branch: "TURYSTYKA", text: 'Opłata manipulacyjna "10%" nie podlega zwrotowi' });
    expect(clauses[1]!.remarks).toMatch(/VI ACa 1571\/12 zmienia zaskarżony wyrok/u);
    expect(uokikCsvClauses(new TextEncoder().encode("<html>Proszę czekać…</html>"))).toBeNull();
    // The same export in UTF-8, with and without the byte order mark, and with HTML entities in the clause.
    for (const mark of ["", "\ufeff"]) {
      const utf = uokikCsvClauses(new TextEncoder().encode(mark + csv.replace('""10%""', "&quot;10%&quot;")))!;
      expect(utf.map((clause) => clause.text)).toEqual(clauses.map((clause) => clause.text));
      expect(utf[0]!.branch).toBe("NIERUCHOMOŚCI");
    }
    const db = database();
    const calls: string[] = [];
    const fetcher: SyncFetch = async (url) => {
      calls.push(url);
      if (url === UOKIK_REGISTER_CSV) return new Response(encoded, { headers: { "content-type": "text/csv" } });
      return new Response("<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.</body></html>", { headers: { "content-type": "text/html" } });
    };
    const ctx = new SyncContext(db, fetcher, 20, 0, now, null);
    await uokikAdapter.run(ctx);
    expect(db.count("UOKIK")).toBe(2);
    // The register before the decisions, on the first run too (user 2026-12-09: 0 documents while the decisions' first run went on).
    expect(calls[0]).toBe(UOKIK_REGISTER_CSV);
    expect(calls.filter((url) => url.includes("rejestr.uokik.gov.pl"))).toEqual([UOKIK_REGISTER_CSV]);
    expect(uokikAdapter.progress(db)).toMatch(/rejestr klauzul: z eksportu CSV rejestru \(2 postanowień/u);
    const hit = searchLocalDatabase({ source: "BAZA", query: "VI ACa 1571/12", bases: ["UOKIK"] }, "VI ACa 1571/12", 5, db);
    expect(hit?.candidates[0]).toMatchObject({ database: "UOKIK" });
    calls.length = 0;
    await uokikAdapter.run(new SyncContext(db, fetcher, 20, 0, now, null));
    expect(calls.some((url) => url.includes("rejestr.uokik.gov.pl"))).toBe(false);
  });

  it("decyzje z wykazu Domino: dokument z tekstem i sygnaturą, następna strona widoku, bez wyszukiwarki", async () => {
    const { uokikAdapter } = await import("./case-law-sync.js");
    const db = database();
    db.saveState("UOKIK:turn", { decisionsFirst: true });
    const unid = "08C9EA76A3B11BACC125848E003F2116";
    const pages: Record<string, string> = {
      "https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/": '<a href="/bp/dec_prez.nsf/Decyzje?OpenView">Decyzje</a><a href="/bp/dec_prez.nsf/SearchView?SearchView&Query=x">Szukaj</a>',
      "https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/Decyzje?OpenView": `<a href="/bp/dec_prez.nsf/1/${unid}?OpenDocument&amp;act=Decyzja">RŁO-4/2019</a><a href="/bp/dec_prez.nsf/Decyzje?OpenView&amp;Start=31">Następna</a>`,
      "https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/Decyzje?OpenView&Start=31": "<p>koniec</p>",
      [`https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/1/${unid}?OpenDocument&act=Decyzja`]: "<title>Decyzja Prezesa UOKiK nr RŁO-4/2019</title><body>Łódź, dnia 2 września 2019 r. DECYZJA nr RŁO-4/2019 Prezes Urzędu Ochrony Konkurencji i Konsumentów uznaje praktykę za naruszającą zbiorowe interesy konsumentów.</body>"
    };
    const calls: string[] = [];
    const fetcher: SyncFetch = async (url) => {
      calls.push(url);
      if (url.startsWith("https://rejestr.uokik.gov.pl/")) return new Response("<p>brak</p>", { headers: { "content-type": "text/html" } });
      return pages[url] !== undefined ? new Response(pages[url], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
    };
    const ctx = new SyncContext(db, fetcher, 30, 0, now, null);
    await uokikAdapter.run(ctx);
    expect(ctx.waiting).toBeNull();
    expect(calls.some((url) => url.includes("SearchView"))).toBe(false);
    expect(db.count("UOKIK")).toBe(1);
    const hit = searchLocalDatabase({ source: "BAZA", query: "zbiorowe interesy konsumentów", bases: ["UOKIK"] }, "zbiorowe interesy konsumentów", 5, db);
    expect(hit?.candidates[0]).toMatchObject({ database: "UOKIK" });
    expect(uokikAdapter.progress(db)).toMatch(/decyzje: pobrane w całości/u);
    // A start page of frames is walked; a pass with no decision is not "complete" (user 2026-12-29: 0 decisions).
    const framed = database();
    const start = pages["https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/"]!;
    pages["https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/"] = '<frameset><frame name="m" src="/bp/dec_prez.nsf/Decyzje?OpenView"></frameset>';
    await uokikAdapter.run(new SyncContext(framed, fetcher, 30, 0, now, null));
    expect(framed.count("UOKIK")).toBe(1);
    const none = database();
    pages["https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/"] = "<p>Baza decyzji</p>";
    await uokikAdapter.run(new SyncContext(none, fetcher, 30, 0, now, null));
    expect(uokikAdapter.progress(none)).toMatch(/decyzje: 0 — wykaz odczytano/u);
    pages["https://decyzje.uokik.gov.pl/bp/dec_prez.nsf/"] = start;
    // A pass cut short shows how many decisions it read and when it last moved (user 2026-12-09).
    const short = database();
    await uokikAdapter.run(new SyncContext(short, fetcher, 5, 0, now, null));
    expect(uokikAdapter.progress(short)).toMatch(/decyzje: pełne pobieranie w toku \(\d+ stron wykazów, 1 decyzji odczytanych; ostatnia odpowiedź \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\)/u);
  });
});

describe("KNF search", () => {
  it("asks for the full date range, not the site's default last year", () => {
    const url = new URL(knfSearchUrl("stanowisko UKNF", 3));
    expect(url.searchParams.get("searchRange")).toBe("allRange");
    expect(url.searchParams.get("searchText")).toBe("stanowisko UKNF");
    expect(url.searchParams.get("page")).toBe("3");
  });
});
