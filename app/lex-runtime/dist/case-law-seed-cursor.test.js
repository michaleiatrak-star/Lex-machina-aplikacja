import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { runAdapter, ukeAdapter, UKE_SEEDS } from "./case-law-sync.js";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original()), openCheckBrowser: async () => null }));
// Part 1 of UKE: a start page linking 6 listing pages, each with 2 decisions.
const start = UKE_SEEDS[0].start;
const listing = (n) => `${start}${n},strona.html`;
const page = (body) => new Response(`<html><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });
const site = (requested) => async (input) => {
    const url = String(input);
    requested.push(url);
    if (url === start)
        return page(Array.from({ length: 6 }, (_, i) => `<a href="${listing(i + 1)}">strona ${i + 1}</a>`).join(""));
    const n = /(\d+),strona\.html$/u.exec(url)?.[1];
    if (n)
        return page([1, 2].map((k) => `<a href="https://bip.uke.gov.pl/download/decyzja-${n}-${k}.pdf">Decyzja Prezesa UKE nr ${n}/${k} z dnia 1 marca 2026</a>`).join(""));
    if (url.startsWith(start))
        return page("");
    if (/\/download\//u.test(url))
        return new Response("Decyzja Prezesa Urzędu Komunikacji Elektronicznej z dnia 1 marca 2026 r.", { headers: { "content-type": "text/plain" } });
    return page("");
};
describe("seeded crawl resumes inside a part", () => {
    it("a run cut by the budget continues at the page it stopped, not at the part's first page", async () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-seed-cursor-")));
        const now = () => new Date("2026-12-18T12:00:00Z");
        const first = [];
        await runAdapter(ukeAdapter, db, site(first), 6, 0, now);
        const held = db.count("UKE");
        expect(held).toBeGreaterThan(0);
        const second = [];
        await runAdapter(ukeAdapter, db, site(second), 6, 0, now);
        // The second run does not read the start page again and adds documents.
        expect(second[0]).not.toBe(start);
        expect(db.count("UKE")).toBeGreaterThan(held);
        // Enough runs finish part 1 and move to part 2.
        for (let i = 0; i < 6 && /część 1 z/u.test(ukeAdapter.progress(db)); i++)
            await runAdapter(ukeAdapter, db, site([]), 6, 0, now);
        expect(ukeAdapter.progress(db)).toMatch(/część [2-9]\d* z/u);
        expect(db.count("UKE")).toBe(12);
    });
});
