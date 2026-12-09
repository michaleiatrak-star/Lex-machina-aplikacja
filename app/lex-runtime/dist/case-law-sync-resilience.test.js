import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { DISCIPLINARY_SEEDS, disciplinaryAdapter, eurekaStatus, eurekaText, kioAdapter, runAdapter, runErrorText, spAdapter, spResults, spSearchUrl, transientNetworkError, uodoReview } from "./case-law-sync.js";
process.env.LEX_SYNC_RETRY_MS = "1";
// No system browser in the tests: the checked fetcher (SP, CBOSA) never starts one here.
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original()), openCheckBrowser: async () => null }));
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-sync-r-")));
const now = () => new Date("2026-11-30T12:00:00Z");
const netError = (code) => Object.assign(new TypeError("fetch failed"), { cause: { code } });
describe("case-law sync resilience (user 2026-11-30)", () => {
    it("a dropped connection is tried again; the run goes on", async () => {
        let calls = 0;
        const fetcher = async () => {
            calls += 1;
            if (calls === 1)
                throw netError("ECONNRESET");
            return new Response('<div class="big_number">0</div>');
        };
        const run = await runAdapter(spAdapter, database(), fetcher, 3, 0, now);
        expect(run.error).toBeUndefined();
        expect(calls).toBeGreaterThan(1);
    });
    it("the run's error keeps the network cause for the window", () => {
        expect(runErrorText(netError("ETIMEDOUT"))).toBe("fetch failed (ETIMEDOUT)");
        // AbortSignal.timeout: named, so the window says why (CBOSA, user 2026-12-08).
        const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        expect(runErrorText(timeout)).toBe("The operation was aborted due to timeout (TIMEOUT)");
        expect(transientNetworkError(netError("ECONNRESET"))).toBe(true);
        expect(transientNetworkError(new Error("HTTP_404 x"))).toBe(false);
    });
    it("CBOSA: a broken connection is diagnosed on its host (read past ctx.get)", async () => {
        const { cbosaAdapter } = await import("./case-law-sync.js");
        const hosts = [];
        const broken = async () => { throw netError("ECONNRESET"); };
        const run = await runAdapter(cbosaAdapter, database(), broken, 5, 0, now, null, async (host) => { hosts.push(host); return `diagnoza ${host}: test`; });
        expect(hosts).toEqual(["orzeczenia.nsa.gov.pl"]);
        expect(run.error).toContain("diagnoza orzeczenia.nsa.gov.pl");
    });
    it("Portal Orzeczeń SP: an empty year costs one request", async () => {
        const asked = [];
        const fetcher = async (url) => {
            asked.push(url);
            return new Response('<div class="big_number">0</div>');
        };
        await runAdapter(spAdapter, database(), fetcher, 5, 0, now);
        // 1950, 1951, ... one request per year.
        expect(asked.slice(0, 3).map((url) => /\/(\d{4})-01-01\/(\d{4})-12-31\//u.exec(url)?.slice(1, 3).join("-"))).toEqual(["1950-1950", "1951-1951", "1952-1952"]);
    });
    it("disciplinary courts: a failing chamber does not hold the others", async () => {
        const db = database();
        const asked = new Set();
        const fetcher = async (url) => {
            const host = new URL(url).host;
            asked.add(host);
            const first = DISCIPLINARY_SEEDS[0];
            if (host === new URL("site" in first ? first.site : first.start).host)
                throw new Error("HTTP_500 broken");
            return new Response("<html></html>");
        };
        await runAdapter(disciplinaryAdapter, db, fetcher, 200, 0, now);
        const hosts = DISCIPLINARY_SEEDS.map((seed) => new URL("start" in seed ? seed.start : seed.site).host);
        expect(hosts.every((host) => asked.has(host))).toBe(true);
        expect(db.state("OSD")?.rounds).toBe(1);
    });
});
describe("Portal Orzeczeń SP: an empty answer is not an empty year (live check 2026-12-01)", () => {
    it("ends the run and keeps the place", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2024-01-01", page: 1, since: null, v: 2 });
        const run = await runAdapter(spAdapter, db, async () => new Response(""), 5, 0, now);
        expect(run.error).toMatch(/SP_PAGE_EMPTY/u);
        expect(db.state("SP")?.day).toBe("2024-01-01");
    });
});
describe("a single document the source cannot serve does not stop the build (user 2026-12-02)", () => {
    const kioPage = (id) => `<div>Sygnatura akt / Sposób rozstrzygnięcia KIO ${id}/26 Data wydania 01-02-2026 Rodzaj dokumentu wyrok</div>`;
    const kioFetch = (bad) => async (url) => {
        const target = String(url);
        if (target.endsWith("/Home/GetResults"))
            return new Response('<a href="/Home/Details/4">x</a>');
        const id = Number(/\/(\d+)/u.exec(target.replace(/\?.*/u, ""))?.[1]);
        const failure = target.includes("/Details/") ? bad(id) : null;
        if (failure instanceof Error)
            throw failure;
        if (failure)
            return failure;
        return new Response(target.includes("/ContentHtml/") ? "<p>uzasadnienie</p>" : kioPage(id));
    };
    it("KIO: HTTP 500 on one ruling (nr 2) is skipped, the next ones come in", async () => {
        const db = database();
        const run = await runAdapter(kioAdapter, db, kioFetch((id) => (id === 2 ? new Response("err", { status: 500 }) : null)), 50, 0, now);
        expect(run.error).toBeUndefined();
        expect(db.state("KIO")?.next).toBe(5);
        expect(db.has("KIO", "2")).toBe(false);
        expect(db.has("KIO", "3")).toBe(true);
        expect(kioAdapter.progress(db)).toMatch(/pominięto 1 .*nr 2/u);
    });
    it("a connection failing on one number is tried in the next runs and skipped after the third", async () => {
        const db = database();
        const fetcher = kioFetch((id) => (id === 2 ? netError("UND_ERR_SOCKET") : null));
        for (const attempt of [1, 2]) {
            const run = await runAdapter(kioAdapter, db, fetcher, 50, 0, now);
            expect(run.error, `run ${attempt}`).toMatch(/fetch failed/u);
            expect(db.state("KIO")?.next).toBe(2);
        }
        const third = await runAdapter(kioAdapter, db, fetcher, 50, 0, now);
        expect(third.error).toBeUndefined();
        expect(db.state("KIO")?.next).toBe(5);
        expect(db.has("KIO", "4")).toBe(true);
    });
});
describe("diagnosis of a network failure only on the real network (CI run 47167903963)", () => {
    it("a run on a given fetcher does not reach the host; the caller's diagnosis is added to the error", async () => {
        process.env.LEX_SYNC_RETRY_MS = "0";
        const fetcher = async () => {
            throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_SOCKET" } });
        };
        const plain = await runAdapter(kioAdapter, database(), fetcher, 5, 0, now);
        expect(plain.error).toMatch(/fetch failed/u);
        expect(plain.error).not.toMatch(/diagnoza/u);
        const asked = [];
        const diagnosed = await runAdapter(kioAdapter, database(), fetcher, 5, 0, now, null, async (host) => (asked.push(host), `diagnoza ${host}: test`));
        delete process.env.LEX_SYNC_RETRY_MS;
        expect(asked).toHaveLength(1);
        expect(diagnosed.error).toContain(` · diagnoza ${asked[0]}: test`);
    });
});
describe("Portal Orzeczeń SP: the picture-code page is not an empty year (live check 2026-12-02)", () => {
    const captcha = `<html>${"<p>menu</p>".repeat(300)}Liczba dokumentów w bazie: 462 032 Wykryliśmy zbyt dużą liczbę zapytań pochodzących z tego adresu, proszę wprowadzić kod z obrazka.</html>`;
    it("waits for the user's window on the picture code (as sn.pl) and keeps the day (user 2026-12-05)", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2020-01-01", page: 1, since: null, v: 2 });
        const run = await runAdapter(spAdapter, db, async () => new Response(captcha), 5, 0, now);
        expect(run.error).toBeUndefined();
        expect(run.waiting).toMatch(/kodu z obrazka w oknie Portalu Orzeczeń/u);
        expect(db.state("SP")?.day).toBe("2020-01-01");
        expect(spAdapter.progress(db)).toMatch(/kodu z obrazka w oknie Portalu Orzeczeń/u);
    });
    it("the picture code instead of a ruling's text is not stored and not counted against the ruling", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2020-01-02", page: 1, since: null, v: 2 });
        const list = '<i class="big_number">1</i><div class="single_result"><h4><a href="/details/$N/155000000001005_I_C_000001_2020_Uz_2020-01-02_001">I C 1/20</a></h4><p>Wyrok</p><p>Sąd Rejonowy</p>Data orzeczenia: 2020-01-02</div>';
        const run = await runAdapter(spAdapter, db, async (url) => new Response(String(url).includes("/content/") ? captcha : list), 5, 0, now);
        expect(run.waiting).toMatch(/Portalu Orzeczeń/u);
        expect(db.count("SP")).toBe(0);
        expect(db.state("SP:FAIL")).toBeNull();
    });
    it("an error page of the overloaded portal instead of a ruling's text ends the run; the ruling is not skipped (user 2026-12-08)", async () => {
        process.env.LEX_SYNC_RETRY_MS = "0";
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2020-01-02", page: 1, since: null, v: 2 });
        const list = '<i class="big_number">1</i><div class="single_result"><h4><a href="/details/$N/155000000001005_I_C_000001_2020_Uz_2020-01-02_001">I C 1/20</a></h4><p>Wyrok</p><p>Sąd Rejonowy</p>Data orzeczenia: 2020-01-02</div>';
        for (let run = 0; run < 4; run += 1) {
            const result = await runAdapter(spAdapter, db, async (url) => (String(url).includes("/content/") ? new Response("busy", { status: 502 }) : new Response(list)), 5, 0, now);
            expect(result.error).toMatch(/502/u);
        }
        delete process.env.LEX_SYNC_RETRY_MS;
        expect(db.state("SP")?.day).toBe("2020-01-02");
        expect(spAdapter.progress(db)).not.toMatch(/pominięto/u);
    });
    it("goes on with the session the user opened in the portal's window; the wait ends", async () => {
        const { setLawSourceSession } = await import("./eli/law-source-sessions.js");
        setLawSourceSession("orzeczenia.ms.gov.pl", "JSESSIONID=abc", "Mozilla/5.0 test");
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2020-01-02", page: 1, since: null, v: 2 });
        db.saveState("SP:waiting", { at: "2026-11-30T11:00:00Z" });
        const cookies = [];
        const fetcher = async (_url, init) => {
            cookies.push(new Headers(init?.headers).get("cookie") ?? "");
            return new Response('<i class="big_number">0</i>');
        };
        const run = await runAdapter(spAdapter, db, fetcher, 3, 0, now);
        expect(run.waiting).toBeUndefined();
        expect(cookies[0]).toBe("JSESSIONID=abc");
        expect(db.state("SP:waiting")).toBeNull();
        expect(spAdapter.progress(db)).not.toMatch(/Portalu Orzeczeń/u);
    });
    it("the portal's picture code counts as a check page when the window's session is probed", async () => {
        const { probeLawSourceSession } = await import("./eli/law-source-sessions.js");
        expect(await probeLawSourceSession("orzeczenia.ms.gov.pl", "a=1", "", async () => ({ status: 200, text: captcha }))).toEqual({ ready: false });
        expect(await probeLawSourceSession("orzeczenia.ms.gov.pl", "a=1", "", async () => ({ status: 200, text: '<i class="big_number">37</i>' }))).toEqual({ ready: true });
        // "Gotowe" in the portal's window: its session is kept although the probe still sees the picture code.
        const { lawSourceSessionHeaders, clearLawSourceSession } = await import("./eli/law-source-sessions.js");
        clearLawSourceSession("orzeczenia.ms.gov.pl");
        expect(await probeLawSourceSession("orzeczenia.ms.gov.pl", "b=2", "", async () => ({ status: 200, text: captcha }), true)).toEqual({ ready: false, kept: true });
        expect(lawSourceSessionHeaders("orzeczenia.ms.gov.pl")).toMatchObject({ cookie: "b=2" });
        clearLawSourceSession("orzeczenia.ms.gov.pl");
    });
    it("a pass completed before the fix is walked again from the start", async () => {
        const db = database();
        db.saveState("SP", { phase: "INCREMENTAL", day: "2026-12-01", page: 1, since: "2026-12-01T00:00:00Z" });
        await runAdapter(spAdapter, db, async () => new Response(captcha), 5, 0, now);
        expect(db.state("SP")).toMatchObject({ phase: "FULL", day: "1950-01-01" });
    });
});
describe("Dzienniki urzędowe województw (DZU): prawo miejscowe i rozstrzygnięcia nadzorcze", () => {
    it("reads a year page by page, PascalCase hosts too, with the text of supervisory decisions", async () => {
        const { dzuAdapter, dzuItems } = await import("./case-law-sync.js");
        expect(dzuItems({ Items: [{ Pos: 7, Type: "Uchwała", Title: "Uchwała nr X", Status: "obowiązujący" }], TotalCount: 1 })).toMatchObject({ total: 1, items: [{ pos: 7, type: "Uchwała" }] });
        const db = database();
        const seen = [];
        const fetcher = async (url) => {
            const target = String(url);
            seen.push(target);
            if (target.includes("/text.pdf"))
                return new Response("<p>Rozstrzygnięcie nadzorcze stwierdzające nieważność uchwały</p>", { headers: { "content-type": "text/html" } });
            if (target.includes("edzienniki.duw.pl/api/eli/acts/POL_WOJ_DS/2026")) {
                return Response.json({ items: [
                        { pos: 2, type: "Rozstrzygnięcie nadzorcze", title: "Rozstrzygnięcie nadzorcze nr 1 Wojewody", status: "obowiązujący", promulgation: "2026-11-17T15:58:51" },
                        { pos: 1, type: "Uchwała", title: "Uchwała nr XXX Rady Miejskiej w sprawie opłaty targowej", status: "stwierdzono nieważność aktu", promulgation: "2026-11-10T00:00:00" }
                    ], totalCount: 2 });
            }
            return Response.json({ items: [], totalCount: 0 });
        };
        const run = await runAdapter(dzuAdapter, db, fetcher, 4, 0, now);
        expect(run.error).toBeUndefined();
        expect(db.count("DZU")).toBe(2);
        expect(seen.filter((url) => url.endsWith("/text.pdf"))).toEqual(["https://edzienniki.duw.pl/api/eli/acts/POL_WOJ_DS/2026/2/text.pdf"]);
        expect(seen.every((url) => !url.includes("limit=100000"))).toBe(true);
        expect(dzuAdapter.progress(db)).toMatch(/pełne pobieranie: rok 2026/u);
    });
    it("a journal down in a run is not asked again in it, and its year is read in a later run", async () => {
        const { dzuAdapter } = await import("./case-law-sync.js");
        process.env.LEX_SYNC_RETRY_MS = "0";
        try {
            const db = database();
            let dsUp = false;
            const seen = [];
            const fetcher = async (url) => {
                const target = String(url);
                seen.push(target);
                if (target.includes("edzienniki.duw.pl")) {
                    if (!dsUp)
                        throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
                    if (target.includes("/POL_WOJ_DS/2026?"))
                        return Response.json({ items: [{ pos: 5, type: "Uchwała", title: "Uchwała nr V", status: "obowiązujący", promulgation: "2026-11-02T00:00:00" }], totalCount: 1 });
                }
                return Response.json({ items: [], totalCount: 0 });
            };
            // 16 journals of 2026 and the first one of 2025: DS is down in both years.
            const first = await runAdapter(dzuAdapter, db, fetcher, 17, 0, now);
            expect(first.error).toBeUndefined();
            // Three tries of DS 2026, then DS 2025 skipped without a request.
            expect(seen.filter((url) => url.includes("edzienniki.duw.pl"))).toHaveLength(3);
            expect(db.state("DZU")?.missed).toEqual(["0:2026", "0:2025"]);
            expect(dzuAdapter.progress(db)).toMatch(/do ponowienia 2/u);
            dsUp = true;
            await runAdapter(dzuAdapter, db, fetcher, 4, 0, now);
            expect(db.has("DZU", "DS/2026/5")).toBe(true);
            expect(db.state("DZU")?.missed).toEqual([]);
        }
        finally {
            delete process.env.LEX_SYNC_RETRY_MS;
        }
    });
});
describe("CBOSA: only the 'nie znaleziono' page is a verified zero (contract after prawo-pl-eli)", () => {
    it("a page without the counter ends the run and keeps the place; the empty-result page skips the month", async () => {
        const { cbosaAdapter, cbosaCount, cbosaFinality } = await import("./case-law-sync.js");
        expect(cbosaCount("<p>Znaleziono 12 orzeczeń, Str. 1 z 2</p>")).toBe(12);
        expect(cbosaCount('<div class="warning">Nie znaleziono orzeczeń spełniających podany warunek!</div>')).toBe(0);
        expect(() => cbosaCount('<div class="warning">Błąd przy szukaniu orzeczeń</div>')).toThrow(/CBOSA_PAGE_UNKNOWN/u);
        expect(cbosaFinality("<td>2018-06-06</td><td style=\"font-style: italic;\">orzeczenie nieprawomocne</td>")).toBe("orzeczenie nieprawomocne");
        const db = database();
        db.saveState("CBOSA", { phase: "FULL", day: "2024-01-01", page: 1, since: null });
        const run = await runAdapter(cbosaAdapter, db, async () => new Response('<div class="warning">Błąd przy szukaniu orzeczeń</div>'), 10, 0, now);
        expect(run.error).toMatch(/CBOSA_PAGE_UNKNOWN/u);
        expect(db.state("CBOSA")?.day).toBe("2024-01-01");
    });
    it("an error page instead of a ruling ends the run and the ruling is asked for again, never dropped (user 2026-12-08)", async () => {
        const { cbosaAdapter } = await import("./case-law-sync.js");
        const db = database();
        db.saveState("CBOSA", { phase: "FULL", day: "2024-01-02", page: 1, since: null });
        const list = '<p>Znaleziono 1 orzeczeń</p><a href="/doc/ABCDEFGHIJ">II FSK 1/24</a>';
        let busy = true;
        const fetcher = async (url) => (String(url).includes("/doc/")
            ? (busy ? new Response("busy", { status: 503 }) : new Response("<title>II FSK 1/24 - Wyrok NSA</title><table><tr><td>Data orzeczenia</td><td>2024-01-02</td></tr><tr><td>Sąd</td><td>Naczelny Sąd Administracyjny</td></tr></table><span class=\"war_header\">II FSK 1/24 - Wyrok NSA z 2024-01-02</span>" + " Uzasadnienie ".repeat(10)))
            : new Response(list));
        const first = await runAdapter(cbosaAdapter, db, fetcher, 20, 0, now);
        expect(first.error).toMatch(/CBOSA_HTTP_503/u);
        expect(db.state("CBOSA")?.day).toBe("2024-01-02");
        expect(cbosaAdapter.progress(db)).not.toMatch(/pominięto/u);
        busy = false;
        await runAdapter(cbosaAdapter, db, fetcher, 20, 0, now);
        expect(db.state("CBOSA")?.day).not.toBe("2024-01-02");
    });
});
// Compared with jamarpl21/prawo-pl-eli (orzeczenia-ms, api.md): the portal's tie order, its "no hits"
// notice, the "nieprawomocne" mark and its "Błąd danych" page on the text tab.
describe("Portal Orzeczeń SP: contract of the portal (jamarpl21/prawo-pl-eli)", () => {
    const filler = "<p>menu</p>".repeat(300);
    const row = (id, extra = "", cls = "single_result", phrase = "$N") => `<div class="${cls}"><div class="title"><h4><a href="/details/${phrase}/${id}">I C ${id}/25</a></h4><p>Wyrok</p><p>Sąd Rejonowy w Testowie</p>${extra}<p>Data orzeczenia: 2024-03-05</p></div></div>`;
    it("zero only on the portal's own notice; an unknown page is an error", () => {
        expect(spResults(`<html>${filler}<div class="alert">Nie znaleziono żadnego wyniku pasującego do zapytania.</div></html>`).total).toBe(0);
        expect(() => spResults(`<html>${filler}</html>`)).toThrow(/SP_PAGE_UNKNOWN/u);
        expect(() => spResults(`<html><title>Request Rejected</title>${filler}</html>`)).toThrow(/SP_BOT_PROTECTION/u);
    });
    it("reads the ID from a link with a phrase, a ruling marked not final, and its kind", () => {
        const { items } = spResults(`<i class="big_number">2</i>${row("A", "<p>Orzeczenie nieprawomocne</p>", "single_result invalid")}${row("B", "", "single_result", "dobra$0020osobiste")}`);
        expect(items.map((item) => [item.id, item.kind, item.court, item.nonFinal])).toEqual([
            ["A", "Wyrok", "Sąd Rejonowy w Testowie", true],
            ["B", "Wyrok", "Sąd Rejonowy w Testowie", false]
        ]);
    });
    it("a day whose pages repeat rulings is walked again until all are seen", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2024-03-05", page: 1, since: null, v: 2 });
        const ids = Array.from({ length: 12 }, (_, index) => `D${index + 1}`);
        let round = 0;
        const fetcher = async (url) => {
            if (url.includes("/content/"))
                return new Response(`<div class="single_result">Treść ${"uzasadnienie ".repeat(10)}</div>Deklaracja dostępności`);
            if (url !== spSearchUrl("2024-03-05", "2024-03-05", 1) && url !== spSearchUrl("2024-03-05", "2024-03-05", 2))
                return new Response('<i class="big_number">0</i>');
            const page = url.endsWith("/1") ? 1 : 2;
            if (page === 1)
                round += 1;
            // Round 1: page 2 repeats D1 and D2 instead of D11 and D12; round 2 gives them.
            const list = page === 1 ? ids.slice(0, 10) : round === 1 ? ["D1", "D2"] : ["D11", "D12"];
            return new Response(`<i class="big_number">12</i>${list.map((id) => row(id)).join("")}`);
        };
        const run = await runAdapter(spAdapter, db, fetcher, 60, 0, now);
        expect(run.error).toBeUndefined();
        expect(ids.every((id) => db.has("SP", id))).toBe(true);
        expect(db.state("SP").day > "2024-03-05").toBe(true);
    });
    it("a day the portal never shows in full ends after three passes without a new ruling", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2024-03-05", page: 1, since: null, v: 2 });
        let lists = 0;
        const fetcher = async (url) => {
            if (url.includes("/content/"))
                return new Response(`<div class="single_result">Treść ${"uzasadnienie ".repeat(10)}</div>Deklaracja dostępności`);
            if (!url.includes("/2024-03-05/2024-03-05/"))
                return new Response('<i class="big_number">0</i>');
            lists += 1;
            return new Response(`<i class="big_number">12</i>${["E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8", "E9", "E10"].map((id) => row(id)).join("")}`);
        };
        await runAdapter(spAdapter, db, fetcher, 60, 0, now);
        // Round 1 brings 10; rounds 2-4 bring nothing new; each round is 2 pages.
        expect(lists).toBe(8);
        expect(spAdapter.progress(db)).toMatch(/nieodczytane z list dziennych 2/u);
    });
    it("the portal's 'Błąd danych' on the text tab keeps the ruling without text", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2024-03-05", page: 1, since: null, v: 2 });
        const fetcher = async (url) => {
            if (url.includes("/content/"))
                return new Response("<h2>Błąd danych</h2>", { status: 400 });
            if (url === spSearchUrl("2024-03-05", "2024-03-05", 1))
                return new Response(`<i class="big_number">1</i>${row("F1")}`);
            return new Response('<i class="big_number">0</i>');
        };
        const run = await runAdapter(spAdapter, db, fetcher, 6, 0, now);
        expect(run.error).toBeUndefined();
        expect(db.has("SP", "F1")).toBe(true);
        expect(spAdapter.progress(db)).toMatch(/bez treści 1/u);
    });
});
describe("TK: requests without compression (user 2026-12-03: TK stood at nr 647)", () => {
    it("ipo.trybunal.gov.pl is asked for identity encoding, other sources keep the default", async () => {
        const { SyncContext } = await import("./case-law-sync.js");
        const asked = [];
        const fetcher = async (url, init) => {
            asked.push([new URL(String(url)).host, init?.headers?.["accept-encoding"]]);
            return new Response("<html></html>");
        };
        const ctx = new SyncContext(database(), fetcher, 5, 0, now, null);
        await ctx.get("https://ipo.trybunal.gov.pl/ipo/Szukaj?cid=1");
        await ctx.get("https://orzeczenia.uzp.gov.pl/Home/Details/1");
        expect(asked).toEqual([["ipo.trybunal.gov.pl", "identity"], ["orzeczenia.uzp.gov.pl", undefined]]);
    });
});
describe("Sejm: one process the API answers with HTTP 500 is skipped (user 2026-12-03, term8/processes/963)", () => {
    it("the build goes on with the next process and counts the skipped one", async () => {
        const { sejmAdapter } = await import("./case-law-sync.js");
        const db = database();
        db.saveState("SEJM", { phase: "FULL", term: 8, kind: "processes", index: 0, since: null, current: 10 });
        const fetcher = async (url) => {
            const target = String(url);
            if (target.endsWith("/sejm/term"))
                return Response.json([{ num: 10, current: true }]);
            if (target.includes("/term8/processes?limit"))
                return Response.json([{ number: "963" }, { number: "964" }]);
            if (target.endsWith("/term8/processes/963"))
                return new Response("error", { status: 500 });
            if (target.endsWith("/term8/processes/964"))
                return Response.json({ number: "964", title: "Rządowy projekt ustawy", processStartDate: "2017-01-02" });
            return Response.json([]);
        };
        const run = await runAdapter(sejmAdapter, db, fetcher, 10, 0, now);
        expect(run.error).toBeUndefined();
        expect(db.has("SEJM", "proces:8/964")).toBe(true);
        expect(db.has("SEJM", "proces:8/963")).toBe(false);
        expect(db.state("SEJM:SKIP")?.count).toBe(1);
    });
});
describe("EUREKA: the issue date filtered by DT_WYD_start/DT_WYD_end (user 2026-12-03: one document, no progress)", () => {
    it("reads a period of 31 days, stores each interpretation with its own date, and a crowded period day by day", async () => {
        const { eurekaAdapter } = await import("./case-law-sync.js");
        const db = database();
        db.saveState("EUREKA", { phase: "FULL", day: "2025-03-01", page: 0, since: null });
        const filters = [];
        const fetcher = async (url, init) => {
            const target = String(url);
            if (target.includes("/wyszukiwarka/informacje/")) {
                const filter = JSON.parse(String(init?.body)).filter;
                filters.push(filter);
                // The exact field is not answered by the source at all.
                if ("DT_WYD" in filter)
                    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "UND_ERR_HEADERS_TIMEOUT" } });
                if (filter.DT_WYD_start === "2025-03-01" && filter.DT_WYD_end === "2025-03-31") {
                    return Response.json({ totalHits: 2, results: [{ ID_INFORMACJI: "11", SYG: ["0111-KDIB1.4010.1.2025"], DT_WYD: "2025-03-03" }, { ID_INFORMACJI: "12", SYG: ["0111-KDIB1.4010.2.2025"], DT_WYD: "2025-03-28" }] });
                }
                if (filter.DT_WYD_start === "2025-04-01" && filter.DT_WYD_end === "2025-05-01")
                    return Response.json({ totalHits: 12_000, results: [] });
                return Response.json({ totalHits: 0, results: [] });
            }
            return Response.json({ dokument: { fields: [{ key: "TRESC", value: "<p>Treść interpretacji</p>" }] } });
        };
        const run = await runAdapter(eurekaAdapter, db, fetcher, 6, 0, now);
        expect(run.error).toBeUndefined();
        expect(filters.every((filter) => !("DT_WYD" in filter))).toBe(true);
        expect(db.count("EUREKA")).toBe(2);
        expect(db.bySignature("0111-KDIB1.4010.2.2025")[0]?.card.date).toBe("2025-03-28");
        // April holds more than the search pages: the walk goes on one day at a time.
        expect(filters.slice(1, 3)).toEqual([{ DT_WYD_start: "2025-04-01", DT_WYD_end: "2025-05-01" }, { DT_WYD_start: "2025-04-01", DT_WYD_end: "2025-04-01" }]);
    });
});
describe("EUREKA and UODO: the document's fate (jamarpl21/prawo-pl-eli)", () => {
    it("EUREKA: the BIP note is the state of the interpretation, not its text", () => {
        const { text, fields } = eurekaText({
            dokument: {
                fields: [
                    { key: "SYG", value: "0112-KDIL2-2.4011.893.2025.2.AA" },
                    { key: "KOM_BIP_OPIS", value: "<b>Interpretacja uchylona wyrokiem Wojewódzkiego Sądu Administracyjnego w Poznaniu 22.07.2026 r. sygn. akt I SA/Po 763/26</b>" },
                    { key: "TRESC_INTERESARIUSZ", value: `<p>${"Uzasadnienie interpretacji. ".repeat(20)}</p>` }
                ]
            }
        });
        expect(text).not.toMatch(/uchylona/u);
        expect(eurekaStatus(fields, ["29"])).toEqual(["status: nieaktualna / zmieniona / wygaszona", expect.stringMatching(/uchylona wyrokiem .* I SA\/Po 763\/26$/u)]);
    });
    it("UODO: the court's review from dates[], the decision's date from its announcement", () => {
        const review = uodoReview({
            publication: { status: "final" },
            dates: [
                { date: "2019-09-10", use: "announcement", status: "final" },
                { date: "2019-12-11", use: "repealed", refid: "urn:ndoc:court:pl:sa:ii_sa_wa_1030_19", text: "w zakresie pkt 2" },
                { date: "2023-09-19", use: "defended", refid: "urn:ndoc:court:pl:nsa:iii_osk_2538_21" }
            ]
        });
        expect(review.date).toBe("2019-09-10");
        expect(review.keywords[0]).toBe("status w portalu: prawomocna");
        expect(review.keywords[1]).toMatch(/^uchylona przez sąd 2019-12-11 w zakresie pkt 2/u);
        expect(review.keywords[2]).toMatch(/^skarga oddalona 2023-09-19/u);
    });
});
describe("odnawianie połączenia co 5 minut (user 2026-12-08)", () => {
    it("przerwane połączenie i zawieszenie to przebieg do ponowienia; zawieszony przebieg kończy się po limicie", async () => {
        const { interruptedRun, runAdapter, RUN_STALLED } = await import("./case-law-sync.js");
        const { CaseLawDatabase } = await import("./case-law-db.js");
        const os = await import("node:os");
        const fs = await import("node:fs");
        const path = await import("node:path");
        expect(interruptedRun("fetch failed (UND_ERR_SOCKET)")).toBe(true);
        expect(interruptedRun(RUN_STALLED)).toBe(true);
        expect(interruptedRun("RPO_LIST_EMPTY: strona listy")).toBe(false);
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-stall-")));
        const hung = { source: "TK", label: "test", progress: () => "", run: () => new Promise(() => undefined) };
        const run = await runAdapter(hung, db, (async () => new Response("")), 10, 0, () => new Date(), null, null, 50);
        expect(run.error).toMatch(/RUN_STALLED/u);
    });
});
