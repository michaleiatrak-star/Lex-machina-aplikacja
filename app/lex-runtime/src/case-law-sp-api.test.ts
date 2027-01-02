import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { spApiCard, spApiList, spApiText, SP_API_HOST } from "./case-law-sp-api.js";
import { GAP_PROBES, runAdapter, spAdapter, SyncContext, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const now = () => new Date("2027-01-01T12:00:00Z");
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-sp-api-")));
type Row = { id: string; signature: string; published: string; updated: string };
const row = (item: Row) => `<judgement><id>${item.id}</id><signature>${item.signature}</signature><date>2026-12-01 01:00:00.0 CET</date><publicationDate>${item.published} 17:40:30.0 CET</publicationDate><lastUpdate>${item.updated} 11:56:05.0 CET</lastUpdate><courtId>15251000</courtId><type>SENTENCE, REASON</type></judgement>`;
const ruling = (text: string) => `<?xml version='1.0'?>\n<xPart xLang="PL">\n  <xName>Wyrok</xName>\n  <xBlock>\n    <xText>Sygn. akt III Ca 1/26</xText>\n<xUnit><xName xSffx=")">II</xName>\n<xText>${text} <xAnon>A. B.</xAnon> na rzecz powoda</xText></xUnit></xBlock></xPart>`;

/** The interface over the given rulings; `asked` collects what the run read. */
const service = (rows: () => Row[], asked: string[], text = () => "zasądza od") => (async (url: string) => {
  asked.push(url);
  const target = new URL(url);
  const query = target.searchParams;
  if (target.host !== SP_API_HOST) return new Response("", { status: 503 });
  if (target.pathname.endsWith("/content")) return new Response(ruling(text()));
  if (target.pathname.endsWith("/details")) return new Response("<judgement><judge>Jan Test</judge><themePhrase>Zadatek</themePhrase><legalBasis>art. 394 k.c.</legalBasis></judgement>");
  const by = query.has("publicationDateFrom") ? "published" : query.has("lastUpdateFrom") ? "updated" : null;
  const name = by === "published" ? "publicationDate" : "lastUpdate";
  const hits = by ? rows().filter((item) => item[by] >= query.get(`${name}From`)! && item[by] < query.get(`${name}To`)!) : rows();
  const from = Number(query.get("offset"));
  const page = hits.slice(from, from + Number(query.get("limit")));
  return new Response(`<?xml version="1.0"?><judgements total="${hits.length}" results="${page.length}">${page.map(row).join("")}</judgements>`);
}) as SyncFetch;
const id = (n: number) => `152510000001503_III_Ca_${String(n).padStart(6, "0")}_2026_Uz_2026-12-01_001`;
const texts = (asked: string[]) => asked.filter((url) => url.includes("/content"));

describe("common courts: the portal's official interface first (user 2027-01-01)", () => {
  it("reads the list, the text and the record", () => {
    const { total, items } = spApiList(`<judgements total="1 ">${row({ id: id(1), signature: "III Ca 1/26", published: "2026-12-20", updated: "2026-12-21" })}</judgements>`.replace("1 ", "1"));
    expect(total).toBe(1);
    const card = spApiCard(items[0]!, "<judge>Jan Test</judge><thesis>Teza &amp; uwaga</thesis>", null);
    expect(card).toMatchObject({ court: "Sąd Okręgowy w Łodzi", signatures: ["III Ca 1/26"], date: "2026-12-01", kind: "Wyrok", modified: "2026-12-21", judges: ["Jan Test"], summary: "Teza & uwaga", url: `https://orzeczenia.ms.gov.pl/details/$N/${id(1)}` });
    expect(spApiText(ruling("zasądza od"))).toBe("Sygn. akt III Ca 1/26\nII) zasądza od A. B. na rzecz powoda");
  });

  it("names a court missing from the list by the head of its own ruling, not by the lower court", () => {
    const item = { id: "199999990000503_I_C_000001_2026_Uz_2026-12-01_001", signature: "I C 1/26", date: null, published: null, updated: null, court: "", form: null };
    expect(spApiCard(item, null, "Sygn. akt I C 1/26\nDnia 1 grudnia 2026 r.\nSąd Rejonowy w Nowym Mieście I Wydział Cywilny\napelacja od wyroku Sądu Rejonowego w Kutnie").court).toBe("Sąd Rejonowy w Nowym Mieście");
  });

  it("an answer without the list is an error, not an empty base", async () => {
    const db = database();
    const run = await runAdapter(spAdapter, db, (async () => new Response("<html>Przerwa techniczna</html>")) as SyncFetch, 50, 0, now);
    expect(run.error).toMatch(/SP_API_SCHEMA_DRIFT/u);
    expect(spAdapter.progress(db)).not.toMatch(/pobrane w całości/u);
  });

  it("after the open copy reads only the new and the corrected rulings, and the next run nothing twice", async () => {
    const db = database();
    const copied = { source: "SP" as const, court: "Sąd Okręgowy w Łodzi", courtType: "COMMON", division: null, date: "2020-01-02", kind: "Wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, origin: "hf:x@1" };
    db.upsert({ ...copied, sourceId: id(1), signatures: ["III Ca 1/20"], modified: "2020-02-01" }, "Tekst kopii orzeczenia. ".repeat(20), []);
    db.upsert({ ...copied, sourceId: id(2), signatures: ["III Ca 2/20"], modified: "2020-02-01" }, "Tekst kopii orzeczenia. ".repeat(20), []);
    db.saveState("SP:COPY", { revision: "x", files: ["a"], file: 1, row: 0, stored: 2, done: true });
    const rows: Row[] = [
      { id: id(1), signature: "III Ca 1/20", published: "2020-02-01", updated: "2020-02-01" },
      { id: id(2), signature: "III Ca 2/20", published: "2020-02-01", updated: "2026-05-05" },
      { id: id(3), signature: "III Ca 3/26", published: "2026-12-20", updated: "2026-12-10" }
    ];
    const asked: string[] = [];
    let run = await runAdapter(spAdapter, db, service(() => rows, asked), 2_000, 0, now);
    expect(run.error).toBeUndefined();
    expect(texts(asked).map((url) => new URL(url).searchParams.get("id"))).toEqual([id(3), id(2)]);
    expect(db.cardOf("SP", id(2))).toMatchObject({ modified: "2026-05-05", keywords: ["Zadatek"] });
    expect(db.cardOf("SP", id(2))?.origin).toBeUndefined();
    expect(spAdapter.progress(db)).toMatch(/pobrane w całości/u);
    asked.length = 0;
    rows.push({ id: id(4), signature: "III Ca 4/26", published: "2027-01-01", updated: "2026-12-31" });
    run = await runAdapter(spAdapter, db, service(() => rows, asked), 2_000, 0, now);
    expect(texts(asked)).toHaveLength(1);
    expect(asked.length).toBeLessThan(6);
  });

  it("an interrupted run goes on from its window", async () => {
    const db = database();
    db.saveState("SP:API", { published: { day: "2026-12-15", offset: 0 }, updated: { day: "2026-12-15", offset: 0 }, doneAt: null });
    const rows = Array.from({ length: 6 }, (_, n) => ({ id: id(n + 1), signature: `III Ca ${n + 1}/26`, published: "2026-12-20", updated: "2026-12-20" }));
    const asked: string[] = [];
    await runAdapter(spAdapter, db, service(() => rows, asked), 6, 0, now);
    expect(db.count("SP")).toBeLessThan(6);
    for (let round = 0; round < 4; round += 1) await runAdapter(spAdapter, db, service(() => rows, asked), 12, 0, now);
    expect(db.count("SP")).toBe(6);
    expect(texts(asked)).toHaveLength(6);
  });

  it("misses no ruling when the interface changes their order between two pages", async () => {
    const rows = Array.from({ length: 900 }, (_, n) => ({ id: id(n + 1), signature: `III Ca ${n + 1}/26`, published: `2026-12-${15 + (n % 6)}`, updated: "2026-12-20" }));
    let turn = 0;
    const shuffled = () => (turn += 1, rows.map((item, n) => ({ item, at: (n * 7919 + turn * 104_729) % 1_009 })).sort((a, b) => a.at - b.at).map(({ item }) => item));
    const db = database();
    db.saveState("SP:API", { published: { day: "2026-12-15", offset: 0 }, updated: { day: "2026-12-28", offset: 0 }, doneAt: null });
    await runAdapter(spAdapter, db, service(shuffled, []), 5_000, 0, now);
    expect(db.count("SP")).toBe(900);
  });

  it("the portal's pages are read only after three runs without an answer", async () => {
    const db = database();
    const asked: string[] = [];
    const down = (async (url: string) => { asked.push(new URL(url).host); return new URL(url).host === SP_API_HOST ? new Response("", { status: 500 }) : new Response('<i class="big_number">0</i>'); }) as SyncFetch;
    for (const expected of [false, false, true]) {
      await runAdapter(spAdapter, db, down, 30, 0, now);
      expect(asked.includes("orzeczenia.ms.gov.pl")).toBe(expected);
    }
    await runAdapter(spAdapter, db, service(() => [], []), 2_000, 0, now);
    expect(db.state("SP:APIFAIL")).toBeNull();
  });

  it("the count of the base comes from the interface", async () => {
    const ctx = new SyncContext(database(), service(() => [{ id: id(1), signature: "III Ca 1/26", published: "2026-12-20", updated: "2026-12-20" }], []), 50, 0, now);
    expect(await GAP_PROBES.SP!.count(ctx, { key: "2026", from: "2026-01-01", to: "2026-12-31", level: "YEAR" })).toBe(1);
  });
});
