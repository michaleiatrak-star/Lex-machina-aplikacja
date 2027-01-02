import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { RIO_CITY_SEEDS } from "./case-law-rio-seeds.js";
import { lettersLost, repairEncoding } from "./case-law-text-repair.js";
import { authoritySignature, pageContentText, pagesWithoutText, rioAdapter, RPO_HOST, rpoAdapter, rpoLetterMissing, rulingDate, runAdapter, sejmAdapter, SyncContext, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const now = () => new Date("2027-01-01T12:00:00Z");
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-page-")));
const ruling = "Orzeczenie łączne. Sąd Dyscyplinarny po rozpoznaniu sprawy orzeka karę nagany. ".repeat(12);
/** A Word file with this body: a ZIP of one stored entry. */
const wordFile = (xml: string, entryName = "word/document.xml"): Buffer => {
  const name = Buffer.from(entryName);
  const data = Buffer.from(xml);
  const sizes = Buffer.alloc(12);
  sizes.writeUInt32LE(crc32(data), 0);
  sizes.writeUInt32LE(data.length, 4);
  sizes.writeUInt32LE(data.length, 8);
  const local = Buffer.concat([Buffer.from("504b0304140000000000" + "00000000", "hex"), sizes, Buffer.from([name.length, 0, 0, 0]), name, data]);
  const entry = Buffer.concat([Buffer.from("504b01021400140000000000" + "00000000", "hex"), sizes, Buffer.from([name.length, 0]), Buffer.alloc(16), name]);
  const end = Buffer.alloc(22);
  end.write("PK\u0005\u0006", 0, "latin1");
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(entry.length, 12);
  end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, entry, end]);
};
const card = (n: number) => `<article class="card">Orzeczenia Posted on ${n} października 2026 Czytaj więcej</article>`;

