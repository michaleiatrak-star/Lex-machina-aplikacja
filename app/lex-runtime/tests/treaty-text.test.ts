import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CoreLawIndex, needsAnchorUpgrade, splitArticles } from "../src/core-law-index.js";
import { findMszTreaty, MSZ_SEARCH, mszTreatyFile, signingDates } from "../src/eli/msz-treaties.js";
import { consecutiveHeadings, isTreaty, linesByColumn, polishPart, treatyHeading, polishTextWhole, foreignPage, translationProbes } from "../src/eli/treaty-text.js";

const roots: string[] = [];
afterEach(() => {
  while (roots.length) fs.rmSync(roots.pop()!, { recursive: true, force: true });
});

const column = (prefix: string, left: number, count: number, top = 100) =>
  Array.from({ length: count }, (_, index) => ({ text: `${prefix}${index + 1}`, box: [left, top + index * 20 + (left ? 3 : 0), left + 400, top + index * 20 + 18] as [number, number, number, number] }));

describe("reading order of a scanned page", () => {
  it("reads one column after the other, a title across the page before both", () => {
    const left = column("l", 0, 8);
    const right = column("p", 450, 8);
    const mixed = left.flatMap((line, index) => [line, right[index]!]);
    const title = { text: "TYTUŁ", box: [100, 20, 750, 40] as [number, number, number, number] };
    expect(linesByColumn([title, ...mixed])).toEqual(["TYTUŁ", ...left.map((line) => line.text), ...right.map((line) => line.text)]);
  });

  it("a heading across the page divides the columns into an upper and a lower part", () => {
    const upper = [...column("a", 0, 6), ...column("b", 450, 6)];
    const lower = [...column("c", 0, 6, 400), ...column("d", 450, 6, 400)];
    const heading = { text: "CZĘŚĆ II", box: [100, 300, 750, 320] as [number, number, number, number] };
    const read = linesByColumn([...lower, heading, ...upper]);
    expect(read.map((text) => text[0]).join("")).toBe("aaaaaabbbbbbCccccccdddddd");
  });

  it("three columns in order; one column and lines without boxes unchanged", () => {
    const narrow = (prefix: string, left: number) => column(prefix, left, 6).map((line) => ({ ...line, box: [left, line.box[1], left + 250, line.box[3]] as [number, number, number, number] }));
    expect(linesByColumn([...narrow("z", 600), ...narrow("x", 0), ...narrow("y", 300)]).map((text) => text[0]).join("")).toBe("xxxxxxyyyyyyzzzzzz");
    const one = column("w", 0, 12);
    expect(linesByColumn(one)).toEqual(one.map((line) => line.text));
    expect(linesByColumn([{ text: "b" }, { text: "a" }])).toEqual(["b", "a"]);
  });
});

