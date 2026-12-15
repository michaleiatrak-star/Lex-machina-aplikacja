import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { CBOSA_COPY, KIO_COPY, COPY_DISK_WAITING, remoteFile, COPY_FREE_BYTES, EUREKA_COPY, SP_COPY, copyProgress, spCourt, runCopy, warsawDay } from "./case-law-copies.js";
import { SyncContext, withCopy, spAdapter } from "./case-law-sync.js";
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-copy-")));
const now = () => new Date("2026-12-09T12:00:00Z");
const long = (text) => `${text} ${"uzasadnienie ".repeat(10)}`;
// Rows as the copies hold them (read 2026-12-09 from huggingface.co, texts shortened).
const SP_ROW = {
    judgment_id: "151500000001006_II_AKa_000072_1999_Uz_1999-05-13_001", docket_number: "II AKa 72/99", judgment_date: "1999-05-13T00:00:00",
    publication_date: "2013-03-21T01:01:01", judgment_type: "SENTENCE, REASON", court_name: "Sąd Apelacyjny w Katowicach", department_name: "II Wydział Karny",
    judges: ["Marek Michniewski", "Jan Dybek", "Barbara Suchowska"], keywords: ['"Ustawa Lutowa"'], legal_bases: ["art. 8 ustawy z 23.02.1991r."], thesis: null,
    full_text: long("Sygn. akt: II AKa 72/99 WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ Dnia 13 maja 1999 r.")
};
const NSA_ROW = {
    judgment_id: "/doc/6447E5BA57", docket_number: "II SA/Op 8/05", judgment_type: "Wyrok WSA w Opolu", finality: "orzeczenie prawomocne",
    judgment_date: "2005-10-12T22:00:00", court_name: "Wojewódzki Sąd Administracyjny w Opolu", judges: ["Grażyna Jeżewska", "Jerzy Krupiński", "Teresa Cisyk"],
    keywords: ["Policja"], extracted_legal_bases: [{ journal: "Dz.U. 2002 nr 7 poz. 58", article: "art. 67 ust. 2", law: "..." }], thesis: "Przepisy art. 32 ust. 1 i 2 ...",
    full_text: long("TEZY Przepisy art. 32 ust. 1 i 2 ustawy z dnia 23 maja 1991 r. o związkach zawodowych")
};
const EUREKA_ROW = {
    id_informacji: 612649, sygnatura: "0114-KDIP4-2.4012.597.2024.2.MC", tresc: long("**Interpretacja indywidualna – stanowisko prawidłowe**\n\nSzanowni Państwo,"),
    teza: "Brak prawa do obniżenia kwoty podatku należnego", data_wydania: "2024-11-12", kategoria_informacji: "Interpretacja indywidualna", status_informacji: "Aktualna", slowa_kluczowe: ["gmina"], komunikat_bip_opis: null
};
/** A copy served from memory: the HF listing and one file of the given rows (slices of COPY_SLICE). */
function copySource(groups) {
    const opened = [];
    const fetcher = async (url) => {
        if (/\/api\/datasets\/[^/]+\/[^/]+$/u.test(url))
            return Response.json({ sha: "abcdef0123456789" });
        if (url.includes("/tree/"))
            return Response.json([{ type: "file", path: "data/train_00.parquet" }, { type: "file", path: "data/README.md" }]);
        throw new Error(`unexpected ${url}`);
    };
    const rows = groups.flat();
    return { fetcher, opened, open: async (url) => { opened.push(url); return { rows: rows.length, read: async (from, to) => rows.slice(from, to) }; } };
}
const step = (db, fetcher, budget = 100, free = null) => {
    let spent = 0;
    return { db, fetcher, open: () => spent < budget, activity: () => undefined, spend: () => { spent += 1; }, freeBytes: () => free, slice: 1 };
};
describe("open copies of official bases (user 2026-12-09)", () => {
    it("the day is the court's day in Polish time (pl-nsa keeps local midnight in UTC)", () => {
        expect(warsawDay("2005-10-12T22:00:00")).toBe("2005-10-13");
        expect(warsawDay("1999-05-13T00:00:00")).toBe("1999-05-13");
        expect(warsawDay("2024-11-12")).toBe("2024-11-12");
        expect(warsawDay(null)).toBeNull();
    });
    it("each copy keeps the official identifier, card address and signature", () => {
        const sp = SP_COPY.record(SP_ROW, "hf:x");
        expect(sp.card).toMatchObject({ source: "SP", sourceId: SP_ROW.judgment_id, signatures: ["II AKa 72/99"], date: "1999-05-13", kind: "Wyrok", origin: "hf:x" });
        expect(sp.card.url).toBe(`https://orzeczenia.ms.gov.pl/details/$N/${SP_ROW.judgment_id}`);
        const nsa = CBOSA_COPY.record(NSA_ROW, "hf:x");
        expect(nsa.card).toMatchObject({ source: "CBOSA", sourceId: "6447E5BA57", date: "2005-10-13", kind: "Wyrok", url: "https://orzeczenia.nsa.gov.pl/doc/6447E5BA57" });
        expect(nsa.card.legalBases).toEqual(["Dz.U. 2002 nr 7 poz. 58 art. 67 ust. 2"]);
        const eureka = EUREKA_COPY.record(EUREKA_ROW, "hf:x");
        expect(eureka.card).toMatchObject({ source: "EUREKA", sourceId: "612649", signatures: ["0114-KDIP4-2.4012.597.2024.2.MC"], date: "2024-11-12" });
        expect(eureka.text).not.toContain("**");
        const listed = EUREKA_COPY.record({ ...EUREKA_ROW, teza: '["Dotyczy ustalenia, czy pożyczka korzysta ze zwolnienia z PCC."]', tresc: long("Interpretacja indywidualna\n==========\n\nSzanowny Panie,") }, "hf:x");
        expect(listed.card.summary).toBe("Dotyczy ustalenia, czy pożyczka korzysta ze zwolnienia z PCC.");
        expect(listed.text).not.toMatch(/===/u);
        // A row without the identifier or the signature cannot be matched with the source: not taken.
        expect(SP_COPY.record({ ...SP_ROW, docket_number: null }, "hf:x")).toBeNull();
        expect(CBOSA_COPY.record({ ...NSA_ROW, judgment_id: "hf-pl-nsa-35283-data_33" }, "hf:x")).toBeNull();
    });
    it("fills the database from the copy group by group, pinned to one revision, and goes on where it stopped", async () => {
        const db = database();
        const second = { ...SP_ROW, judgment_id: "151500000001006_II_AKa_000073_1999_Uz_1999-05-14_001", docket_number: "II AKa 73/99", judgment_date: "1999-05-14T00:00:00" };
        const { fetcher, open, opened } = copySource([[SP_ROW], [second]]);
        await runCopy(SP_COPY, step(db, fetcher, 1), open);
        expect(db.count("SP")).toBe(1);
        expect(opened[0]).toBe("https://huggingface.co/datasets/JuDDGES/pl-court-raw/resolve/abcdef0123456789/data/train_00.parquet");
        await runCopy(SP_COPY, step(db, fetcher), open);
        expect(db.count("SP")).toBe(2);
        expect(db.state("SP:COPY")).toMatchObject({ done: true, stored: 2 });
        // Held from the copy only: the source's own run still reads it.
        expect(db.has("SP", SP_ROW.judgment_id)).toBe(false);
        expect(db.copies("SP")).toBe(2);
        expect(db.bySignature("II AKa 72/99")[0].card.origin).toBe("hf:JuDDGES/pl-court-raw@abcdef012345");
        expect(copyProgress(db, "SP")).toMatch(/kopia JuDDGES\/pl-court-raw: wczytana, 2 dokumentów; do potwierdzenia w źródle 2/u);
    });
    it("the official read replaces the copy and counts where it differed; a copy never replaces the official text", async () => {
        const db = database();
        const { fetcher, open } = copySource([[SP_ROW]]);
        await runCopy(SP_COPY, step(db, fetcher), open);
        const ctx = new SyncContext(db, (async () => new Response("")), 10, 0, now);
        const { origin: _copy, ...official } = SP_COPY.record(SP_ROW, "x").card;
        ctx.store(official, long("Sygn. akt: II AKa 72/99 WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ Dnia 13 maja 1999 r. (tekst urzędowy różny)"));
        const held = db.bySignature("II AKa 72/99");
        expect(held).toHaveLength(1);
        expect(held[0].card.origin).toBeUndefined();
        expect(held[0].text).toContain("tekst urzędowy");
        expect(db.has("SP", SP_ROW.judgment_id)).toBe(true);
        const check = db.state("SP:COPY_CHECK");
        expect(check).toMatchObject({ checked: 1, same: 0, differed: 1 });
        expect(check.last[0].differs).toEqual(["text"]);
        // The copy read again (a new revision) does not overwrite what the source gave.
        db.saveState("SP:COPY", null);
        const again = copySource([[SP_ROW]]);
        await runCopy(SP_COPY, step(db, again.fetcher), again.open);
        expect(db.bySignature("II AKa 72/99")[0].text).toContain("tekst urzędowy");
    });
    it("the same text read from the source counts as confirmed", async () => {
        const db = database();
        const { fetcher, open } = copySource([[NSA_ROW]]);
        await runCopy(CBOSA_COPY, step(db, fetcher), open);
        const record = CBOSA_COPY.record(NSA_ROW, "x");
        const { origin: _origin, ...card } = record.card;
        new SyncContext(db, (async () => new Response("")), 10, 0, now).store(card, `  ${record.text.toUpperCase()}  `);
        expect(db.state("CBOSA:COPY_CHECK")).toMatchObject({ checked: 1, same: 1, differed: 0 });
        expect(db.copies("CBOSA")).toBe(0);
    });
    it("a copy does not take the place of a ruling held from another official base", async () => {
        const db = database();
        const { origin: _copy, ...card } = SP_COPY.record(SP_ROW, "x").card;
        db.upsert({ ...card, source: "SN", sourceId: "sn-1" }, SP_ROW.full_text.replace("Dnia", "\nDnia"), []);
        const { fetcher, open } = copySource([[SP_ROW]]);
        await runCopy(SP_COPY, step(db, fetcher), open);
        expect(db.count("SP")).toBe(0);
        expect(db.state("DUPLICATE_CHECK")).toMatchObject({ checked: 1, identical: 1, different: 0 });
    });
    it("one signature and date with another text is another ruling (I ACa 101/13 is used by every court of appeal)", async () => {
        const db = database();
        const { origin: _copy, ...card } = SP_COPY.record(SP_ROW, "x").card;
        db.upsert({ ...card, source: "SN", sourceId: "sn-1" }, long("Sygn. akt II AKa 72/99 POSTANOWIENIE Sąd Najwyższy w sprawie zupełnie innej oddala kasację"), []);
        const { fetcher, open } = copySource([[SP_ROW]]);
        await runCopy(SP_COPY, step(db, fetcher), open);
        expect(db.count("SP")).toBe(1);
        expect(db.state("DUPLICATE_CHECK")).toMatchObject({ checked: 1, different: 1 });
    });
    it("stops with a message when the disk of the database runs low; the source is read on", async () => {
        const db = database();
        const { fetcher, open, opened } = copySource([[SP_ROW]]);
        expect(await runCopy(SP_COPY, step(db, fetcher, 100, COPY_FREE_BYTES - 1), open)).toBe(COPY_DISK_WAITING);
        expect(opened).toHaveLength(0);
    });
    it("resetting a source clears its copy and comparison too (it is read again from the start)", async () => {
        const db = database();
        const { fetcher, open } = copySource([[SP_ROW]]);
        await runCopy(SP_COPY, step(db, fetcher), open);
        db.saveState("SP:COPY_CHECK", { checked: 1, same: 1, differed: 0, last: [] });
        db.resetSource("SP");
        expect(db.state("SP:COPY")).toBeNull();
        expect(db.state("SP:COPY_CHECK")).toBeNull();
    });
    it("only a run on the real network reads the copy (tests and imports never do)", async () => {
        const db = database();
        const ctx = new SyncContext(db, (async () => new Response('<div class="big_number">0</div>')), 1, 0, now);
        await withCopy(spAdapter).run(ctx).catch(() => undefined);
        expect(db.state("SP:COPY")).toBeNull();
    });
    it("separates the court's type from its seat glued by the SP copy", () => {
        expect(spCourt("Sąd Apelacyjnywe Wrocławiu")).toBe("Sąd Apelacyjny we Wrocławiu");
        expect(spCourt("Sąd Rejonowyw Golubiu-Dobrzyniu")).toBe("Sąd Rejonowy w Golubiu-Dobrzyniu");
        expect(spCourt("Sąd Okręgowy w Toruniu")).toBe("Sąd Okręgowy w Toruniu");
    });
});
describe("a copy's download: moving is not stalled (user 2026-12-09: plik 1/9, RUN_STALLED run after run)", () => {
    const ranged = (parts, gapMs) => async (_url, init) => {
        const range = new Headers(init?.headers).get("range") ?? "";
        if (range === "bytes=0-0")
            return new Response(new Uint8Array([0]), { status: 206, headers: { "content-range": "bytes 0-0/6" } });
        const signal = init?.signal;
        const body = new ReadableStream({
            async start(controller) {
                for (const part of parts) {
                    if (gapMs)
                        await new Promise((resolve) => setTimeout(resolve, gapMs));
                    if (signal?.aborted)
                        return controller.error(signal.reason);
                    controller.enqueue(part);
                }
                controller.close();
            }
        });
        return new Response(body, { status: 206 });
    };
    it("each part that arrives counts as activity; the bytes come whole", async () => {
        let reads = 0;
        const file = await remoteFile("https://huggingface.co/x.parquet", ranged([new Uint8Array([1, 2]), new Uint8Array([3, 4]), new Uint8Array([5, 6])], 0), () => (reads += 1));
        const data = new Uint8Array(await file.slice(0, 6));
        expect([...data]).toEqual([1, 2, 3, 4, 5, 6]);
        expect(reads).toBeGreaterThanOrEqual(3);
    });
    it("a connection dropped midway is asked again from the byte it reached (user 2026-12-14: COPY_IDLE)", async () => {
        const asked = [];
        const bytes = [10, 11, 12, 13, 14, 15];
        let first = true;
        const flaky = async (_url, init) => {
            const range = new Headers(init?.headers).get("range") ?? "";
            if (range === "bytes=0-0")
                return new Response(new Uint8Array([0]), { status: 206, headers: { "content-range": "bytes 0-0/6" } });
            asked.push(range);
            const [from, to] = range.replace("bytes=", "").split("-").map(Number);
            const drop = first;
            first = false;
            let sent = false;
            const body = new ReadableStream({
                pull(controller) {
                    if (!sent) {
                        sent = true;
                        controller.enqueue(new Uint8Array(bytes.slice(from, drop ? from + 2 : to + 1)));
                    }
                    else if (drop)
                        controller.error(new TypeError("terminated"));
                    else
                        controller.close();
                }
            }, { highWaterMark: 0 });
            return new Response(body, { status: 206 });
        };
        const file = await remoteFile("https://huggingface.co/x.parquet", flaky);
        expect([...new Uint8Array(await file.slice(0, 6))]).toEqual(bytes);
        expect(asked).toEqual(["bytes=0-5", "bytes=2-5"]);
    });
});
describe("the UZP copy: KIO rulings joined to the service's document number (attribution.jsonl)", () => {
    // Rows of PiotrSty/uzp-orzeczenia-pl (read 2026-12-09, texts shortened).
    const attribution = [
        { id: "uzp_orzeczenia_pl_1", doc_id: 1, kind: "KIO", doc_type: "wyrok", issued: "-", signature: "KIO 2650/15" },
        { id: "uzp_orzeczenia_pl_27", doc_id: 27, kind: "KIO", doc_type: "wyrok", issued: "11-02-2016", signature: "KIO 111/16" },
        { id: "uzp_orzeczenia_pl_7722", doc_id: 7722, kind: "SO", doc_type: "postanowienie", issued: "27-11-2013", signature: "II Ca 1/13" }
    ];
    const rows = [
        { id: "uzp_orzeczenia_pl_1", text: long("Sygn. akt: KIO 2650/15\nWYROK z dnia\n\n16 grudnia 2015 r.\nKrajowa Izba Odwoławcza") },
        { id: "uzp_orzeczenia_pl_27", text: long("Sygn. akt: KIO 111/16 WYROK z dnia 11 lutego 2016 r.") },
        { id: "uzp_orzeczenia_pl_7722", text: long("Sygn. akt II Ca 1/13 POSTANOWIENIE") },
        { id: "uzp_orzeczenia_pl_9", text: long("bez wpisu w attribution") }
    ];
    it("takes the KIO rows with the official number, signature and date; leaves the courts' rulings and rows without a record", async () => {
        const db = database();
        const { open } = copySource([rows]);
        const served = [];
        const base = copySource([rows]).fetcher;
        const fetcher = async (url, init) => {
            if (url.endsWith("/artifacts/attribution.jsonl")) {
                served.push(url);
                return new Response(attribution.map((row) => JSON.stringify(row)).join("\n") + "\n{broken");
            }
            return base(url, init);
        };
        await runCopy(KIO_COPY, step(db, fetcher), open);
        expect(served).toEqual(["https://huggingface.co/datasets/PiotrSty/uzp-orzeczenia-pl/resolve/abcdef0123456789/artifacts/attribution.jsonl"]);
        expect(db.count("KIO")).toBe(2);
        const first = db.bySignature("KIO 2650/15")[0].card;
        // The card has no date: the ruling's head gives it.
        expect(first).toMatchObject({ source: "KIO", date: "2015-12-16", kind: "wyrok", url: "https://orzeczenia.uzp.gov.pl/Home/Details/1" });
        expect(db.bySignature("KIO 111/16")[0].card).toMatchObject({ date: "2016-02-11", url: "https://orzeczenia.uzp.gov.pl/Home/Details/27" });
        expect(db.bySignature("II Ca 1/13")).toHaveLength(0);
        // Held from the copy only: the KIO source reads it again and replaces it.
        expect(db.has("KIO", "1")).toBe(false);
        expect(db.state("KIO:COPY")).toMatchObject({ stored: 2, skipped: 2 });
    });
});
describe("where a ruling held from a copy or from PrawMi is confirmed", () => {
    it("names the official base of its court and the tool that reads it", async () => {
        const { officialCheck } = await import("./case-law-search.js");
        expect(officialCheck({ source: "PRAWMI", signatures: ["II CSKP 89/26"] })).toMatchObject({ verifyWith: expect.stringMatching(/courtFamily=SN/u), officialSearch: expect.stringContaining("sn.pl") });
        expect(officialCheck({ source: "PRAWMI", signatures: ["II SA/Op 8/05"] }).verifyWith).toMatch(/cbosa_sprawdz_sygnature/u);
        expect(officialCheck({ source: "KIO", signatures: ["KIO 111/16"], origin: "hf:x" }).verifyWith).toMatch(/kio_sprawdz_sygnature/u);
        expect(officialCheck({ source: "EUREKA", signatures: ["0114-KDIP4-2.4012.597.2024.2.MC"], origin: "hf:x" }).verifyWith).toMatch(/eureka_sprawdz_sygnature/u);
    });
});
