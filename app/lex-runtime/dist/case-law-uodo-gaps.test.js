import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { runAdapter, uodoAdapter } from "./case-law-sync.js";
process.env.LEX_SYNC_RETRY_MS = "1";
const A = "urn:ndoc:gov:pl:uodo:2025:dkn_5131_1";
const B = "urn:ndoc:gov:pl:uodo:2025:dkn_5131_2";
const list = (urns) => urns.map((urn) => `<a href="/document/${urn}/content">x</a>`).join("");
const decision = (urn) => `<main>Warszawa, dnia 3 marca 2025 r. Decyzja ${urn} — treść decyzji Prezesa UODO, wystarczająco długa do zapisu.</main>`;
describe("UODO: luki po błędzie źródła (user 2026-12-04: 593 z 594)", () => {
    it("decyzja, której strona nie przyszła, jest pobierana w następnym przebiegu; co tydzień cała lista", async () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-uodo-")));
        let failA = true;
        const fetcher = async (url) => {
            const target = String(url);
            if (/search\?page=1$/u.test(target))
                return new Response(list([A, B]));
            if (/search\?page=/u.test(target))
                return new Response(list([]));
            if (target.includes(`${A}/content`))
                return failA ? new Response("err", { status: 500 }) : new Response(decision(A));
            if (target.includes(`${B}/content`))
                return new Response(decision(B));
            return new Response("{}", { headers: { "content-type": "application/json" } });
        };
        await runAdapter(uodoAdapter, db, fetcher, 100, 0, () => new Date("2026-12-01T10:00:00Z"));
        expect(db.has("UODO", B)).toBe(true);
        expect(db.has("UODO", A)).toBe(false);
        failA = false;
        await runAdapter(uodoAdapter, db, fetcher, 100, 0, () => new Date("2026-12-01T11:00:00Z"));
        expect(db.has("UODO", A)).toBe(true);
        expect(db.state("UODO")?.missed ?? []).toEqual([]);
        // A gap from before this fix (no "missed" entry): taken by the weekly sweep of the whole list.
        const C = "urn:ndoc:gov:pl:uodo:2019:zszzs_421_9";
        const later = async (url) => {
            const target = String(url);
            if (/search\?page=1$/u.test(target))
                return new Response(list([A, B]));
            if (/search\?page=2$/u.test(target))
                return new Response(list([C]));
            if (/search\?page=/u.test(target))
                return new Response(list([]));
            if (target.includes("/content"))
                return new Response(decision(target));
            return new Response("{}", { headers: { "content-type": "application/json" } });
        };
        await runAdapter(uodoAdapter, db, later, 100, 0, () => new Date("2026-12-01T12:00:00Z"));
        expect(db.has("UODO", C)).toBe(false);
        await runAdapter(uodoAdapter, db, later, 100, 0, () => new Date("2026-12-09T12:00:00Z"));
        expect(db.has("UODO", C)).toBe(true);
    });
    it("nowe decyzje po dacie publikacji z API portalu, nie tylko z pierwszej strony listy", async () => {
        const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-uodo-")));
        db.saveState("UODO", { phase: "INCREMENTAL", page: 1, since: "2026-12-01T00:00:00Z" });
        const D = "urn:ndoc:gov:pl:uodo:2022:dkn_5131_15";
        const asked = [];
        const fetcher = async (url) => {
            const target = String(url);
            asked.push(target);
            if (target.includes("/api/documents/search/PublicDocument/,/date_publication:ge:2026-11-17")) {
                return new Response(JSON.stringify([{ refid: D, kind: "decision" }, { refid: "urn:ndoc:court:pl:sa:2019:ii_sa-wa_1030", kind: "Wyrok" }]), { headers: { "content-type": "application/json" } });
            }
            if (target.includes(`${D}/content`))
                return new Response(decision(D));
            if (/search\?page=/u.test(target))
                throw new Error("the list is not read when the API answers");
            return new Response("{}", { headers: { "content-type": "application/json" } });
        };
        const run = await runAdapter(uodoAdapter, db, fetcher, 100, 0, () => new Date("2026-12-04T12:00:00Z"));
        expect(run.error).toBeUndefined();
        expect(db.has("UODO", D)).toBe(true);
        expect(asked.some((url) => url.includes("ii_sa-wa_1030"))).toBe(false);
    });
});