describe("Polish text of a treaty", () => {
  it("drops the foreign columns, keeps foreign words inside the Polish text", () => {
    const polish = ["Artykuł 1", "1. Konwencja niniejsza ma zastosowanie do przewozu", "międzynarodowego osób, bagażu lub towarów,", "na podstawie czarteru (charter by demise)."];
    const english = ["Article 1", "1. This Convention applies to all international carriage", "of persons, baggage or cargo performed by the carrier", "for reward and to any gratuitous carriage of the same."];
    const french = ["Article 1er", "1. La présente convention s’applique à tout transport", "international de personnes, de bagages ou de marchandises", "effectué par aéronef dans les conditions prévues."];
    const next = ["Artykuł 2", "Umowa nie ma zastosowania do przesyłek pocztowych."];
    expect(polishPart([...polish, ...english, ...french, ...next].join("\n"))).toBe([...polish, ...next].join("\n"));
    expect(polishPart(polish.join("\n"))).toBe(polish.join("\n"));
  });

  it("headings of a scan: joined, spaced, in Roman numerals and in words", () => {
    expect(["Artykuł8", "Artyku ł 10", "Artykuł IV", "Artykuł pierwszy", "Artykuł XVIII."].map(treatyHeading)).toEqual(["Artykuł 8", "Artykuł 10", "Artykuł 4 (IV)", "Artykuł 1 (pierwszy)", "Artykuł 18 (XVIII)"]);
    expect(["Ariykuł 37", "A rtyku } 41", "Article 4", "Aneks 5"].map(treatyHeading)).toEqual(["Artykuł 37", "Artykuł 41", "Article 4", "Aneks 5"]);
    expect(["Art 2", "Art, 3.", "Art. 12."].map(treatyHeading)).toEqual(["Art. 2.", "Art. 3.", "Art. 12."]);
    expect(treatyHeading("Artykuł 8 ust. 2 stosuje się")).toBe("Artykuł 8 ust. 2 stosuje się");
  });

  it("a protocol's sentence about the convention's article is not its own heading", () => {
    const { articles } = splitArticles("Artykuł 4\nArtykuł 9 konwencji otrzymuje brzmienie:\nKonwencja nie narusza umów.\nArtykuł 5\nWchodzi w życie.\nArtykuł 9\n1. Ratyfikacja.");
    expect(articles["4"]).toContain("Artykuł 9 konwencji otrzymuje brzmienie");
    expect(articles["9"]).toBe("Artykuł 9\n1. Ratyfikacja.");
  });

  it("a statute is not a treaty", () => {
    expect(isTreaty({ title: "Konwencja o umowie…", type: "Konwencja" })).toBe(true);
    expect(isTreaty({ title: "Protokół do Konwencji…", type: "Umowa międzynarodowa" })).toBe(true);
    expect(isTreaty({ title: "Ustawa o ratyfikacji Konwencji", type: "Ustawa" })).toBe(false);
    expect(isTreaty({ title: "Karta Nauczyciela", type: "Ustawa" })).toBe(false);
  });
});

const TITLE = "Konwencja o umowie międzynarodowego przewozu drogowego towarów (CMR) i Protokół podpisania, sporządzone w Genewie dnia 19 maja 1956 r.";
const entry = (publication: string, id: number, label = "tekst polski angielski francuski") =>
  `<input name="tytulUmowy"><b>Tytuł umowy: </b></td><td class='tdSch2'>Konwencja</td></tr><tr><td class='tdSch1'><b>Publikacja umowy: </b></td><td class='tdSch2'>${publication}</td></tr><tr><td class='tdSch1'>${label}</td><td class='tdSch2'><b><a class='scheme1' href='getFile.php?action=getfile;0&iddok=${id}'>pobierz</a></b></td></tr>`;

describe("MSZ treaty base", () => {
  it("takes the Polish file only for the same Dz.U. publication", () => {
    expect(signingDates(TITLE)).toEqual(["19-05-1956"]);
    const file = mszTreatyFile(entry("1962/49/239", 1) + entry("1962/49/238", 10705), "DU/1962/238");
    expect(file).toEqual({ url: "https://traktaty.msz.gov.pl/getFile.php?action=getfile;0&iddok=10705", languages: 3 });
    expect(mszTreatyFile(entry("2019/1487", 5, "tekst polski"), "DU/2019/1487")?.languages).toBe(1);
    expect(mszTreatyFile(entry("1962/49/238", 7, "tekst angielski"), "DU/1962/238")).toBeNull();
  });

  it("one request for a treaty found by its date; a refusal of the site ends the search", async () => {
    let asked = 0;
    const found = await findMszTreaty(async () => { asked += 1; return new Response(entry("1962/49/238", 10705)); }, { eli: "DU/1962/238", title: TITLE });
    expect([asked, found?.languages]).toEqual([1, 3]);
    asked = 0;
    await expect(findMszTreaty(async () => { asked += 1; return new Response("<html>Request unsuccessful</html>"); }, { eli: "DU/1962/238", title: TITLE })).rejects.toThrow("MSZ_REFUSED");
    expect(asked).toBe(1);
  });
});

