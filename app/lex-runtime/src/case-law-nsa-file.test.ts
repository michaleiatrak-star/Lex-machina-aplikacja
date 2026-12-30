import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { nextNsaFile, nsaFiles, nsaProgress, nsaRuling, nsaState, runNsaFile } from "./case-law-nsa-file.js";
import { cbosaAdapter, SyncContext, withNsaFile, type SyncFetch } from "./case-law-sync.js";

const now = () => new Date("2026-12-26T12:00:00Z");
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-nsa-")));
const ENOUGH = () => 100 * 1024 ** 3;

// Rows in the shape of the file of 2026-12-23 (texts invented).
const matter = (sprawa: string, sygnatura: string, more: Record<string, string> = {}) => ({
  sprawa, sygnatura, sad: "Naczelny Sąd Administracyjny", data_wplywu: "2005-05-10", symbole: "6110 Podatek od towarów i usług", przedmioty: "Podatek od towarów i usług",
  rodzaj_organu: "Dyrektor Izby Skarbowej", sygn_powiazane: "", ...more
});
const reasoning = (what: string) => Array.from({ length: 40 }, (_, index) => `Sąd rozważył zarzut numer ${index + 1} w sprawie ${what} i uznał go za nietrafny.`).join("~");
const ruling = (sprawa: string, number: string, more: Record<string, unknown> = {}, sections: Record<string, string> = {}) => ({
  id: `orzeczenie:${sprawa}-${number}`,
  sections: { sentencja: "Naczelny Sąd Administracyjny po rozpoznaniu skargi kasacyjnej od wyroku z dnia 14 stycznia 2005 r. I SA/Ka 1748/03~oddala skargę kasacyjną.", tezy: "", uzasadnienie: reasoning(sprawa), odrebne: "", ...sections },
  metadata: {
    numer: `${sprawa}-${number}`, sprawa, data_orzeczenia: "2005-11-28", rodzaj_orzeczenia: "Wyrok", sad: "Naczelny Sąd Administracyjny",
    sedziowie: "Jan Przykład /sprawozdawca/~Anna Wzór /przewodniczący/", tresc_wyniku: "Oddalono skargę kasacyjną", hasla: "Podatek od towarów i usług",
    przepisy: "Dz.U. 1993 nr 11 poz. 50^art. 4 pkt 10^Ustawa z dnia 8 stycznia 1993 r. o podatku od towarów i usług.", publikacje: "", glosy: "", paragraph_separator: "~", ...more
  }
});

