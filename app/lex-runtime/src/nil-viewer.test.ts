import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { nilAdapter, runAdapter, setCaseLawImageOcr } from "./case-law-sync.js";
import { readingText, readViewerDocument, type ViewerBrowser } from "./nil-viewer.js";

const opened = vi.hoisted(() => ({ browser: null as unknown, times: 0, closed: 0 }));
vi.mock("./eli/check-browser.js", async (original) => ({
  ...(await original<typeof import("./eli/check-browser.js")>()),
  openCheckBrowser: async () => {
    opened.times += 1;
    return opened.browser;
  }
}));

const png = (text: string) => Buffer.from(text).toString("base64");
type Document = { total: number; missing?: Set<number> };
/** NIL's viewer: each document has its number of pages; a page in `missing` never comes. */
function viewer(documents: Record<string, Document>, asked: string[] = []): ViewerBrowser & { close(): Promise<void> } {
  let shown: Document | undefined;
  let name = "";
  return {
    alive: () => true,
    async close() {
      opened.closed += 1;
    },
    async visit(url: string) {
      name = /UniqueId=(\w+)/u.exec(url)?.[1] ?? "";
      shown = documents[name];
    },
    async evaluateIn<T>(frame: string | null, script: string): Promise<T> {
      if (script === "location.pathname") return "/sites/POS/x" as T;
      const page = Number(/\}\)\((\d+)(?:, \d+)?\)$/u.exec(script)?.[1] ?? 0);
      if (!page) return (shown?.total ?? 0) as T;
      asked.push(`${name}:${page}:${frame ? "word" : "pdf"}`);
      if (!shown) return null as T;
      return { total: shown.total, data: shown.missing?.has(page) ? "" : png(`strona ${page} dokumentu ${name}`) } as T;
    }
  };
}
const recognize = async (image: Buffer) => image.toString("utf8");
const quick = { maxPages: 100, wait: async () => undefined };

describe("podgląd NIL: dokument strona po stronie", () => {
  it("Word i PDF: wszystkie strony w kolejności", async () => {
    for (const kind of ["word", "pdf"] as const) {
      const reading = await readViewerDocument(viewer({ a: { total: 3 } }), "https://x/?UniqueId=a", kind, recognize, quick);
      expect(readingText(reading)).toEqual({ complete: true, text: "strona 1 dokumentu a\nstrona 2 dokumentu a\nstrona 3 dokumentu a" });
    }
  });

  it("brak jednej strony nie przekreśla pozostałych i jest nazwany w treści", async () => {
    const reading = await readViewerDocument(viewer({ a: { total: 3, missing: new Set([2]) } }), "https://x/?UniqueId=a", "pdf", recognize, quick);
    const { complete, text } = readingText(reading);
    expect(complete).toBe(false);
    expect(text).toBe("strona 1 dokumentu a\n[strona 2 z 3: nie odczytano]\nstrona 3 dokumentu a");
  });

  it("przerwany odczyt idzie dalej od brakującej strony; zmieniony dokument od początku", async () => {
    const asked: string[] = [];
    const known = { total: 3, pages: new Map([[1, "pierwsza"], [3, "trzecia"]]) };
    const reading = await readViewerDocument(viewer({ a: { total: 3 } }, asked), "https://x/?UniqueId=a", "word", recognize, { ...quick, known });
    expect(asked).toEqual(["a:2:word"]);
    expect(readingText(reading).text).toBe("pierwsza\nstrona 2 dokumentu a\ntrzecia");
    const changed = await readViewerDocument(viewer({ a: { total: 2 } }), "https://x/?UniqueId=a", "word", recognize, { ...quick, known });
    expect(readingText(changed).text).toBe("strona 1 dokumentu a\nstrona 2 dokumentu a");
  });

  it("podgląd, który się nie otworzył, nie jest pustym dokumentem", async () => {
    const reading = await readViewerDocument(viewer({}), "https://x/?UniqueId=a", "pdf", recognize, quick);
    expect(readingText(reading).complete).toBe(false);
    expect(reading.total).toBe(0);
  });
});