describe("MSZ treaty base: its date differs from ELI's title", () => {
  it("asks for the days around the date, the Dz.U. publication decides", async () => {
    const asked: string[] = [];
    const base = async (_url: string, init?: RequestInit) => {
      const form = new URLSearchParams(String(init?.body));
      asked.push(`${form.get("dataOD")} ${form.get("dataDO")}`);
      return new Response(entry("1977/38/169", 15293) + entry("1977/38/167", 15291) + entry("1994/23/80", 15292));
    };
    const title = "Międzynarodowy Pakt Praw Obywatelskich i Politycznych otwarty do podpisu w Nowym Jorku dnia 19 grudnia 1966 r.";
    expect((await findMszTreaty(base, { eli: "DU/1977/167", title }))?.url).toContain("iddok=15291");
    expect(asked).toEqual(["12-12-1966 26-12-1966"]);
    asked.length = 0;
    expect(await findMszTreaty(base, { eli: "DU/1977/999", title: "Umowa sporządzona dnia 1 stycznia 1970 r." })).toBeNull();
    expect(asked[0]).toBe("25-12-1969 08-01-1970");
  });
});

describe("a treaty ELI does not publish", () => {
  const polishPage = (from: number) => [`Artykuł${from}`, "1. Przewoźnik odpowiada za całkowite lub częściowe zaginięcie towaru.", `Artyku ł ${from + 1}`, "Osoba uprawniona może żądać odszkodowania od przewoźnika."].join("\n");
  const foreignPage = ["Article 1", "The carrier shall be liable for the total loss of the goods.", "Article 2", "The person entitled to the goods may claim compensation."].join("\n");
  const scan = [polishPage(1), polishPage(3), foreignPage, foreignPage, foreignPage, foreignPage];

  async function fetched(msz: (url: string) => Response) {
    const store = fs.mkdtempSync(path.join(os.tmpdir(), "lex-treaty-"));
    roots.push(store);
    const read: number[] = [];
    const urls: string[] = [];
    const index = new CoreLawIndex(
      store,
      async (url) => {
        urls.push(url);
        if (url.startsWith("https://traktaty.msz.gov.pl/")) return msz(url);
        if (/\/references$/u.test(url)) return Response.json({});
        if (/text\.pdf$/u.test(url)) return new Response("%PDF-eli");
        return Response.json({ title: TITLE, type: "Konwencja", status: "obowiązujący", textPDF: true, textHTML: false });
      },
      { extract: async (data: Uint8Array) => (Buffer.from(data).toString().endsWith("eli") ? { text: "", pages: 1, bytes: 8, pageTexts: ["DZIENNIK USTAW 14 września 1962 r. Nr 49 T R E Ś Ć: Poz. 238 — Konwencja o umowie międzynarodowego przewozu drogowego towarów 238 Konwencja o umowie CMR, tekst w załączniku do numeru niniejszego, strona ze spisem treści numeru."] } : { text: "", pages: 6, bytes: 8, pageTexts: scan.map(() => "") }) } as never,
      () => Date.parse("2026-12-24T12:00:00Z"),
      0,
      { recognizePages: async (_data: Uint8Array, pages: number[]) => pages.map((page) => (read.push(page), { page, text: scan[page - 1]! })) } as never
    );
    const record = await (index as unknown as { fetchAct(eli: string): Promise<{ articleOrder: string[]; articles: Record<string, string>; sourceUrl: string; textSource: string; text: string }> }).fetchAct("DU/1962/238").catch((error: Error) => error);
    return { record, read, urls };
  }

  it("reads the MSZ scan in Polish and stops at the translations", async () => {
    const { record, read, urls } = await fetched((url) => (url.includes("getFile") ? new Response("%PDF-msz") : new Response(entry("1962/49/238", 10705))));
    expect(record).toMatchObject({ articleOrder: ["1", "2", "3", "4"], textSource: "ocr", sourceUrl: "https://traktaty.msz.gov.pl/getFile.php?action=getfile;0&iddok=10705" });
    expect((record as { text: string }).text).not.toContain("carrier");
    expect(read).toEqual([1, 2, 3, 4]);
    expect(urls.filter((url) => url.includes("msz.gov.pl"))).toHaveLength(2);
  });

  it("a held copy with the announcement page only is asked for once in the MSZ base", () => {
    const held = { title: "Protokół zmieniający Konwencję", type: "Protokół", textSource: "pdf" as const, articleOrder: [], pages: 1 };
    expect(needsAnchorUpgrade(held)).toBe(true);
    expect(needsAnchorUpgrade({ ...held, mszChecked: MSZ_SEARCH })).toBe(false);
    // Asked the way of an earlier version, which looked for the title's date only.
    expect(needsAnchorUpgrade({ ...held, mszChecked: true })).toBe(true);
    expect(needsAnchorUpgrade({ ...held, title: "Rozporządzenie", type: "Rozporządzenie" })).toBe(false);
  });

  it("says as before that ELI has no text when the base has none or refuses", async () => {
    for (const reply of [() => new Response("", { status: 503 }), () => new Response('<input name="tytulUmowy">')]) {
      const { record } = await fetched(reply);
      expect(String(record)).toContain("ELI udostępnia tylko stronę numeru Dz.U.");
    }
  });
});

