import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { knfAdapter, pagesWithoutText, runAdapter, unreadScansProgress } from "./case-law-sync.js";
import { LocalPdfTextExtractor } from "./pdf-text-extractor.js";

const SCAN = "https://www.knf.gov.pl/knf/pl/komponenty/img/stanowisko_1.pdf";
const LATER = "https://www.knf.gov.pl/knf/pl/komponenty/img/stanowisko_2.pdf";
const day = (n: number) => () => new Date(Date.UTC(2026, 0, 3 + n, 12));
const words = (page: number) => `Strona ${page}: Komisja Nadzoru Finansowego przedstawia stanowisko w sprawie zmyślonej.`;

let pageCount = 3;
const original = LocalPdfTextExtractor.prototype.extract;
beforeEach(() => {
  pageCount = 3;
  LocalPdfTextExtractor.prototype.extract = async (data) => ({ text: "", pages: pageCount, bytes: data.length, pageTexts: Array.from({ length: pageCount }, () => "") });
});
afterEach(() => { LocalPdfTextExtractor.prototype.extract = original; });

const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-scans-")));
const portal = (asked: string[], files = [SCAN]) => (async (url: string) => {
  asked.push(url);
  if (files.includes(url)) return new Response(`%PDF-1.4 ${url}`, { headers: { "content-type": "application/pdf" } });
  return new Response(`"totalCount":${files.length},` + files.map((file, index) => `{"title":"Stanowisko zmyślone ${index + 1}","href":"${file}"}`).join(","), { headers: { "content-type": "text/html" } });
}) as never;
/** OCR that reads every page but those `refuse` names an error for. */
const engine = (read: number[], refuse: (page: number) => string | null = () => null) => ({
  recognizePages: async (_data: Uint8Array, pages: number[]) => {
    const error = refuse(pages[0]!);
    if (error) throw new Error(error);
    read.push(...pages);
    return pages.map((page) => ({ page, text: words(page) }));
  }
}) as never;
const textOf = (db: CaseLawDatabase, url = SCAN) => db.texts([`KNF:${url}`]).get(`KNF:${url}`) ?? null;