describe("NIL w tle, bez okna", () => {
  const now = () => new Date("2026-12-31T12:00:00Z");
  const root = "/sites/POS/Shared Documents/PRAWOMOCNE ORZECZENIA/OSL";
  const fetcher = (names: Record<string, string>) => (async (url: string) => {
    if (url.includes("/:f:/s/POS/")) return new Response("", { status: 302, headers: { location: "https://naczelnaizbalekarska.sharepoint.com/sites/POS/x", "set-cookie": "FedAuth=gosc; path=/" } });
    if (url.endsWith("/sites/POS/x")) return new Response("<html></html>");
    if (url.includes("/Folders?")) return Response.json({ value: [] });
    if (url.includes("/Files?")) return Response.json({ value: url.includes("OSL") ? Object.entries(names).map(([id, name]) => ({ Name: name, ServerRelativeUrl: `${root}/${name}`, UniqueId: id })) : [] });
    return new Response("denied", { status: 403 });
  }) as never;
  afterEach(() => {
    opened.browser = null;
    opened.times = 0;
    opened.closed = 0;
    setCaseLawImageOcr(null);
  });
  const ocr = () => setCaseLawImageOcr({ recognizeImage: async (data: Uint8Array) => ({ page: 1, text: `${Buffer.from(data).toString("utf8")} ${"orzeczenie Okręgowego Sądu Lekarskiego ".repeat(2)}` }) });

  it("PDF, DOCX i DOC dostają treść w jednym przebiegu; przeglądarka jest zamykana", async () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-nil-")));
    ocr();
    opened.browser = viewer({ a: { total: 2 }, b: { total: 2 }, c: { total: 1 } });
    const files = fetcher({ a: "0001.pdf", b: "0002.docx", c: "0003.doc" });
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    expect(db.cardOf("NIL", `${root}/0002.docx`)?.textSha256).toBeTruthy();
    expect(db.cardOf("NIL", `${root}/0003.doc`)?.textSha256).toBeTruthy();
    expect(nilAdapter.progress(db)).toMatch(/pobrane w całości .*przez OCR 3 z 3$/u);
    expect(opened).toMatchObject({ times: 1, closed: 1 });
    // Nothing is left to read: the browser is not started again.
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    expect(opened.times).toBe(1);
  });

  it("baza sprzed zmiany: pliki bez treści i odczytane kiedyś w oknie są czytane ponownie", async () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-nil-")));
    const files = fetcher({ a: "0001.pdf", b: "0002.docx" });
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    db.saveState("NIL:VIEWONLY", { pending: [], docs: 1, read: 1 });
    ocr();
    opened.browser = viewer({ a: { total: 2 }, b: { total: 2 } });
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    expect(nilAdapter.progress(db)).toMatch(/przez OCR 2 z 2$/u);
    expect(db.cardOf("NIL", `${root}/0002.docx`)?.textSha256).toBeTruthy();
  });

  it("brakująca strona: treść z oznaczonym brakiem, trzy próby, potem dokument nie stoi w kolejce", async () => {
    const db = new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-nil-")));
    const files = fetcher({ a: "0001.pdf" });
    ocr();
    opened.browser = viewer({ a: { total: 2, missing: new Set([2]) } });
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    expect(db.cardOf("NIL", `${root}/0001.pdf`)?.textSha256).toBeTruthy();
    expect(nilAdapter.progress(db)).toMatch(/wykaz pobrany .*w kolejce do odczytu 1/u);
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    await runAdapter(nilAdapter, db, files, 50, 0, now);
    expect(nilAdapter.progress(db)).toMatch(/przez OCR 1 z 1, w tym z brakującymi stronami 1/u);
  }, 30_000);
});