describe("a document's whole text, not a part of its page (user 2027-01-01)", () => {
  it("a ruling outside any article is not replaced by the card of another one", () => {
    const text = pageContentText(`<html><nav>Menu</nav><main id="content"><header>Temidium</header><div>${ruling}</div>${card(1)}${card(2)}</main><footer>Stopka</footer></html>`);
    expect(text).toContain("orzeka karę nagany");
    expect(text).not.toMatch(/Czytaj więcej|Menu|Stopka/u);
  });

  it("a page whose document is its article stays as it was", () => {
    expect(pageContentText(`<main><h1>Tytuł</h1><article>${ruling}</article><p>Udostępnij</p></main>`)).toBe(ruling.trim());
    expect(pageContentText(`<body><nav>Menu</nav><article>${card(1)}</article></body>`)).toContain("Czytaj więcej");
    expect(pageContentText(`<body><nav>Menu</nav><p>${ruling}</p></body>`)).toBe(ruling.trim());
  });

  it("the ruling's date is read from a shortened \"z dn.\" too", () => {
    expect(rulingDate("Orzeczenie z dn 28 lutego 2022 r. Sygn. akt: D 119/21 Wróć do temidium 7 marca 2024")).toBe("2022-02-28");
  });

  it("RPO: the attached letter is read with the description, also for a case held without it", async () => {
    const db = database();
    const at = (n: number) => `https://${RPO_HOST}/sprawy-generalne/index.php?sprawa=${n}`;
    const description = "Wystąpienie do Ministra Zdrowia w sprawie dostępu do leczenia. Wystąpienie dołączone do tego dokumentu: 259033.html.pdf";
    db.upsert({ source: "RPO", sourceId: at(1), court: "Rzecznik Praw Obywatelskich", courtType: "AUTHORITY", division: null, signatures: ["V.1.2026"], date: "2026-01-01", kind: "wystąpienie generalne", judges: [], keywords: [], legalBases: [], summary: null, url: at(1), modified: null, origin: "kopia" }, description, []);
    expect(rpoLetterMissing(description)).toBe(true);
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      if (url.includes("p_rodzaj")) return new Response([1, 2].map((n) => `<div class="row mb-4 wynik"><a href="index.php?sprawa=${n}">Sprawa numer ${n} do ministra</a></div>`).join(""), { headers: { "content-type": "text/html" } });
      if (url.endsWith(".pdf")) return new Response(`<p>Szanowny Panie Ministrze, ${"zwracam się o wyjaśnienia. ".repeat(10)}</p>`, { headers: { "content-type": "text/html" } });
      return new Response(`<div id="content"><p>Wystąpienie do Ministra Zdrowia w sprawie dostępu do leczenia.</p><p>Wystąpienie dołączone do tego dokumentu: <a href="/pliki/259033.html.pdf">259033.html.pdf</a></p></div>`, { headers: { "content-type": "text/html" } });
    }) as SyncFetch;
    const run = await runAdapter(rpoAdapter, db, fetcher, 50, 0, now);
    expect(run.error).toBeUndefined();
    for (const n of [1, 2]) expect(db.texts([`RPO:${at(n)}`]).get(`RPO:${at(n)}`)).toContain("zwracam się o wyjaśnienia");
    asked.length = 0;
    await runAdapter(rpoAdapter, db, fetcher, 50, 0, now);
    expect(asked).toHaveLength(1);
  });

  it("Sejm: a print whose PDF has no text is read from its Word files", async () => {
    const word = wordFile(`<w:document><w:body>${"<w:p><w:r><w:t>Art. 1. Ustawa określa zasady.</w:t></w:r></w:p>".repeat(5)}</w:body></w:document>`);
    const db = database();
    db.saveState("SEJM", { phase: "FULL", term: 10, kind: "prints", index: 0, since: null, current: 10 });
    const fetcher = (async (url: string) => {
      if (url.endsWith(".docx")) return new Response(new Uint8Array(word));
      if (url.endsWith(".pdf")) return new Response("", { status: 404 });
      if (/\/prints$/u.test(url)) return Response.json([{ number: "420", title: "Projekt ustawy", documentDate: "2024-05-21", attachments: ["420.pdf", "420-ustawa.docx"] }]);
      if (/\/term$/u.test(url)) return Response.json([{ num: 10, current: true }]);
      return Response.json([]);
    }) as SyncFetch;
    await runAdapter(sejmAdapter, db, fetcher, 60, 0, now);
    expect(db.texts(["SEJM:druk:10/420"]).get("SEJM:druk:10/420")).toContain("Ustawa określa zasady");
  });

  it("a layer that lost the Polish letters is read from the picture; figures, English and citations are not", () => {
    const whole = "Kolegium Izby po rozpoznaniu sprawy uchyla uchwałę z dnia 7 października i stwierdza jej nieważność, gdyż naruszono przepisy ustawy. ".repeat(6);
    const lost = whole.replace(/[ąćęłńóśźż]/gu, " ");
    expect(lettersLost(lost)).toBe(true);
    expect(pagesWithoutText([whole, lost])).toEqual([2]);
    for (const text of [whole, "The authority shall assess whether the undertaking complies with the requirements of this act. ".repeat(6), "1 200,50 34 000,00 ".repeat(60)]) expect(lettersLost(text)).toBe(false);
  });

  it("Windows-1250 read as Latin-1 is put right; footnote marks and cubic metres are not", () => {
    const text = "S¹du Wojewódzkiego oddali³ kasacjê, powódka wnios³a o zobowi¹zanie, w ca³oœci, koszty pokry³a Spó³ka, a s¹d je zas¹dzi³";
    expect(repairEncoding(text)).toContain("Sądu Wojewódzkiego oddalił kasację, powódka wniosła o zobowiązanie, w całości");
    expect(repairEncoding("zużycie 15 m³ wody¹ i 20 m³ ścieków²")).toBe("zużycie 15 m³ wody¹ i 20 m³ ścieków²");
  });

  it("RIO: resolution numbers of the seven chambers", () => {
    const cases: Array<[string, string]> = [["UCHWAŁA NR 11/21/2026\nK", "Nr 11/21/2026"], ["UCHWAŁA NR 0102-109/26\nK", "Nr 0102-109/26"], ["Uchwała Nr 929.1.2026\nK", "Nr 929.1.2026"], ["U c h w a ł a Nr XXV/ 5776/2012\nz dnia", "Nr XXV/5776/2012"], ["Uchwała Nr 213.XXV.2026\nK", "Nr 213.XXV.2026"]];
    for (const [text, number] of cases) expect(authoritySignature(text)).toBe(number);
  });

  it("RIO: a listing without quotation marks, the answer among two files, and a year's resolutions in one ZIP", async () => {
    const wroclaw = RIO_CITY_SEEDS.find((seed) => seed.id === "rio-wroclaw")!;
    const olsztyn = RIO_CITY_SEEDS.find((seed) => seed.id === "rio-olsztyn")!;
    const resolution = (number: string) => `<w:document><w:body>${`<w:p><w:r><w:t>Uchwała Nr ${number} Kolegium Izby z dnia 4 maja 2026 r. stwierdza nieważność.</w:t></w:r></w:p>`.repeat(2)}</w:body></w:document>`;
    const pages: Record<string, string> = {
      [wroclaw.start]: `<a class=x href=/dzialalnosc-nadzorcza/uchwaly-kolegium/5-uchwala-nr-66-2026>Uchwała nr 66/2026</a>`,
      "https://bip.wroclaw.rio.gov.pl/dzialalnosc-nadzorcza/uchwaly-kolegium/5-uchwala-nr-66-2026": `<h1>Uchwała nr 66/2026</h1><a href="/dokumenty/pytanie.pdf">Pytanie gminy</a><a href="/dokumenty/odp.pdf?v=3">Stanowisko izby</a>`,
      [olsztyn.start]: `<a href="/kategorie/48-uchwaly/artykuly/7-uchwaly-kolegium-izby-2026-rok?lang=PL">2026</a>`,
      "https://bip.olsztyn.rio.gov.pl/kategorie/48-uchwaly/artykuly/7-uchwaly-kolegium-izby-2026-rok?lang=PL": `<a href="https://bip-api.olsztyn.rio.gov.pl/api/attachments/0a1b-22">Uchwały 2026 w jednym pliku</a>`
    };
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      if (/odp\.pdf$/u.test(url)) return new Response(new Uint8Array(wordFile(resolution("66/2026"))));
      if (/attachments\/0a1b-22$/u.test(url)) return new Response(new Uint8Array(wordFile("<inner/>", "Uchwały/101_2026.docx")));
      const page = pages[url];
      return page ? new Response(page, { headers: { "content-type": "text/html" } }) : new Response("<p>brak</p>", { headers: { "content-type": "text/html" } });
    }) as SyncFetch;
    const db = database();
    for (let run = 0; run < 40; run += 1) await runAdapter(rioAdapter, db, fetcher, 50, 0, now);
    const held = "RIO:https://bip.wroclaw.rio.gov.pl/dzialalnosc-nadzorcza/uchwaly-kolegium/5-uchwala-nr-66-2026";
    expect(db.texts([held]).get(held)).toContain("stwierdza nieważność");
    expect(asked.some((url) => url.includes("pytanie.pdf"))).toBe(false);
    const inside = `https://bip-api.olsztyn.rio.gov.pl/api/attachments/0a1b-22#${encodeURIComponent("Uchwały/101_2026.docx")}`;
    expect(db.has("RIO", inside)).toBe(true);
    expect(asked.filter((url) => url.endsWith("0a1b-22"))).toHaveLength(1);
  });

  it("cookies that multiply with every page do not end the walk", async () => {
    let visit = 0;
    const fetcher = (async (_url: string, init: RequestInit) => {
      const cookie = (init.headers as Record<string, string>).cookie ?? "";
      if (cookie.length > 8_000) return new Response("", { status: 400 });
      visit += 1;
      return new Response("<p>strona</p>", { headers: [["content-type", "text/html"], ...Array.from({ length: 20 }, (_, n): [string, string] => ["set-cookie", `licznik_${visit}_${n}=1798930237; path=/`])] });
    }) as SyncFetch;
    const ctx = new SyncContext(database(), fetcher, 100, 0, now, null);
    for (let n = 0; n < 40; n += 1) expect(await ctx.html(`https://bip.example.pl/${n}`)).toContain("strona");
  });
});