describe("skany w bazie orzeczeń i stanowisk", () => {
  it("strona, na której OCR się wywrócił, nie zabiera pozostałych; po tygodniu czytana jest tylko ona", async () => {
    const db = database();
    const read: number[] = [];
    await runAdapter(knfAdapter, db, portal([]), 50, 0, day(0), engine(read, (page) => (page === 2 ? "OCR_ENGINE_FAILED" : null)));
    expect(textOf(db)).toContain("Strona 1");
    expect(textOf(db)).toContain("Strona 3");
    expect(textOf(db)).not.toContain("Strona 2");
    expect(unreadScansProgress(db, "KNF")).toBe("; skany do odczytania OCR: 1");
    read.length = 0;
    await runAdapter(knfAdapter, db, portal([]), 50, 0, day(1), engine(read));
    expect(read).toEqual([]);
    await runAdapter(knfAdapter, db, portal([]), 50, 0, day(9), engine(read));
    expect(read).toEqual([2]);
    expect(textOf(db)).toMatch(/Strona 1.*Strona 2.*Strona 3/u);
    expect(unreadScansProgress(db, "KNF")).toBe("");
    expect(db.count("KNF")).toBe(1);
  });

  it("strona z samym nagłówkiem biuletynu, powtórzonym na innych stronach, jest skanem (URE, 2027-01-01)", () => {
    const head = (n: number) => `BIULETYN BRANŻOWY URE - Ciepło Nr ${n} (2977) 10 czerwca 2024 r.\n------------------------------`;
    const pages = [`${head(218)}\nDECYZJA\nzatwierdzam ustaloną przez Przedsiębiorstwo taryfę dla ciepła`, `${head(218)}\nPouczenie: od decyzji przysługuje odwołanie do sądu ochrony konkurencji`, head(218), `${head(218)}\n4`, ""];
    expect(pagesWithoutText(pages)).toEqual([3, 4, 5]);
    // A short last page of its own and a second copy of the whole document are text.
    expect(pagesWithoutText(["Treść pierwszej strony stanowiska zmyślonego urzędu.", "Z up. Prezesa Urzędu, Dyrektor Departamentu Jan Testowy"])).toEqual([]);
    const long = "Uzasadnienie zmyślonej decyzji w sprawie taryfy. ".repeat(20);
    expect(pagesWithoutText([long, long])).toEqual([]);
  });

  it("dokument zapisany bez treści, bo pobranie zawiodło, jest czytany później także bez OCR", async () => {
    const db = database();
    LocalPdfTextExtractor.prototype.extract = async (data) => ({ text: words(1), pages: 1, bytes: data.length, pageTexts: [words(1)] });
    const card = { source: "KNF" as const, court: "Komisja Nadzoru Finansowego", courtType: "AUTHORITY", division: null, signatures: ["Stanowisko"], date: null, kind: "stanowisko", judges: [], keywords: [], legalBases: [], summary: null, modified: null };
    for (let n = 1; n <= 5; n += 1) db.upsert({ ...card, sourceId: `${SCAN}?${n}.pdf`, url: `${SCAN}?${n}.pdf` }, null, []);
    const files = Array.from({ length: 5 }, (_, n) => `${SCAN}?${n + 1}.pdf`);
    await runAdapter(knfAdapter, db, portal([], files), 50, 0, day(0));
    expect(files.map((url) => textOf(db, url))).toEqual(files.map(() => words(1)));
    expect(unreadScansProgress(db, "KNF")).toBe("");
  });

  it("brak pamięci na OCR nie zatrzymuje pobierania: kolejne pliki trafiają do bazy, a skany są czytane później", async () => {
    const db = database();
    let tries = 0;
    const run = await runAdapter(knfAdapter, db, portal([], [SCAN, LATER]), 50, 0, day(0), engine([], () => { tries += 1; return "BACKGROUND_WORK_DEFERRED: too little free memory"; }));
    expect(run.error).toBeUndefined();
    expect(tries).toBe(1);
    expect(db.count("KNF")).toBe(2);
    const read: number[] = [];
    await runAdapter(knfAdapter, db, portal([], [SCAN, LATER]), 50, 0, day(1), engine(read));
    expect(read).toEqual([1, 2, 3, 1, 2, 3]);
    expect(textOf(db)).toContain("Strona 3");
    expect(textOf(db, LATER)).toContain("Strona 3");
  });

  it("skan dłuższy niż 60 stron nie wstrzymuje pobierania i jest czytany po nim, w całości", async () => {
    pageCount = 75;
    const db = database();
    const read: number[] = [];
    await runAdapter(knfAdapter, db, portal([]), 50, 0, day(0), engine(read));
    expect(read).toHaveLength(75);
    expect(textOf(db)).toContain("Strona 75");
    expect(unreadScansProgress(db, "KNF")).toBe("");
  });

  it("dokument zapisany bez treści przez starszą wersję dostaje ją; skan nie do odczytania próbowany jest cztery razy", async () => {
    const db = database();
    const card = (url: string) => ({
      source: "KNF" as const, sourceId: url, court: "Komisja Nadzoru Finansowego", courtType: "AUTHORITY" as const, division: null, signatures: [url.slice(-12)], date: null, kind: "stanowisko",
      judges: [], keywords: [], legalBases: [], summary: "Stanowisko zmyślone", url, modified: null
    });
    db.upsert(card(SCAN), null, []);
    db.upsert(card(LATER), null, []);
    let refused = 0;
    let bad = true;
    LocalPdfTextExtractor.prototype.extract = async (data) => {
      bad = new TextDecoder().decode(data).includes("stanowisko_2");
      return { text: "", pages: 1, bytes: data.length, pageTexts: [""] };
    };
    const ocr = engine([], () => (bad ? (refused += 1, "OCR_ENGINE_FAILED") : null));
    for (let week = 0; week < 7; week += 1) await runAdapter(knfAdapter, db, portal([], [SCAN, LATER]), 50, 0, day(week * 8), ocr);
    expect(textOf(db)).toContain("Strona 1");
    expect(refused).toBe(4);
    expect(unreadScansProgress(db, "KNF")).toBe("");
  });
});