describe("the Polish text of a treaty is whole", () => {
  const own = (size: number) => Array.from({ length: size }, () => "Państwo przyjmujące zapewnia ochronę urzędu konsularnego oraz jego członków, jeżeli konwencja tak stanowi.").join("\n");
  const foreign = (size: number) => Array.from({ length: size }, () => "The receiving State shall ensure the protection of the consular post and of its members.").join("\n");
  const pages = (polish: number, density: number, read: number) => [...Array.from({ length: polish }, () => own(density)), ...Array.from({ length: read }, () => foreign(20))];
  it("under translations set wider: 14 pages of 89 in three languages (DU/1982/98)", () => {
    expect(polishTextWhole(pages(14, 70, 2), 89, 3)).toBe(false);
    expect(polishTextWhole(pages(14, 70, 3), 89, 3)).toBe(true);
  });
  it("not when more Polish text may follow, nor in a text of one language", () => {
    expect(polishTextWhole(pages(5, 70, 6), 89, 3)).toBe(false);
    expect(polishTextWhole(pages(14, 20, 6), 89, 3)).toBe(false);
    expect(polishTextWhole(pages(14, 70, 6), 89, 1)).toBe(false);
    expect(polishTextWhole([...pages(14, 70, 6), own(70)], 89, 3)).toBe(false);
  });
  it("in pages of one size, as before", () => expect(polishTextWhole(pages(10, 20, 2), 30, 3)).toBe(true));
  it("another alphabet is another language; a list of names or numbers is not", () => {
    expect(foreignPage("311. Рудка\n312. Рудня\n313. Ружин")).toBe(true);
    expect(foreignPage("20. Antoniówka (tomaszowski)\n21. Antopol\n22. Arusin\n23. Hola")).toBe(false);
  });
  it("of an unknown number of languages is tried through the rest of the file, the last page included", () => {
    expect(translationProbes(pages(150, 5, 2), 502)).toBeNull();
    const probes = translationProbes(pages(150, 5, 3), 502)!;
    expect([probes.length, probes[0]! > 153, probes.at(-1)]).toEqual([12, true, 502]);
    // A short rest is simply read.
    expect(translationProbes(pages(10, 5, 3), 30)).toBeNull();
  });
});

describe("Roman headings of a scan", () => {
  it("are read despite a misread letter", () => {
    expect(["Artykuł lI", "Artyku}XV", "Artvkul XXIII.", "ArtykulII", "Artykuł XIV", "Artykuł |V"].map(treatyHeading)).toEqual([
      "Artykuł 2 (II)", "Artykuł 15 (XV)", "Artykuł 23 (XXIII)", "Artykuł 2 (II)", "Artykuł 14 (XIV)", "Artykuł 4 (IV)"
    ]);
    for (const line of ["Artykuł 11", "Aneks I", "Artykuł IIX", "Artykuł ten", "Akty I", "Aktualny C"]) expect(treatyHeading(line)).toBe(line);
  });
  it("one repeating the number before it is the missing one, only when the next shows the gap", () => {
    const heads = (...ids: string[]) => consecutiveHeadings([ids.slice(0, 2).join("\nT.\n"), ids.slice(2).join("\nT.\n")]).join("\n").split("\n").filter((line) => line !== "T.");
    expect(heads("Artykuł 1 (pierwszy)", "Artykuł 1 (I)", "Artykuł 3 (III)")).toEqual(["Artykuł 1 (pierwszy)", "Artykuł 2", "Artykuł 3 (III)"]);
    const quoted = ["Artykuł 5 (V)", "Artykuł 5 (V)", "Artykuł 6 (VI)"];
    expect(heads(...quoted)).toEqual(quoted);
  });
});