function tgz(parts: unknown[][]): Buffer {
  const blocks = parts.flatMap((rows, index) => {
    const body = gzipSync(rows.map((row) => JSON.stringify(row)).join("\n"));
    const head = Buffer.alloc(512);
    head.write(`./2026-12-23/00000000/data-${String(index).padStart(8, "0")}.jsonl.gz`);
    head.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
    head.write("0", 156);
    return [head, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

/** The file service: its listing and byte ranges. */
function service(files: Record<string, Buffer>, cut: () => number | null = () => null): { fetcher: SyncFetch; ranges: string[] } {
  const ranges: string[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    if (url === "https://baza-orzeczenia.nsa.gov.pl/") {
      return new Response(Object.entries(files).map(([name, body]) => `<a href="${encodeURIComponent(name)}">${name}</a>    23-Dec-2026 17:58     ${body.length}`).join("\n"));
    }
    const body = files[decodeURIComponent(new URL(url).pathname.slice(1))]!;
    const range = new Headers(init?.headers).get("range")!;
    ranges.push(range);
    const from = Number(/^bytes=(\d+)-$/u.exec(range)![1]);
    const to = body.length - 1;
    const end = cut();
    const stream = new ReadableStream({
      start(controller) {
        for (let at = from; at < (end ?? body.length); at += 1_000) controller.enqueue(new Uint8Array(body.subarray(at, Math.min(at + 1_000, end ?? body.length))));
        if (end === null) controller.close();
        else setTimeout(() => controller.error(new TypeError("terminated", { cause: { code: "UND_ERR_SOCKET" } })), 5);
      }
    });
    return new Response(stream, { status: 206, headers: { "content-range": `bytes ${from}-${to}/${body.length}`, etag: '"a"' } });
  }) as SyncFetch;
  return { fetcher, ranges };
}
const context = (db: CaseLawDatabase, fetcher: SyncFetch, budget = 1_000) => new SyncContext(db, fetcher, budget, 0, now);
const page = (db: CaseLawDatabase, id: string, signature: string, text: string, keywords: string[] = []) =>
  db.upsert({ source: "CBOSA", sourceId: id, court: "Naczelny Sąd Administracyjny", courtType: "ADMINISTRATIVE", division: null, signatures: [signature], date: "2005-11-28", kind: "Wyrok", judges: [], keywords, legalBases: [], summary: null, url: `https://orzeczenia.nsa.gov.pl/doc/${id}`, modified: null }, text, []);
const FULL = "2026-12-23_pełna_baza.tgz";

describe("the administrative courts' base from NSA's own file", () => {
  it("replaces the rulings held before, each with its page's address, and then reads only the additions", async () => {
    const db = database();
    page(db, "6447E5BA57", "I FSK 1/05", `Strona CBOSA\nUZASADNIENIE\n${reasoning("nsa1").replace(/~/gu, " ")}`, ["orzeczenie prawomocne"]);
    // Held before, not in the file any more.
    for (let index = 0; index < 1; index += 1) page(db, `AAAAAA000${index}`, "I FSK 999/05", "Orzeczenie wycofane z bazy. ".repeat(10));
    const rows = Array.from({ length: 12 }, (_, index) => [matter(`nsa${index + 1}`, `I FSK ${index + 1}/05`), ruling(`nsa${index + 1}`, "10")] as const);
    for (const [, item] of rows.slice(1)) page(db, `BBBBBB${String(rows.findIndex((row) => row[1] === item)).padStart(4, "0")}`, `I FSK ${rows.findIndex((row) => row[1] === item) + 1}/05`, reasoning(item.metadata.sprawa).replace(/~/gu, "\n"));
    // The rulings come before their cases.
    const files: Record<string, Buffer> = { [FULL]: tgz([rows.map((row) => row[1]), rows.map((row) => row[0])]) };
    expect(await runNsaFile(context(db, service(files).fetcher), ENOUGH)).toBe(true);
    expect(db.count("CBOSA")).toBe(12);
    const [first] = db.bySignature("I FSK 1/05");
    expect(first!.card).toMatchObject({ sourceId: "nsa1-10", url: "https://orzeczenia.nsa.gov.pl/doc/6447E5BA57", date: "2005-11-28", kind: "Wyrok", judges: ["Jan Przykład", "Anna Wzór"] });
    expect(first!.card.keywords).toContain("orzeczenie prawomocne");
    expect(first!.card.origin).toBeUndefined();
    expect(db.bySignature("I FSK 999/05")).toEqual([]);
    expect(nsaProgress(db)).toMatch(/pobrane w całości \(stan pliku NSA: 2026-12-23, pobrano 2026-12-26\).*Centralna Baza Orzeczeń Sądów Administracyjnych/u);
    expect(fs.existsSync(path.join(db.directory, "nsa", "baza.tgz"))).toBe(false);

    // The weekly addition: a new ruling in a case of the full file.
    files["2026-12-30_przyrost.tgz"] = tgz([[ruling("nsa1", "11", { rodzaj_orzeczenia: "Postanowienie", data_orzeczenia: "2026-12-28" })]]);
    const second = service(files);
    expect(await runNsaFile(context(db, second.fetcher), ENOUGH)).toBe(true);
    expect(second.ranges).toEqual(["bytes=0-"]);
    expect(db.count("CBOSA")).toBe(13);
    expect(nsaState(db)?.through).toBe("2026-12-30");
    const idle = service(files);
    expect(await runNsaFile(context(db, idle.fetcher), ENOUGH)).toBe(true);
    expect(idle.ranges).toEqual([]);
  });

  it("goes on where a stopped run ended", async () => {
    const db = database();
    const parts = Array.from({ length: 25 }, (_, index) => (index % 2 ? [matter(`nsa${index}`, `I FSK ${index}/05`)] : [ruling(`nsa${index + 1}`, "1")]));
    const { fetcher } = service({ [FULL]: tgz(parts) });
    for (let run = 0; run < 30 && !nsaState(db)?.through; run += 1) await runNsaFile(context(db, fetcher, 2), ENOUGH);
    expect(nsaState(db)?.through).toBe("2026-12-23");
    expect(db.count("CBOSA")).toBe(12);
  });

  it("takes up a broken stream, waits an hour after three that bring nothing, and stops when asked", async () => {
    const db = database();
    const file = tgz([Array.from({ length: 40 }, (_, index) => ruling(`nsa${index}`, "1", {}, { uzasadnienie: Array.from({ length: 60 }, (_, line) => `Zdanie ${line * 7919 + index} o ${(line * 104729 + index * 31) % 99991}.`).join("~") })), Array.from({ length: 40 }, (_, index) => matter(`nsa${index}`, `I FSK ${index + 1}/05`))]);
    expect(file.length).toBeGreaterThan(8_000);
    let end: number | null = 5_000;
    const source = service({ [FULL]: file }, () => end);
    await expect(runNsaFile(context(db, source.fetcher), ENOUGH)).rejects.toThrow(/terminated/u);
    // The bytes that came were followed by a second stream in the same run; it brought nothing.
    expect(source.ranges).toEqual(["bytes=0-", "bytes=5000-"]);
    expect(nsaState(db)).toMatchObject({ bytes: 5_000, step: "DOWNLOAD", idle: 1 });
    expect(nsaProgress(db)).toMatch(/pobrano 0,00 z 0,\d+ GB \(\d+%\), ostatni przyrost 2026-12-26 \d\d:\d\d; połączenie przerwane .*\(terminated \(UND_ERR_SOCKET\)\), pobieranie wznawia się od tego miejsca/u);
    for (let run = 0; run < 2; run += 1) await expect(runNsaFile(context(db, source.fetcher), ENOUGH)).rejects.toThrow(/terminated/u);
    expect(nsaState(db)?.retryAt).toBe("2026-12-26T13:00:00.000Z");
    const asked = source.ranges.length;
    expect(await runNsaFile(context(db, source.fetcher), ENOUGH)).toBe(false);
    expect(source.ranges).toHaveLength(asked);
    end = null;
    const later = () => new Date("2026-12-28T12:00:00Z");
    const stopped = new SyncContext(db, source.fetcher, 1_000, 0, later);
    stopped.wanted = () => false;
    await runNsaFile(stopped, ENOUGH);
    expect(nsaState(db)).toMatchObject({ bytes: 5_000, step: "DOWNLOAD" });
    await runNsaFile(new SyncContext(db, source.fetcher, 1_000, 0, later), ENOUGH);
    expect(source.ranges.at(-1)).toBe("bytes=5000-");
    expect(db.count("CBOSA")).toBe(40);
  });

  it("reads the new rulings from the pages while the first file cannot be downloaded", async () => {
    let asked = 0;
    const adapter = withNsaFile({ ...cbosaAdapter, run: async () => { asked += 1; } }, ENOUGH);
    const ctx = context(database(), (async (url: string) => (url.endsWith(".tgz") ? new Response("", { status: 500 }) : new Response(`<a href="${encodeURIComponent(FULL)}">${FULL}</a>    23-Dec-2026 17:58     1000`))) as SyncFetch);
    ctx.live = true;
    // The first failures are tried again within minutes, without hours of pages in between.
    for (let run = 0; run < 3; run += 1) await expect(adapter.run(ctx)).rejects.toThrow(/HTTP_500/u);
    expect(asked).toBe(0);
    await adapter.run(ctx);
    expect(asked).toBe(1);
    // The pages are read until the next try of the file, not for as long as they last.
    expect(ctx.until).toBe(Date.parse(nsaState(ctx.db)!.retryAt!));
    expect(ctx.open).toBe(true);
    ctx.until = now().getTime();
    expect(ctx.open).toBe(false);
    expect(ctx.turnOver).toBe(true);
  });

  it("comes to the end in one run over a connection that breaks again and again", async () => {
    process.env.LEX_SYNC_RETRY_MS = "1";
    try {
      const db = database();
      const file = tgz([Array.from({ length: 40 }, (_, index) => ruling(`nsa${index}`, "1", {}, { uzasadnienie: Array.from({ length: 60 }, (_, line) => `Zdanie ${line * 7919 + index} o ${(line * 104729 + index * 31) % 99991}.`).join("~") })), Array.from({ length: 40 }, (_, index) => matter(`nsa${index}`, `I FSK ${index + 1}/05`))]);
      let end = 0;
      const source = service({ [FULL]: file }, () => ((end += 3_000) < file.length ? end : null));
      await runNsaFile(context(db, source.fetcher), ENOUGH);
      expect(source.ranges.length).toBeGreaterThan(3);
      expect(db.count("CBOSA")).toBe(40);
    } finally {
      delete process.env.LEX_SYNC_RETRY_MS;
    }
  });

  it("keeps the base when the file holds too little of it", async () => {
    const db = database();
    for (let index = 0; index < 5; index += 1) page(db, `CCCCCC000${index}`, `II OSK ${index}/20`, "Wyrok wczytany wcześniej ze strony. ".repeat(10));
    await runNsaFile(context(db, service({ [FULL]: tgz([[matter("nsa1", "I FSK 1/05")], [ruling("nsa1", "1")]]) }).fetcher), ENOUGH);
    expect(db.count("CBOSA")).toBe(6);
    expect(nsaProgress(db)).toContain("pozostawiono 5 wcześniejszych orzeczeń");
  });

  it("does not take the page of another order of the same case and day", async () => {
    const db = database();
    page(db, "6447E5BA57", "I FSK 1/05", "Zupełnie inne rozstrzygnięcie w tej samej sprawie. ".repeat(20));
    await runNsaFile(context(db, service({ [FULL]: tgz([[matter("nsa1", "I FSK 1/05")], [ruling("nsa1", "1")]]) }).fetcher), ENOUGH);
    expect(db.bySignature("I FSK 1/05").find((item) => item.card.sourceId === "nsa1-1")!.card.url).toBe("https://orzeczenia.nsa.gov.pl/cbo/query");
  });

  it("leaves the reading of pages in place without room for the file or without the service", async () => {
    const { fetcher } = service({ [FULL]: tgz([[matter("nsa1", "I FSK 1/05")]]) });
    expect(await runNsaFile(context(database(), fetcher), () => 1024 ** 3)).toBe(false);
    expect(await runNsaFile(context(database(), (async () => { throw new Error("HTTP_500"); }) as SyncFetch), ENOUGH)).toBe(false);
    // A run that is not on the real network reads the pages as before.
    let asked = 0;
    const adapter = withNsaFile({ ...cbosaAdapter, run: async () => { asked += 1; } });
    await adapter.run(context(database(), fetcher));
    expect(asked).toBe(1);
  });

  it("reads the listing and chooses the next file", () => {
    const listing = '<a href="../">../</a>\n<a href="2026-12-23_pe%C5%82na_baza.tgz">2026-12-23_pełna_baza.tgz</a>                          23-Dec-2026 17:58          9139929521\n';
    expect(nsaFiles(listing)).toEqual([{ name: FULL, size: 9139929521, date: "2026-12-23", full: true }]);
    const file = (date: string, full = false) => ({ name: date, size: 1, date, full });
    const files = [file("2026-12-23", true), file("2026-12-30"), file("2027-01-06"), file("2027-01-23", true), file("2027-01-30")];
    expect(nextNsaFile(files, null)?.date).toBe("2027-01-23");
    expect(nextNsaFile(files, "2026-12-23")?.date).toBe("2026-12-30");
    // Off for months: the additions in between are gone.
    expect(nextNsaFile(files, "2026-10-01")).toMatchObject({ date: "2027-01-23", full: true });
    expect(nextNsaFile(files, "2027-01-30")).toBeNull();
  });

  it("lays the text out so that the judgment under appeal and the outcome are found", () => {
    const { card, text } = nsaRuling(ruling("nsa1", "1"), matter("nsa1", "I FSK 1/05", { sygn_powiazane: "I SA/Ka 1748/03" }));
    expect(text).toMatch(/^I FSK 1\/05 - Wyrok Naczelny Sąd Administracyjny z 2005-11-28\n\nSENTENCJA\n/u);
    expect(text!.indexOf("od wyroku")).toBeLessThan(text!.indexOf("I SA/Ka 1748/03"));
    expect(text).toContain("Sygn. powiązane: I SA/Ka 1748/03");
    expect(card.legalBases).toEqual(["Dz.U. 1993 nr 11 poz. 50 art. 4 pkt 10"]);
  });
});
