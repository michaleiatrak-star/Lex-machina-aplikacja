import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { DISCIPLINARY_SEEDS, disciplinaryAdapter, kioAdapter, runAdapter, runErrorText, spAdapter, transientNetworkError } from "./case-law-sync.js";
process.env.LEX_SYNC_RETRY_MS = "1";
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
        expect(transientNetworkError(netError("ECONNRESET"))).toBe(true);
        expect(transientNetworkError(new Error("HTTP_404 x"))).toBe(false);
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
describe("Portal Orzeczeń SP: the picture-code page is not an empty year (live check 2026-12-02)", () => {
    const captcha = `<html>${"<p>menu</p>".repeat(300)}Liczba dokumentów w bazie: 462 032 Wykryliśmy zbyt dużą liczbę zapytań pochodzących z tego adresu, proszę wprowadzić kod z obrazka.</html>`;
    it("ends the run on the picture code and keeps the day", async () => {
        const db = database();
        db.saveState("SP", { phase: "FULL", day: "2020-01-01", page: 1, since: null, v: 2 });
        const run = await runAdapter(spAdapter, db, async () => new Response(captcha), 5, 0, now);
        expect(run.error).toMatch(/SP_CAPTCHA/u);
        expect(db.state("SP")?.day).toBe("2020-01-01");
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
});
