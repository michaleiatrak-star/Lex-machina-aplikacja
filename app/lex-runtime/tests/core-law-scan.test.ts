import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  articleMark,
  CoreLawIndex,
  coreLawEliCaution,
  repairDzuPdfEncoding,
  splitArticles,
  stripPdfPageHeaders,
  splitParagraphs, needsAnchorUpgrade, regulationParagraphs, withoutNeighbourActs, wholeActBeforeForms
} from "../src/core-law-index.js";
import { PAGE_TEXTS } from "../src/core-law-page-texts.js";
import { verifyFromCoreLaw } from "../src/core-law-verification.js";

const roots: string[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("PDF text of old Dz.U.", () => {
  it("repairs the font encoding of Dz.U. PDFs from 2003-2011", () => {
    expect(repairDzuPdfEncoding("UMOWA mi´dzy Rzàdem o zasadach ma∏ego ruchu; oÊwiadczam, ˝e postanowieƒ")).toBe(
      "UMOWA między Rządem o zasadach małego ruchu; oświadczam, że postanowień"
    );
    // Poprawny tekst (także z obcymi znakami) zostaje bez zmian.
    expect(repairDzuPdfEncoding("Café à la carte, małego")).toBe("Café à la carte, małego");
    expect(repairDzuPdfEncoding("„ZAS¸U˚ONY” PA¡STWA CZ¢Âå ROZPORZÑDZENIE èRÓDE¸")).toBe("„ZASŁUŻONY” PAŃSTWA CZĘŚĆ ROZPORZĄDZENIE ŹRÓDEŁ");
    // Dwa kodowania w jednym akcie (DU/2001/81): Ñ to "Ą" w krojach PL, a "Ń" w krojach CE.
    expect(repairDzuPdfEncoding("ROZPORZÑDZENIE ma∏e\nZAK£AD UBEZPIECZEÑ\nWYP£ACONYCH ŒWIADCZEÑ W CIÊ¯AR\n5 m³ wody")).toBe(
      "ROZPORZĄDZENIE małe\nZAKŁAD UBEZPIECZEŃ\nWYPŁACONYCH ŚWIADCZEŃ W CIĘŻAR\n5 m³ wody"
    );
  });

  it("removes Dz.U. page headers, also split by OCR into two lines", () => {
    const text = stripPdfPageHeaders(
      "Dziennik Ustaw Nr 103 — 7711 — Poz. 858\nArtykuł 2\nDziennik Ustaw Nr 103 — 7712 —\nPoz. 858\ntreść\nwww.rcl.gov.pl"
    );
    expect(text).toBe("Artykuł 2\ntreść");
    // A page shared by neighbouring acts names both items (DU/2005/825).
    expect(stripPdfPageHeaders("§ 1. Przepis\nDziennik Ustaw Nr 98 — 6362 — Poz. 824 i 825\nciąg dalszy\nDziennik Ustaw Nr 14 — 827 — Poz. 126, 127 i 128\nkoniec (Dz. U. poz. 824 i 825)")).toBe("§ 1. Przepis\nciąg dalszy\nkoniec (Dz. U. poz. 824 i 825)");
  });

  it("splits treaties by 'Artykuł N'", () => {
    const { order, articles } = splitArticles("uzgodniły, co następuje:\nArtykuł 1\nZasady.\nArtykuł 2\n1. Definicje.");
    expect(order).toEqual(["1", "2"]);
    expect(articles["2"]).toBe("Artykuł 2\n1. Definicje.");
  });
});

const HEADER = (page: number) => `Dziennik Ustaw Nr 103 — ${7709 + page} — Poz. 858 www.rcl.gov.pl`;

function fakeEli(meta: Record<string, Record<string, unknown>>) {
  const requested: string[] = [];
  const fetcher = async (url: string) => {
    requested.push(url);
    const match = /\/acts\/(DU\/\d+\/\d+)(\/references|\/text\.pdf)?$/.exec(url);
    if (!match || !meta[match[1]!]) return new Response("", { status: 404 });
    if (match[2] === "/references") return Response.json({});
    if (match[2] === "/text.pdf") return new Response(new Uint8Array([37, 80, 68, 70]));
    return Response.json(meta[match[1]!]);
  };
  return { fetcher, requested };
}

async function settled(index: CoreLawIndex) {
  for (let i = 0; i < 100 && index.status().refreshing; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("scanned ELI PDFs", () => {
  it("shows OCR progress and resumes an interrupted OCR from the saved pages", async () => {
    const pageTexts = [`${HEADER(1)}\nArtykuł 1\nNiniejsza Umowa określa zasady małego ruchu granicznego.`, ...Array.from({ length: 30 }, (_, index) => HEADER(index + 2))];
    const pdf = { extract: async () => ({ text: "", pages: pageTexts.length, bytes: 4, pageTexts }) };
    const seen: number[][] = [];
    let fail = true;
    let progress: unknown = null;
    const store = tempDir("lex-core-scan-");
    let index: CoreLawIndex;
    const ocr = {
      recognizePages: async (_data: Uint8Array, pages: number[], onPage?: (done: number) => void) => {
        seen.push(pages);
        onPage?.(1);
        progress = index.status().progress;
        if (fail && pages[0]! > 26) throw new Error("worker crashed");
        return pages.map((page) => ({ page, text: page === 2 ? "Artykuł 2\nDefinicje." : `strona ${page}` }));
      }
    };
    const { fetcher } = fakeEli({ "DU/2009/858": { title: "Umowa", status: "obowiązujący", textPDF: true } });
    index = new CoreLawIndex(store, fetcher, pdf, () => Date.parse("2026-10-02T10:00:00Z"), 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2009/858", baseEli: "DU/2009/858", title: "Umowa" }, "admin");
    await settled(index);
    expect(progress).toEqual({ eli: "DU/2009/858", phase: "ocr", done: 27, total: 31 });
    expect(seen.slice(0, 26)).toEqual(Array.from({ length: 26 }, (_, i) => [i + 1])); // each page saved as it is read
    expect(index.summary("DU/2009/858")!.lastError).toContain("worker crashed");
    expect(index.status().progress).toBeNull();

    // Drugie podejście czyta tylko strony, których OCR nie zapisał.
    fail = false;
    seen.length = 0;
    await index.refresh({ force: true, only: ["DU/2009/858"] });
    expect(seen).toEqual([[27], [28], [29], [30], [31]]);
    expect(index.currentRecord("DU/2009/858")?.articleOrder).toEqual(["1", "2"]);
    expect(fs.readdirSync(path.join(store, "ocr-cache"))).toEqual([]);
  });

  it("reads image pages with local OCR in batches and keeps the copy unverified", async () => {
    // DU/2009/858: strona 1 z warstwą tekstową (złe kodowanie), strony 2-46 to skany z samym nagłówkiem.
    const pageTexts = [
      `${HEADER(1)}\nUMOWA mi´dzy Rzàdem\nuzgodni∏y, co nast´puje:\nArtykuł 1\nNiniejsza Umowa okreÊla zasady ma∏ego ruchu granicznego.`,
      ...Array.from({ length: 45 }, (_, index) => HEADER(index + 2))
    ];
    const pdf = { extract: async () => ({ text: pageTexts.join("\n"), pages: pageTexts.length, bytes: 4, pageTexts }) };
    const batches: number[][] = [];
    const ocr = {
      recognizePages: async (_data: Uint8Array, pages: number[]) => {
        batches.push(pages);
        return pages.map((page) => ({
          page,
          text:
            page === 2
              ? `Dziennik Ustaw Nr 103 — 7711 —\nPoz. 858\nArtykuł 2\n1. Na potrzeby niniejszej Umowy przyjmuje się definicje.`
              : `Wykaz miejscowości ${page}`
        }));
      }
    };
    const { fetcher } = fakeEli({ "DU/2009/858": { title: "Umowa o zasadach małego ruchu granicznego", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-10-02T10:00:00Z"), 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2009/858", baseEli: "DU/2009/858", title: "Umowa o zasadach małego ruchu granicznego" }, "admin");
    await settled(index);

    // The first page is tried too: its heading may stand over an image; here its own text is the fuller one.
    expect(batches).toEqual(Array.from({ length: 46 }, (_, i) => [i + 1]));
    const record = index.currentRecord("DU/2009/858")!;
    expect(record.textSource).toBe("ocr");
    expect(record.ocrPages).toHaveLength(45);
    expect(record.articleOrder).toEqual(["1", "2"]);
    expect(record.articles["1"]).toContain("określa zasady małego ruchu");
    expect(record.articles["2"]).not.toContain("Dziennik Ustaw");
    expect(record.text).toContain("Wykaz miejscowości 46");

    const summary = index.summary("DU/2009/858")!;
    expect(summary.lastError).toBeNull();
    expect(coreLawEliCaution(summary)).toContain("OCR");
    const outcome = verifyFromCoreLaw({
      index,
      claim: "art. 2 umowy o małym ruchu granicznym",
      kind: "statute",
      act: "DU/2009/858",
      toolCallId: "t1"
    });
    expect(outcome).toEqual({ decision: "DENY", reason: "CORE_LAW_OCR_TEXT" });
  });

  it("leaves the translations of ELI's own file unread, unless Polish text follows them", async () => {
    const own = (page: number) => `Artykuł ${page}\nStrony zapewniają przewóz oraz odpowiadają za szkodę, jeżeli konwencja tak stanowi.`;
    const foreign = "The carrier shall be liable for the loss of the goods and for the delay.\nThis shall apply to all of the parties.";
    const read = async (polish: (page: number) => boolean) => {
      // The first page has its own text layer, as in DU/2007/674.
      const pageTexts = [own(1), ...Array.from({ length: 99 }, () => "")];
      const pdf = { extract: async () => ({ text: "", pages: 100, bytes: 4, pageTexts: [...pageTexts] }) };
      const seen: number[] = [];
      const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { seen.push(...pages); return pages.map((page) => ({ page, text: polish(page) ? own(page) : foreign })); } };
      const { fetcher } = fakeEli({ "DU/2007/674": { title: "Protokół wprowadzający zmiany do Konwencji", type: "Protokół", status: "obowiązujący", textPDF: true } });
      const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-12-30T10:00:00Z"), 0, ocr);
      index.load(tempDir("lex-core-scan-corpus-"));
      index.addUserAct({ currentEli: "DU/2007/674", baseEli: "DU/2007/674", title: "Protokół" }, "admin");
      await settled(index);
      return { seen, record: index.record("DU/2007/674")! };
    };
    const cotif = await read((page) => page <= 30);
    expect(cotif.seen.length).toBe(30 + 3 + 12);
    expect(cotif.record.articleOrder).toHaveLength(30);
    expect(cotif.record.text).not.toContain("carrier");
    // A Polish annex near the end: everything is read, each page once.
    const annex = await read((page) => page <= 30 || page >= 92);
    expect(annex.seen.length).toBe(100);
    expect(new Set(annex.seen).size).toBe(100);
    expect(annex.record.articleOrder).toHaveLength(39);
  });

  it("reads a page whose heading stands over an image; a whole text page beside a scan is not read (DU/2011/382)", async () => {
    const heading = "382\nPROTOKÓŁ DO KONWENCJI\npodaje do powszechnej wiadomości:";
    const whole = `Artykuł 9\n${"Pełna strona tekstu protokołu. ".repeat(60)}`;
    const pdf = { extract: async () => ({ text: "", pages: 5, bytes: 4, pageTexts: [heading, "", "", "", whole] }) };
    const seen: number[] = [];
    const page: Record<number, string> = {
      1: `${heading}\nArtykuł 1\nDla celów niniejszego Protokołu wyrażenie oznacza Konwencję.\nArtykuł 2\nArtykuł 23 Konwencji zostaje zmieniony.`,
      2: "Artykuł 3\nProtokół pozostaje otwarty do podpisu.", 3: "Artykuł 4\nProtokół wejdzie w życie.", 4: "Artykuł 5\nWypowiedzenie."
    };
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { seen.push(...pages); return pages.map((n) => ({ page: n, text: page[n]! })); } };
    const { fetcher } = fakeEli({ "DU/2011/382": { title: "Protokół do Konwencji", type: "Protokół", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-12-30T10:00:00Z"), 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2011/382", baseEli: "DU/2011/382", title: "Protokół" }, "admin");
    await settled(index);
    expect(seen).toEqual([1, 2, 3, 4]);
    expect(index.record("DU/2011/382")!.articleOrder).toEqual(["1", "2", "3", "4", "5", "9"]);
  });

  it("an article's mark with one letter misread starts the article (DU/1948/190)", () => {
    expect(["Arł. 18. 1. Przepisów", "Ari. 7. Tekst", "Ant, 5a. Tekst"].map(articleMark)).toEqual(["Art. 18. 1. Przepisów", "Art. 7. Tekst", "Art. 5a. Tekst"]);
    for (const line of ["Art. 18. 1. Przepisów", "Akt. 5. Tekst", "Ark. 3. Mapa", "por. Arł. 18. Tekst", "Ar. 5 ha"]) expect(articleMark(line)).toBe(line);
  });

  it("reports an ELI scan without the act text and retries it only daily", async () => {
    // DU/1965/232: w ELI jest tylko strona numeru z odesłaniem do załącznika.
    const pdf = { extract: async () => ({ text: "", pages: 1, bytes: 4, pageTexts: [""] }) };
    const ocr = {
      recognizePages: async (_data: Uint8Array, pages: number[]) =>
        pages.map((page) => ({
          page,
          text: "KONWENCJA WIEDEŃSKA O STOSUNKACH DYPLOMATYCZNYCH\n(Tekst konwencji zamieszczony jest w załączniku do niniejszego ńumeru)."
        }))
    };
    let now = Date.parse("2026-10-02T10:00:00Z");
    const { fetcher, requested } = fakeEli({ "DU/1965/232": { title: "Konwencja wiedeńska o stosunkach dyplomatycznych", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => now, 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/1965/232", baseEli: "DU/1965/232", title: "Konwencja wiedeńska o stosunkach dyplomatycznych" }, "admin");
    await settled(index);

    // Brak tekstu w ELI to osobny stan, nie "błąd pobierania".
    const act = index.status().acts.find((item) => item.eli === "DU/1965/232")!;
    expect(act.state).toBe("UNAVAILABLE");
    expect(act.lastError).toBeNull();
    expect(act.unavailable).toContain("w załączniku do numeru; tekstu tego załącznika nie ma w ELI");
    expect(index.currentRecord("DU/1965/232")).toBeNull();

    const before = requested.length;
    now += 60 * 60 * 1000;
    await index.refresh();
    expect(requested.length).toBe(before);
    now += 24 * 60 * 60 * 1000;
    await index.refresh();
    expect(requested.length).toBeGreaterThan(before);
  });

  it("a regulation with a page of drawings keeps its paragraphs and is not read by OCR (DU/2015/1984)", async () => {
    const own = "ROZPORZĄDZENIE\n§ 1. Rozporządzenie określa wzór.\n§ 2. Wzór stanowi załącznik.\n";
    const pdf = { extract: async () => ({ text: own, pages: 3, bytes: 4, pageTexts: [own, "§ 3. Rozporządzenie wchodzi w życie po upływie 14 dni.", ""] }) };
    let read = 0;
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { read += pages.length; return pages.map((page) => ({ page, text: "" })); } };
    let now = Date.parse("2026-12-24T10:00:00Z");
    const { fetcher } = fakeEli({ "DU/2015/1984": { title: "Rozporządzenie w sprawie wzoru", type: "Rozporządzenie", status: "obowiązujący", textPDF: true } });
    const dir = tempDir("lex-core-scan-");
    const index = new CoreLawIndex(dir, fetcher, pdf, () => now, 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2015/1984", baseEli: "DU/2015/1984", title: "Rozporządzenie w sprawie wzoru" }, "admin");
    await settled(index);
    expect(read).toBe(0);
    expect(index.currentRecord("DU/2015/1984")!.articleOrder).toEqual(["§1", "§2", "§3"]);
    expect(index.status().acts.find((item) => item.eli === "DU/2015/1984")!.unavailable ?? null).toBeNull();
  });

  it("a regulation whose forms fill most pages is read from its text layer, without OCR (DU/2001/408)", () => {
    const page = (text: string) => [text, "Załącznik nr 1 Wzory klauzul", "", "", ""];
    const whole = "§ 1. Przepisy stosuje się do układów.\n§ 2. Rejestracji dokonuje się na wniosek.\n§ 3. Rozporządzenie wchodzi w życie po upływie 14 dni.";
    expect(wholeActBeforeForms(page(whole), [3, 4, 5])).toBe(true);
    // The rest of the provisions may stand on the pictures: no final provision, a gap, a picture in between.
    expect(wholeActBeforeForms(page("§ 1. Przepisy.\n§ 2. Rejestracja."), [3, 4, 5])).toBe(false);
    expect(wholeActBeforeForms(page(whole.replace("§ 2. Rejestracji dokonuje się na wniosek.\n", "")), [3, 4, 5])).toBe(false);
    expect(wholeActBeforeForms(["§ 1. Przepisy.", "", "§ 2. Rozporządzenie wchodzi w życie."], [2])).toBe(false);
    expect(wholeActBeforeForms(["", ""], [1, 2])).toBe(false);
  });

  it("provisions of the neighbouring acts on shared pages are not this act's own (DU/2001/1318)", () => {
    const first = "§ 2. Rozporządzenie wchodzi w życie po 14 dniach.\nMinister Zdrowia\n1318\n\u2063ROZPORZĄDZENIE MINISTRA ZDROWIA\n§ 1. Rejestr.";
    const last = "§ 2. Rozporządzenie wchodzi w życie 1 stycznia 2002 r.\n1319\nROZPORZĄDZENIE MINISTRA PRACY\n§ 1. Inny akt.\n§ 3. Inny przepis.";
    const own = withoutNeighbourActs([first, last], ["Poz. 1317 i 1318", "Poz. 1318 i 1319"], "DU/2001/1318");
    expect(own[0]).toMatch(/^1318\n/);
    expect(splitParagraphs(own.join("\n")).articles).toEqual({ "§1": "§ 1. Rejestr.", "§2": "§ 2. Rozporządzenie wchodzi w życie 1 stycznia 2002 r." });
    expect(wholeActBeforeForms([...own, "Załącznik", ""], [4])).toBe(true);
    // Its own provisions begin on the second page (DU/2001/891); a mark before the heading (DU/1999/473).
    const later = ["§ 3. Inspektorzy.\n891\n· ROZPORZĄDZENIE RADY MINISTRÓW\nw sprawie odznaki", "§ 1. Ustanawia się odznakę."];
    expect(withoutNeighbourActs(later, ["Poz. 889, 890 i 891", "Poz. 891"], "DU/2001/891")[0]).toMatch(/^891\n/);
    // The page header names no other item: the number can stand after the act's own text (two columns, DU/2001/408).
    const columns = ["§ 1. Przepisy stosuje się.\n1318\nROZPORZĄDZENIE MINISTRA\n§ 2. Koniec."];
    expect(withoutNeighbourActs(columns, ["Poz. 1318"], "DU/2001/1318")).toEqual(columns);
    expect(withoutNeighbourActs(columns, ["Poz. 1317 i 1318"], "DU/2001/1318")).toEqual(columns);
    // A number in the text without an act's heading under it cuts nothing.
    const plain = ["§ 1. W poz.\n1318\notrzymuje brzmienie.\n§ 2. Koniec."];
    expect(withoutNeighbourActs(plain, ["Poz. 1317 i 1318"], "DU/2001/1318")).toEqual(plain);
  });

  it("the end of the act above, given after this act's own text, is cut (DU/2008/180)", () => {
    const own = "180\nROZPORZĄDZENIE MINISTRA PRACY\n§ 1. Określa się wzór.\n§ 2. Rozporządzenie wchodzi w życie po upływie 14 dni.\nMinister Pracy i Polityki Społecznej: J. Fedak\n———————\n\u20632) Niniejsze rozporządzenie było poprzedzone.";
    const above = "\n2. Ogłoszenie zawiera termin.\n§ 26. Wadium.\n§ 28. Rozporządzenie wchodzi w życie z dniem 28 lutego 2008 r.\nMinister Infrastruktury: C. Grabarczyk";
    const pages = ["Poz. 179 i 180\n" + own + above, "Załącznik WZÓR", "", ""];
    const read = withoutNeighbourActs(pages, ["Poz. 179 i 180", "Poz. 180", "", ""], "DU/2008/180");
    expect(read[0]).toBe(own);
    expect(wholeActBeforeForms(read, [3, 4])).toBe(true);
    // Numbers that go on, no signature, or an annex after it: nothing is cut.
    for (const page of [own + "\n§ 3. Dalszy przepis.", own.replace(/Minister Pracy i[^\n]*/u, "") + above, own + "\nZałącznik\n§ 26. Przepis."]) {
      expect(withoutNeighbourActs([page], ["Poz. 179 i 180"], "DU/2008/180")[0]).toBe(page);
    }
  });

  it("a page no program reads rightly is taken from its transcription, only for the very same file", async () => {
    const held = Object.entries(PAGE_TEXTS);
    expect(held.length).toBeGreaterThan(0);
    for (const [sha, pages] of held) {
      expect(sha).toMatch(/^[0-9a-f]{64}$/u);
      const { order, articles } = splitParagraphs(Object.values(pages).join("\n"));
      const numbers = order.map((id) => Number(id.replace("§", "")));
      expect(numbers).toEqual(numbers.map((_, index) => index + 1));
      expect(articles[order.at(-1)!]).toContain("Rozporządzenie wchodzi w życie z dniem ogłoszenia.");
    }
    // DU/1997/517: § 3 ust. 6 is whole and in its own paragraph.
    const page = held.map(([, pages]) => pages[1]!).find((text) => text.startsWith("517"))!;
    expect(splitParagraphs(page).articles["§3"]).toMatch(/\n6\. Dyrektor[^\n]*przekazuje niezwłocznie te środki na rachunek bankowy wojewódzkiego urzędu pracy\.\n7\. /u);
  });

  it("the neighbouring acts on scanned pages are cut from the OCR text too", async () => {
    const pageTexts = ["", ""];
    const pdf = { extract: async () => ({ text: "", pages: 2, bytes: 4, pageTexts }) };
    const read = [
      "Dziennik Ustaw Nr 36 — 710 — Poz. 160 i 161\n§ 27. Traci moc rozporządzenie.\n§ 28. Rozporządzenie wchodzi w życie z dniem ogłoszenia.\n161\nROZPORZĄDZENIE RADY MINISTRÓW\n§ 1. Urząd pobiera opłaty.",
      "Dziennik Ustaw Nr 36 — 711 — Poz. 161 i 162\n§ 2. Rozporządzenie wchodzi w życie.\n162\nROZPORZĄDZENIE RADY MINISTRÓW\n§ 1. Ustanawia się wolny obszar celny."
    ];
    const ocr = { recognizePages: async (_bytes: Uint8Array, pages: number[]) => pages.map((page) => ({ page, text: read[page - 1]!, engine: "PaddleOCR" as const })) };
    const { fetcher } = fakeEli({ "DU/1993/161": { title: "Rozporządzenie", type: "Rozporządzenie", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-12-27T10:00:00Z"), 0, ocr as never);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/1993/161", baseEli: "DU/1993/161", title: "Rozporządzenie" }, "admin");
    await settled(index);
    const record = index.currentRecord("DU/1993/161")!;
    expect(record.textSource).toBe("ocr");
    expect(splitParagraphs(record.text!).articles).toEqual({ "§1": "§ 1. Urząd pobiera opłaty.", "§2": "§ 2. Rozporządzenie wchodzi w życie." });
  });

  it("an act whose first file has only forms or a scan is held as its consolidated text (DU/1996/99)", async () => {
    const files: Record<string, string[]> = {
      "DU/1996/99": ["", "", ""],
      "DU/2021/1282": ["§ 1. Przedsiębiorstwa dokonują wpłat.\n§ 2. Rozporządzenie wchodzi w życie po upływie 5 dni."]
    };
    let asked = "";
    const pdf = { extract: async () => ({ text: "", pages: files[asked]!.length, bytes: 4, pageTexts: files[asked]! }) };
    const eli = fakeEli({
      "DU/1996/99": { title: "Rozporządzenie", type: "Rozporządzenie", status: "akt posiada tekst jednolity", textPDF: true },
      "DU/2021/1282": { title: "Obwieszczenie", type: "Obwieszczenie", status: "obowiązujący", textPDF: true }
    });
    let consolidated = true;
    const fetcher = async (url: string) => {
      asked = /acts\/(DU\/\d+\/\d+)/u.exec(url)?.[1] ?? asked;
      if (consolidated && url.endsWith("DU/1996/99/references")) return Response.json({ "Inf. o tekście jednolitym": [{ act: { ELI: "DU/2021/1282", year: 2021, pos: 1282, title: "Obwieszczenie", status: "obowiązujący" } }] });
      return eli.fetcher(url);
    };
    const run = async () => {
      const index = new CoreLawIndex(tempDir("core-law-tj-"), fetcher, pdf, () => Date.parse("2026-12-27T10:00:00Z"), 0);
      index.load(tempDir("lex-core-scan-corpus-"));
      index.addUserAct({ currentEli: "DU/1996/99", baseEli: "DU/1996/99", title: "Rozporządzenie" }, "admin");
      await settled(index);
      return index.status().acts.find((item) => item.eli === "DU/1996/99")!;
    };
    const act = await run();
    expect(act.currentEli).toBe("DU/2021/1282");
    expect(act.lastError).toBeNull();
    // No consolidated text: the scan stays named as the reason.
    consolidated = false;
    expect((await run()).lastError).toContain("skanem bez warstwy tekstowej");
  });

  it("a connection cut once is tried again in the same run; a held text stays and is not shown as an error", async () => {
    const pageTexts = ["§ 1. Rozporządzenie określa wzór.\n§ 2. Rozporządzenie wchodzi w życie."];
    const pdf = { extract: async () => ({ text: pageTexts.join("\n"), pages: 1, bytes: 4, pageTexts }) };
    const { fetcher } = fakeEli({ "DU/2015/1984": { title: "Rozporządzenie", type: "Rozporządzenie", status: "obowiązujący", textPDF: true } });
    let cuts = 1;
    const cutting = async (url: string) => {
      if (/2015\/1984/u.test(url) && (url.endsWith("text.pdf") || cuts > 1) && cuts-- > 0) throw new TypeError("terminated");
      return fetcher(url);
    };
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), cutting, pdf, () => Date.parse("2026-12-27T10:00:00Z"), 0);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2015/1984", baseEli: "DU/2015/1984", title: "Rozporządzenie" }, "admin");
    await settled(index);
    expect(index.currentRecord("DU/2015/1984")!.articleOrder).toEqual(["§1", "§2"]);
    expect(index.summary("DU/2015/1984")!.lastError).toBeNull();
    cuts = 1_000;
    await index.checkNow();
    const act = index.status().acts.find((item) => item.eli === "DU/2015/1984")!;
    expect(act.state).toBe("CHECK_DUE");
    expect(act.lastError).toContain("Połączenie z ELI zostało przerwane (terminated). Kopia zachowuje dotychczasowy tekst");
    expect(index.currentRecord("DU/2015/1984")!.articleOrder).toEqual(["§1", "§2"]);
  });

  it("a regulation with an article left by the neighbouring act stays a regulation; paragraphs printed '§ 10.1.' count", () => {
    const body = "§ 1. Rozporządzenie określa.\nArt. 2. Ustawa wchodzi w życie.\n§ 2. Zgłoszenie.\n§ 3.1. Barwny projekt.";
    expect(regulationParagraphs("Rozporządzenie", body)).toBe(true);
    expect(regulationParagraphs("Ustawa", body)).toBe(false);
    expect(regulationParagraphs("Rozporządzenie", "Art. 1. Prawo.\n§ 1. Zasady.\n§ 2. Reszta.")).toBe(false);
    expect(splitParagraphs(body).order).toEqual(["§1", "§2", "§3"]);
  });

  it("a copy from whole pages of the issue is read again once; later files and new readings are not", () => {
    const held = { extraction: 5 as const, textSource: "pdf" as const, articleOrder: [], eli: "DU/2002/1932" };
    expect(needsAnchorUpgrade(held)).toBe(true);
    expect(needsAnchorUpgrade({ ...held, ownPages: true })).toBe(false);
    expect(needsAnchorUpgrade({ ...held, eli: "DU/2012/5" })).toBe(false);
    expect(needsAnchorUpgrade({ ...held, textSource: "html" })).toBe(false);
  });

  it("an act refused for the former reason is tried again without waiting a day", async () => {
    const own = "§ 1. Rozporządzenie określa wzór.\n§ 2. Rozporządzenie wchodzi w życie.";
    let pageTexts = ["", ""];
    const pdf = { extract: async () => ({ text: pageTexts.join("\n"), pages: 2, bytes: 4, pageTexts }) };
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => pages.map((page) => ({ page, text: "rysunek" })) };
    const { fetcher } = fakeEli({ "DU/2015/1984": { title: "Rozporządzenie", type: "Rozporządzenie", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-12-24T10:00:00Z"), 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2015/1984", baseEli: "DU/2015/1984", title: "Rozporządzenie" }, "admin");
    await settled(index);
    const state = (index as unknown as { state: { acts: Record<string, { unavailable: string | null }> } }).state.acts["DU/2015/1984"]!;
    expect(state.unavailable).toContain("nie ma tekstu przepisów");
    pageTexts = [own, ""];
    await index.refresh();
    expect(index.currentRecord("DU/2015/1984")).toBeNull();
    state.unavailable = "ELI udostępnia dla tego aktu tylko skan (2 str.) bez tekstu artykułów.";
    await index.refresh();
    expect(index.currentRecord("DU/2015/1984")!.articleOrder).toEqual(["§1", "§2"]);
  });

  it("a scanned regulation is taken from ELI's HTML when it is there, without OCR (DU/1996/663)", async () => {
    let read = 0;
    const pdf = { extract: async () => ({ text: "", pages: 2, bytes: 4, pageTexts: ["", "§ 2. Koniec."] }) };
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { read += pages.length; return pages.map((page) => ({ page, text: "" })); } };
    const { fetcher } = fakeEli({ "DU/1996/663": { title: "Rozporządzenie", type: "Rozporządzenie", status: "obowiązujący", textPDF: true, textHTML: true } });
    const withHtml = async (url: string) => url.endsWith("/text.html") ? new Response("<p>§ 1. Początek.</p>\n<p>§ 2. Koniec.</p>") : fetcher(url);
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), withHtml, pdf, () => Date.parse("2026-12-24T10:00:00Z"), 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/1996/663", baseEli: "DU/1996/663", title: "Rozporządzenie" }, "admin");
    await settled(index);
    const record = index.currentRecord("DU/1996/663")!;
    expect([record.textSource, record.articleOrder, read]).toEqual(["html", ["§1", "§2"], 0]);
  });

  it("a page OCR fails on three times in a row waits a week; the other acts are not held up", async () => {
    const pdf = { extract: async () => ({ text: "", pages: 2, bytes: 4, pageTexts: ["", ""] }) };
    let now = Date.parse("2026-10-02T10:00:00Z"), calls = 0;
    const ocr = {
      recognizePages: async (_data: Uint8Array, pages: number[]) => {
        calls += 1;
        if (pages[0] === 2) throw new Error("OCR_ENGINE_TIMEOUT");
        return pages.map((page) => ({ page, text: "Artykuł 1\nTreść." }));
      }
    };
    const { fetcher } = fakeEli({ "DU/2009/858": { title: "Umowa", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => now, 0, ocr);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/2009/858", baseEli: "DU/2009/858", title: "Umowa" }, "admin");
    await settled(index);
    expect(calls).toBe(2);
    for (let i = 0; i < 4; i += 1) { now += 60 * 60 * 1000; await index.refresh(); }
    expect(calls).toBe(4); // page 1 once, page 2 three times
    now += 8 * 24 * 60 * 60 * 1000;
    await index.refresh();
    expect(calls).toBe(5);
  });

  it("a treaty of which ELI has only the issue's contents page is not held as its text (CMR)", async () => {
    const page = "POLSKIEJ RZECZYPOSPOLITEJ LUDOW-EJ\nWarszawa, dnia 14 września 1962 r. Nr 49\nTRESC,\nUMOWA MIĘDZYNARODOWA\n238 - Konwencja o umowie międzynarodowego przewozu drogowego towarów (CMR)";
    const pdf = { extract: async () => ({ text: page, pages: 1, bytes: 4, pageTexts: [page] }) };
    const { fetcher } = fakeEli({ "DU/1962/238": { title: "Konwencja o umowie międzynarodowego przewozu drogowego towarów (CMR)", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-10-02T10:00:00Z"), 0);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/1962/238", baseEli: "DU/1962/238", title: "CMR" }, "admin");
    await settled(index);
    const act = index.status().acts.find((item) => item.eli === "DU/1962/238")!;
    expect(act.state).toBe("UNAVAILABLE");
    expect(act.unavailable).toContain("ze spisem treści");
    expect(index.currentRecord("DU/1962/238")).toBeNull();
  });

  it("names a scanned PDF when no local OCR is available", async () => {
    const pdf = { extract: async () => ({ text: "", pages: 1, bytes: 4, pageTexts: [""] }) };
    const { fetcher } = fakeEli({ "DU/1965/232": { title: "Konwencja", status: "obowiązujący", textPDF: true } });
    const index = new CoreLawIndex(tempDir("lex-core-scan-"), fetcher, pdf, () => Date.parse("2026-10-02T10:00:00Z"), 0);
    index.load(tempDir("lex-core-scan-corpus-"));
    index.addUserAct({ currentEli: "DU/1965/232", baseEli: "DU/1965/232", title: "Konwencja" }, "admin");
    await settled(index);
    expect(index.summary("DU/1965/232")!.lastError).toBe("PDF w ELI jest skanem bez warstwy tekstowej, a lokalny OCR jest niedostępny.");
  });
});
