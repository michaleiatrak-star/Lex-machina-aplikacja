import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { DISCIPLINARY_SEEDS, disciplinaryAdapter, runAdapter, runErrorText, spAdapter, transientNetworkError } from "./case-law-sync.js";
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
        db.saveState("SP", { phase: "FULL", day: "2024-01-01", page: 1, since: null });
        const run = await runAdapter(spAdapter, db, async () => new Response(""), 5, 0, now);
        expect(run.error).toMatch(/SP_PAGE_EMPTY/u);
        expect(db.state("SP")?.day).toBe("2024-01-01");
    });
});
