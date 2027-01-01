import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32 } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { pageContentText, RPO_HOST, rpoAdapter, rpoLetterMissing, rulingDate, runAdapter, sejmAdapter, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const now = () => new Date("2027-01-01T12:00:00Z");
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-page-")));
const ruling = "Orzeczenie łączne. Sąd Dyscyplinarny po rozpoznaniu sprawy orzeka karę nagany. ".repeat(12);
/** A Word file with this body: a ZIP of one stored entry. */
const wordFile = (xml: string): Buffer => {
  const name = Buffer.from("word/document.xml");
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
});
