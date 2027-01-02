import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { CoreLawIndex, seedCoreLawCopy, type CoreActRecord } from "../src/core-law-index.js";
import { CoreLawToolRuntime } from "../src/core-law-tool-runtime.js";
import { LawHistory, actName, entryProvision, historyLevel, namesUnit, passages, placesChanging, setLawHistory } from "../src/law-history.js";

const dirs: string[] = [];
const open: LawHistory[] = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "law-history-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  setLawHistory(null);
  for (const store of open.splice(0)) store.close();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

// An invented act: first text of 2001, consolidated in 2010 and 2015, amended in 2012, repealed from 2020 by a new one.
const ACTS: Record<string, { title: string; type: string; status: string; promulgation: string; html?: string; raw?: Record<string, unknown> }> = {
  "DU/2001/10": {
    title: "Ustawa z dnia 5 stycznia 2001 r. o latarniach", type: "Ustawa", status: "uchylony", promulgation: "2001-01-20",
    html: "<p>Art. 1. Latarnię zapala latarnik.</p><p>Art. 2. Opłata za latarnię wynosi 10 złotych.</p>",
    raw: { entryIntoForce: "2001-02-01", repealDate: "2020-01-01", references: { "Inf. o tekście jednolitym": [{ id: "DU/2010/20" }, { id: "DU/2015/30" }], "Akty zmieniające": [{ id: "DU/2012/40", date: "2012-06-01" }, { id: "DU/2016/50", date: "2016-03-01" }], "Akty uchylające": [{ id: "DU/2019/60", date: "2020-01-01" }], "Orzeczenie TK": [{ id: "DU/2017/70" }] } }
  },
  "DU/2017/70": { title: "Wyrok Trybunału Konstytucyjnego z dnia 21 marca 2017 r.", type: "Wyrok", status: "akt jednorazowy", promulgation: "2017-04-01", html: "<p>Art. 2 ustawy z dnia 5 stycznia 2001 r. o latarniach (Dz. U. z 2015 r. poz. 30) jest niezgodny z Konstytucją.</p>" },
  "DU/2003/80": { title: "Rozporządzenie Ministra Światła z dnia 1 marca 2003 r. w sprawie knotów", type: "Rozporządzenie", status: "obowiązujący", promulgation: "2003-03-10", html: "<p>§ 1. Knot jest z bawełny.</p><p>§ 2. Rozporządzenie wchodzi w życie z dniem ogłoszenia.</p>", raw: { entryIntoForce: "2003-03-10", references: { "Podstawa prawna": [{ id: "DU/2001/10" }] } } },
  "DU/2010/20": {
    title: "Obwieszczenie Marszałka Sejmu z dnia 1 marca 2010 r. w sprawie ogłoszenia jednolitego tekstu ustawy o latarniach", type: "Obwieszczenie", status: "nieobowiązujący - nowy tekst jednolity", promulgation: "2010-03-10",
    html: "<p>Art. 1. Latarnię zapala latarnik.</p><p>Art. 2. Opłata za latarnię wynosi 20 złotych.</p>", raw: { legalStatusDate: "2010-02-15", references: { "Tekst jednolity dla aktu": [{ id: "DU/2001/10" }] } }
  },
  "DU/2015/30": {
    title: "Obwieszczenie Marszałka Sejmu z dnia 1 marca 2015 r. w sprawie ogłoszenia jednolitego tekstu ustawy o latarniach", type: "Obwieszczenie", status: "akt jednorazowy", promulgation: "2015-03-10",
    html: "<p>Art. 1. Latarnię zapala latarnik.</p><p>Art. 2. Opłata za latarnię wynosi 30 złotych.</p>", raw: { legalStatusDate: "2015-02-15", references: { "Tekst jednolity dla aktu": [{ id: "DU/2001/10" }] } }
  },
  "DU/2012/40": {
    title: "Ustawa z dnia 2 maja 2012 r. o zmianie ustawy o latarniach", type: "Ustawa", status: "akt objęty tekstem jednolitym", promulgation: "2012-05-15",
    html: "<p>Art. 1. W ustawie z dnia 5 stycznia 2001 r. o latarniach (Dz. U. z 2010 r. poz. 20) w art. 2 wyrazy „20 złotych” zastępuje się wyrazami „30 złotych”.</p><p>Art. 2. Ustawa wchodzi w życie z dniem 1 czerwca 2012 r.</p>"
  },
  "DU/2016/50": { title: "Ustawa z dnia 2 lutego 2016 r. o zmianie ustawy o latarniach", type: "Ustawa", status: "akt objęty tekstem jednolitym", promulgation: "2016-02-15", html: "<p>Art. 1. W ustawie o latarniach (Dz. U. z 2015 r. poz. 30) uchyla się art. 1.</p>" },
  "DU/2019/60": { title: "Ustawa z dnia 3 września 2019 r. o latarniach", type: "Ustawa", status: "obowiązujący", promulgation: "2019-10-01", html: "<p>Art. 1. Latarnię zapala automat.</p>", raw: { entryIntoForce: "2020-01-01" } }
};
let asked: string[] = [];
// What ELI changed since the last question: null stands for ELI not answering.
let feed: string[] | null = [];
const full = (id: string) => ({ ELI: id, title: ACTS[id]!.title, type: ACTS[id]!.type, status: ACTS[id]!.status, promulgation: ACTS[id]!.promulgation, textHTML: true, references: {}, ...ACTS[id]!.raw });
const eli = (async (url: string) => {
  const value = String(url);
  asked.push(value);
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  if (value.includes("/changes/acts?")) return feed ? json({ items: feed.map(full), totalCount: feed.length }) : new Response("", { status: 503 });
  const year = /\/acts\/DU\/(\d{4})$/u.exec(value)?.[1];
  if (year) return json({ items: Object.entries(ACTS).filter(([id]) => id.split("/")[1] === year).map(([id, act]) => ({ ELI: id, title: act.title, type: act.type, status: act.status, promulgation: act.promulgation })) });
  const act = /\/acts\/(DU\/\d{4}\/\d+)$/u.exec(value)?.[1];
  if (act && ACTS[act]) return json(full(act));
  const html = /\/acts\/(DU\/\d{4}\/\d+)\/text\.html$/u.exec(value)?.[1];
  if (html && ACTS[html]?.html) return new Response(`<html><body>${ACTS[html]!.html}</body></html>`, { headers: { "content-type": "text/html" } });
  return new Response("", { status: 404 });
}) as never;
const store = (dir = temp()) => {
  asked = [];
  const history = new LawHistory(dir, eli, () => Date.parse("2026-12-31T12:00:00Z"), 0);
  open.push(history);
  return history;
};
const record = (id: string, articles: Record<string, string>, more: Partial<CoreActRecord> = {}): CoreActRecord =>
  ({ eli: id, title: ACTS[id]?.title ?? id, type: "Ustawa", status: "obowiązujący", promulgation: ACTS[id]?.promulgation ?? "2001-01-20", textSource: "html", sourceUrl: `https://api.sejm.gov.pl/eli/acts/${id}/text.html`, fetchedAt: "2026-01-01T00:00:00Z", text: "", articles, articleOrder: Object.keys(articles), ...more }) as CoreActRecord;

describe("prawo historyczne: które akty i w jakiej kolejności", () => {
  const level = (title: string, type: string, status: string, year = 2000) => historyLevel({ title, type, status, year });
  it("dawne teksty jednolite i akty uchylone przed rozporządzeniami; obowiązujące wcale", () => {
    expect(level("Obwieszczenie w sprawie ogłoszenia jednolitego tekstu ustawy o X", "Obwieszczenie", "nieobowiązujący - nowy tekst jednolity")).toBe(1);
    expect(level("Ustawa o X", "Ustawa", "uchylony")).toBe(2);
    expect(level("Ustawa o X", "Ustawa", "akt posiada tekst jednolity")).toBe(2);
    expect(level("Rozporządzenie Prezydenta Rzeczypospolitej Kodeks handlowy.", "Rozporządzenie", "uchylony", 1934)).toBe(2);
    expect(level("Ustawa z dnia 1 maja 2000 r. o zmianie ustawy o X", "Ustawa", "akt objęty tekstem jednolitym")).toBe(3);
    expect(level("Rozporządzenie Rady Ministrów w sprawie X", "Rozporządzenie", "uchylony")).toBe(5);
    expect(level("Ustawa o X", "Ustawa", "obowiązujący")).toBe(0);
    expect(level("Uchwała w sprawie X", "Uchwała", "uchylony")).toBe(0);
  });
  it("nazwa aktu bez daty i rodzaju", () => {
    expect(actName("Ustawa z dnia 19 kwietnia 1969 r. Kodeks karny.")).toBe("Kodeks karny");
    expect(actName(ACTS["DU/2010/20"]!.title)).toBe("o latarniach");
  });
  it("długi artykuł dzielony na paragrafy składa się z powrotem co do znaku", () => {
    const text = `Art. 5.\n\n§ 1.\n\n${"a".repeat(600)}\n\n§ 2.\n\n${"b".repeat(600)}\n`;
    expect(passages(text).length).toBe(3);
    expect(passages(text).join("")).toBe(text);
  });
});

describe("prawo na dzień", () => {
  it("wybiera tekst z tamtego dnia, a zmianę po nim pokazuje z miejscem", async () => {
    const history = store();
    expect(await history.version("DU/2019/60", "2010-01-01")).toMatchObject({ state: "NOT_YET" });
    expect(await history.version("DU/2001/10", "2005-05-05")).toMatchObject({ state: "IN_FORCE", text: "DU/2001/10", amendmentsSince: [], laterAmendments: 2 });
    const version = (await history.version("DU/2015/30", "2013-01-01"))!;
    expect(version).toMatchObject({ state: "IN_FORCE", base: "DU/2001/10", text: "DU/2010/20", textAsOf: "2010-02-15" });
    expect(version.amendmentsSince.map((item) => item.eli)).toEqual(["DU/2012/40"]);
    await history.ensure(version.text);
    expect(history.record(version.text)!.articles["2"]).toContain("20 złotych");
    const { changes, unread } = await history.changesOf(version, "2");
    expect(unread).toEqual([]);
    expect(changes).toMatchObject([{ eli: "DU/2012/40", date: "2012-06-01", places: [{ article: "1" }] }]);
    expect((await history.changesOf(version, "1")).changes).toEqual([]);
    expect(await history.version("DU/2001/10", "2021-01-01")).toMatchObject({ state: "REPEALED", text: "DU/2015/30", end: "2020-01-01" });
  });
  it("ogłoszony, a jeszcze nieobowiązujący akt nie zastępuje po nazwie dawnego", async () => {
    const history = store();
    expect((await history.named("ustawa o latarniach", "2019-11-01"))?.base).toBe("DU/2001/10");
  });
  it("uchylenie rozdziału i zmiana wyrazów w całej ustawie są zmianą, choć nie wymieniają artykułu", () => {
    const act = { elis: ["DU/2010/20"], name: "o latarniach" };
    const places = (text: string) => placesChanging({ articleOrder: ["1"], articles: { "1": text } }, act, "12");
    expect(places("W ustawie o latarniach (Dz. U. poz. 20): 2) w dziale drugim: a) uchyla się rozdział IIb, b) dodaje się rozdział IIc.")).toMatchObject([{ wider: true, unit: ["rozdział", "iib"] }]);
    expect(places("W ustawie o latarniach (Dz. U. poz. 20): 5) tytuł XXX otrzymuje brzmienie: „Tytuł XXX”.")).toMatchObject([{ wider: true, unit: ["tytuł", "30"] }]);
    expect(places("W ustawie o latarniach (Dz. U. poz. 20) użyte w ustawie wyrazy „latarnik” zastępuje się wyrazami „automat”.")).toMatchObject([{ wider: true }]);
    expect(places("W ustawie o latarniach (Dz. U. poz. 20) w art. 2 ust. 1 otrzymuje brzmienie: „Użyte w ustawie określenia oznaczają: rozdział 3 uchyla się”.")).toEqual([]);
  });
  it("przepis końcowy tylko wtedy, gdy daje części przepisów własny termin; rozpoznaje w nim artykuł", () => {
    const final = (text: string) => entryProvision({ articleOrder: ["1", "31"], articles: { "1": "Art. 1. Ustawa określa.", "31": text } });
    expect(final("Art. 31. Ustawa wchodzi w życie po upływie 14 dni od dnia ogłoszenia.")).toBeNull();
    const own = final("Art. 31. Ustawa wchodzi w życie po upływie sześciu miesięcy, z wyjątkiem art. 5–9 i art. 28, który wchodzi w życie z dniem 1 stycznia 1995 r.")!;
    expect([namesUnit(own, "28"), namesUnit(own, "7"), namesUnit(own, "3")]).toEqual([true, true, false]);
  });
  it("po nazwie znajduje akt obowiązujący tamtego dnia, nie dzisiejszy", async () => {
    const history = store();
    expect((await history.named("ustawa o latarniach", "2014-01-01"))?.base).toBe("DU/2001/10");
    expect((await history.named("ustawa o latarniach", "2021-01-01"))?.base).toBe("DU/2019/60");
  });
  it("miejsce zmiany: numer pozycji aktu i artykuł, nie każda wzmianka o artykule", () => {
    const act = { elis: ["DU/2010/20"], name: "o latarniach" };
    const places = (text: string) => placesChanging({ articleOrder: ["1"], articles: { "1": text } }, act, "12").length;
    expect(places("W ustawie o latarniach (Dz. U. poz. 20) w art. 12 dodaje się ust. 3.")).toBe(1);
    expect(places("W ustawie o latarniach (Dz. U. poz. 20) w art. 120 dodaje się ust. 3.")).toBe(0);
    expect(places("W ustawie o mostach (Dz. U. poz. 200) w art. 12 dodaje się ust. 3.")).toBe(0);
  });
  it("powtórzony artykuł zapisany raz, szukanie tylko w tekście z tamtego dnia", async () => {
    const history = store();
    await history.refreshListing();
    for (const id of ["DU/2001/10", "DU/2010/20", "DU/2015/30"]) await history.ensure(id);
    const found = history.search("opłata za latarnię", "2013-01-01");
    expect(found.map((hit) => [hit.eli, hit.article])).toEqual([["DU/2010/20", "2"], ["DU/2010/20", "1"]]);
    expect(history.search("opłata za latarnię", "2021-01-01")).toEqual([]);
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(history.file, { readOnly: true });
    expect(db.prepare("SELECT count(*) AS n FROM passage").get()).toEqual({ n: 4 });
    db.close();
  });
  it("słownik zwrotów zmniejsza zapis, a tekst wraca co do znaku, także po ponownym otwarciu", () => {
    const dir = temp();
    const history = store(dir);
    const words = ["opłata", "za", "latarnię", "wynosi", "kwotę", "ustaloną", "przez", "ministra", "właściwego", "do", "spraw"];
    const many = (act: number) => Object.fromEntries(Array.from({ length: 2_500 }, (_, i) => [String(i + 1), `Art. ${i + 1}. W sprawach nieuregulowanych w ustawie stosuje się przepisy odrębne, a ${words[i % 11]} ${words[(i * 7) % 11]} ${i} ${act}.`]));
    history.keep(record("DU/2001/10", many(1)));
    history.keep(record("DU/2010/20", many(2)));
    history.keep(record("DU/2015/30", many(3)));
    history.close();
    open.length = 0;
    const again = store(dir);
    for (const [id, act] of [["DU/2001/10", 1], ["DU/2010/20", 2], ["DU/2015/30", 3]] as const) expect(again.record(id)!.articles).toEqual(many(act));
  });
  it("kolejka pobierania trzyma się wybranego zakresu i nie ponawia od razu nieudanych", async () => {
    const history = store();
    await history.refreshListing();
    expect(history.mode()).toBe("STATUTES");
    expect(history.waiting(10)[0]).toMatch(/^DU\/20(?:10\/20|15\/30)$/u);
    for (const id of history.waiting(10)) await history.ensure(id);
    expect(history.waiting(10)).toEqual([]);
    history.setMode("OFF");
    expect(history.waiting(10)).toEqual([]);
  });
});

describe("miejsca nowelizacji dotyczące artykułu", () => {
  const act = { elis: ["DU/1997/555"], name: "Kodeks postępowania karnego" };
  const amending = {
    articleOrder: ["1", "125a", "2", "3", "78a", "515¹", "4"],
    articles: {
      "1": "Art. 1. W ustawie z dnia 6 kwietnia 1990 r. o Policji po art. 125 dodaje się art. 125a w brzmieniu: „",
      "125a": "Art. 125a. Przełożony stosuje art. 263 Kodeksu postępowania karnego.”.",
      "2": "Art. 2. W ustawie o Straży Granicznej w art. 263 uchyla się ust. 2.",
      "3": "Art. 3. W ustawie z dnia 6 czerwca 1997 r. - Kodeks postępowania karnego (Dz. U. poz. 555) wprowadza się następujące zmiany: 1) po art. 78 dodaje się art. 78a w brzmieniu: „",
      "78a": "Art. 78a. § 1. Żołnierz, o którym mowa w art. 100, korzysta z „obrony” z urzędu.”; 2) w art. 263 w § 1 wyrazy „art. 12” skreśla się; 3) uchyla się art. 300–305; 4) art. 515[1] otrzymuje brzmienie: „",
      "515¹": "Art. 515[1]. Nowa treść.”; 5) w art. 607l § 3 skreśla się.",
      "4": "Art. 4. Ustawa wchodzi w życie po upływie 14 dni."
    }
  };
  it("punkty po zacytowanym brzmieniu należą do tej samej zmienianej ustawy", () => {
    for (const article of ["78a", "263", "302", "515¹", "607l"]) expect(placesChanging(amending, act, article).map((place) => place.article), article).toEqual(["3"]);
    expect(placesChanging(amending, act, "263")[0]!.excerpt).toContain("w art. 263 w § 1 wyrazy „art. 12” skreśla się");
  });
  it("odesłanie w cytowanym brzmieniu, sąsiedni artykuł i inna ustawa nie są zmianą artykułu", () => {
    for (const article of ["78", "100", "12", "515", "4"]) expect(placesChanging(amending, act, article), article).toEqual([]);
  });
});

describe("gotowa baza z wydania", () => {
  const shipped = async () => {
    const dir = temp();
    const source = store(dir);
    expect(await source.readAll(Date.now() + 20_000, 3)).toEqual({ read: 5, failed: 0, changed: 0 });
    source.close();
    open.splice(open.indexOf(source), 1);
    return gzipSync(fs.readFileSync(path.join(dir, "law-history.sqlite")));
  };
  const withPack = (pack: Buffer | null, dir = temp()) => {
    const history = new LawHistory(dir, ((url: string) => (String(url).includes("github.com") ? Promise.resolve(pack ? new Response(new Uint8Array(pack)) : new Response("", { status: 404 })) : (eli as (url: string) => Promise<Response>)(url))) as never, () => Date.parse("2026-12-31T12:00:00Z"), 0);
    open.push(history);
    return history;
  };
  it("zastępuje pustą bazę, zachowując teksty już przeniesione na tym komputerze i wybrany zakres", async () => {
    const history = withPack(await shipped());
    history.keep(record("DU/1999/7", { "1": "Art. 1. Tekst przeniesiony z tego komputera." }));
    expect(await history.takePack()).toBe(true);
    expect(history.holds("DU/2010/20")).toBe(true);
    expect(history.record("DU/1999/7")!.articles["1"]).toBe("Art. 1. Tekst przeniesiony z tego komputera.");
    expect(history.search("opłata za latarnię", "2013-01-01")[0]).toMatchObject({ eli: "DU/2010/20" });
    expect(await history.takePack()).toBe(false);
    expect(fs.readdirSync(history.directory).filter((name) => name.includes("pack"))).toEqual([]);
  });
  it("brak pliku, uszkodzony plik albo wyłączone pobieranie: baza zostaje, jaka była", async () => {
    for (const pack of [null, Buffer.from("to nie jest baza"), gzipSync("to nie jest baza")]) {
      const history = withPack(pack);
      history.keep(record("DU/1999/7", { "1": "Art. 1. Tekst." }));
      expect(await history.takePack()).toBe(false);
      expect(history.holds("DU/1999/7")).toBe(true);
    }
    const off = withPack(await shipped());
    off.setMode("OFF");
    expect(await off.takePack()).toBe(false);
  });
});

describe("paczka prawa uchylonego", () => {
  const full = async () => {
    const source = store();
    await source.readAll(Date.now() + 20_000, 3);
    return source;
  };
  it("wczytana z wierszy: te same teksty, daty i wyszukiwanie; drugie wczytanie nic nie dodaje", async () => {
    const source = await full();
    const lines = [...source.exportLines()].map((line) => (JSON.parse(line) as { law: unknown }).law);
    expect(lines).toHaveLength(source.held());
    const loaded = store();
    expect(lines.map((law) => loaded.importEntry(law))).toEqual(lines.map(() => "imported"));
    for (const { eli: id } of lines as Array<{ eli: string }>) {
      expect(loaded.record(id)).toEqual(source.record(id));
      expect(loaded.act(id)).toMatchObject({ validFrom: source.act(id)!.validFrom, validTo: source.act(id)!.validTo, meta: source.act(id)!.meta, metaAt: source.act(id)!.metaAt });
    }
    expect(loaded.search("opłata za latarnię", "2013-01-01")[0]).toMatchObject({ eli: "DU/2010/20" });
    expect(lines.map((law) => loaded.importEntry(law))).toEqual(lines.map(() => "skipped"));
    expect(loaded.importEntry({ eli: "../x", title: "t", articleOrder: ["1"], articles: { "1": "t" } })).toBe("invalid");
    expect(loaded.importEntry({ eli: "DU/2001/10", title: "t", articleOrder: ["1"], articles: {} })).toBe("invalid");
  });
  it("gotowy plik bazy: większy zastępuje i zachowuje teksty stąd, mniejszy dokłada tylko brakujące", async () => {
    const source = await full();
    const offered = source.held();
    const copy = (from: LawHistory) => {
      from.close();
      open.splice(open.indexOf(from), 1);
      const file = path.join(temp(), "plik.sqlite");
      fs.copyFileSync(from.file, file);
      return file;
    };
    const big = copy(source);
    const small = store();
    small.keep(record("DU/1999/7", { "1": "Art. 1. Tekst stąd." }));
    expect(await small.importFile(big)).toEqual({ imported: offered, skipped: 0 });
    expect(small.record("DU/1999/7")!.articles["1"]).toBe("Art. 1. Tekst stąd.");
    const other = store();
    other.keep(record("DU/1998/3", { "1": "Art. 1. Inny tekst." }));
    other.keep(record("DU/1999/7", { "1": "Art. 1. Ten już jest." }));
    expect(await small.importFile(copy(other))).toEqual({ imported: 1, skipped: 1 });
    expect(small.record("DU/1999/7")!.articles["1"]).toBe("Art. 1. Tekst stąd.");
    expect(fs.readdirSync(small.directory).filter((name) => /import|before/u.test(name))).toEqual([]);
    const broken = path.join(temp(), "zly.sqlite");
    fs.writeFileSync(broken, "SQLite format 3\0 i nic więcej");
    await expect(small.importFile(broken)).rejects.toThrow("LAW_HISTORY_FILE_INVALID");
    expect(small.held()).toBe(offered + 2);
  });
});

describe("przenoszenie z bazy prawa obowiązującego", () => {
  const copy = (acts: Record<string, unknown>, files: CoreActRecord[], dir = temp()) => {
    fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ acts, blockedUntil: null, adopted: Object.keys(acts).map((eli) => ({ eli, title: "Ustawa o latarniach", domain: "test", addedAt: "2026-01-01T00:00:00Z" })) }));
    for (const item of files) fs.writeFileSync(path.join(dir, `${item.eli.replaceAll("/", "_")}.json`), JSON.stringify(item));
    return dir;
  };
  const state = (more: Record<string, unknown>) => ({ title: "Ustawa o latarniach", status: "obowiązujący", textSource: "html", articleCount: 2, fetchedAt: "2026-01-01T00:00:00Z", ...more });
  const old = record("DU/2010/20", { "1": "Art. 1. Latarnię zapala latarnik.", "2": "Art. 2. Opłata wynosi 20 złotych." });
  const fresh = record("DU/2015/30", { "1": "Art. 1. Latarnię zapala latarnik.", "2": "Art. 2. Opłata wynosi 30 złotych." });
  const open2 = (dir: string, history: LawHistory) => {
    const index = new CoreLawIndex(dir, eli, undefined, () => Date.parse("2026-12-31T12:00:00Z"), 0, null);
    index.load(dir, null as never);
    index.onRetired = (item) => history.keep(item);
    return index;
  };

  it("zastąpiony tekst przechodzi do bazy historycznej i nie wraca z kopii z instalatora", async () => {
    const history = store();
    const acts = { "DU/2010/20": state({ currentEli: "DU/2015/30" }) };
    const dir = copy(acts, [old, fresh]);
    expect(await open2(dir, history).retireReplaced()).toEqual(["DU/2010/20"]);
    expect(fs.existsSync(path.join(dir, "DU_2010_20.json"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "DU_2015_30.json"))).toBe(true);
    expect(history.record("DU/2010/20")!.articles["2"]).toBe("Art. 2. Opłata wynosi 20 złotych.");
    seedCoreLawCopy(dir, copy(acts, [old, fresh]));
    expect(fs.existsSync(path.join(dir, "DU_2010_20.json"))).toBe(false);
  });
  it("przeniesiony tekst dostaje w tle daty obowiązywania, także gdy pobieranie z wyprzedzeniem jest wyłączone", async () => {
    const history = store();
    history.keep(old);
    history.setMode("OFF");
    await history.refreshListing();
    for (let i = 0; i < 100 && !history.act("DU/2010/20")?.validTo; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(history.act("DU/2010/20")).toMatchObject({ validFrom: "2010-03-10", validTo: "2015-03-10" });
    expect(history.status()).toMatchObject({ mode: "OFF", running: false });
  });
  it("akt uchylony od dziś albo wcześniej wypada z szukania prawa obowiązującego; uchylony z datą przyszłą zostaje", async () => {
    const history = store();
    const repealed = (date: string) => state({ currentEli: "DU/2015/30", status: "uchylony", repealedBy: [{ eli: "DU/2019/60", title: null, date }] });
    const now = open2(copy({ "DU/2015/30": repealed("2026-12-01") }, [fresh]), history);
    await now.prepareSearch();
    expect(now.search("opłata za latarnię", { limit: 5 }).length).toBeGreaterThan(0);
    expect(await now.retireReplaced()).toEqual(["DU/2015/30"]);
    await now.prepareSearch();
    expect(now.search("opłata za latarnię", { limit: 5 })).toEqual([]);
    expect(now.currentRecord("DU/2015/30")).toBeTruthy();
    expect(await now.retireReplaced()).toEqual([]);
    const later = open2(copy({ "DU/2015/30": repealed("2027-06-01") }, [fresh]), history);
    expect(await later.retireReplaced()).toEqual([]);
    await later.prepareSearch();
    expect(later.search("opłata za latarnię", { limit: 5 }).length).toBeGreaterThan(0);
  });
  it("narzędzia: bez daty prawo dzisiejsze, z datą dawne, z oznaczeniem", async () => {
    const history = store();
    const index = open2(copy({ "DU/2015/30": state({ currentEli: "DU/2015/30" }) }, [fresh]), history);
    const tools = new CoreLawToolRuntime(index);
    const call = async (name: string, input: Record<string, unknown>) => {
      const [result] = await tools.runTools([{ id: "1", name, input }] as never);
      return JSON.parse(result!.content) as Record<string, any>;
    };
    expect((await call("read_core_law_article", { act: "DU/2015/30", article: "2" })).text).toContain("30 złotych");
    setLawHistory(history);
    const past = await call("read_core_law_article", { act: "DU/2015/30", article: "2", date: "2013-01-01" });
    expect(past).toMatchObject({ status: "OK_ON_DATE", eli: "DU/2010/20", changesToArticle: [{ eli: "DU/2012/40", inForceFrom: "2012-06-01" }] });
    expect(past.text).toContain("20 złotych");
    expect(past.instruction).toContain("nie dzisiejsze");
    expect(await call("read_core_law_article", { act: "DU/2019/60", article: "1", date: "2019-11-01" })).toMatchObject({ status: "ANNOUNCED_NOT_IN_FORCE_ON_DATE", actInForceFrom: "2020-01-01" });
    // A ruling naming the article and published after the text; a regulation issued under an act repealed since.
    const ruled = await call("read_core_law_article", { act: "DU/2001/10", article: "2", date: "2018-06-01" });
    expect(ruled.tribunalRulingsSinceText).toMatchObject([{ eli: "DU/2017/70", published: "2017-04-01" }]);
    expect((await call("read_core_law_article", { act: "DU/2001/10", article: "1", date: "2018-06-01" })).tribunalRulingsSinceText).toBeUndefined();
    expect(await call("read_core_law_article", { act: "DU/2003/80", article: "§1", date: "2021-01-01" })).toMatchObject({ enablingActsRepealed: [{ eli: "DU/2001/10", date: "2020-01-01" }] });
    expect((await call("read_core_law_article", { act: "DU/2003/80", article: "§1", date: "2018-06-01" })).enablingActsRepealed).toBeUndefined();
    expect(await call("read_core_law_article", { act: "DU/2001/10", article: "2", date: "2021-01-01" })).toMatchObject({ status: "REPEALED_ON_DATE", actRepealedFrom: "2020-01-01" });
    expect((await call("search_core_law", { query: "opłata za latarnię", date: "2013-01-01" })).hits[0]).toMatchObject({ eli: "DU/2010/20", article: "2" });
  });
});

describe("codzienne uzupełnianie zmianami z ELI", () => {
  const NEW = "DU/2026/90";
  const DAY = 24 * 3_600_000;
  let clock = Date.parse("2026-12-30T02:00:00Z");
  const daily = () => {
    clock = Date.parse("2026-12-30T02:00:00Z");
    feed = [];
    asked = [];
    const history = new LawHistory(temp(), eli, () => clock, 0);
    open.push(history);
    return history;
  };
  const kept = { ...ACTS["DU/2019/60"]! };
  afterEach(() => {
    feed = [];
    delete ACTS[NEW];
    ACTS["DU/2019/60"] = { ...kept };
  });
  const repeal = () => {
    ACTS[NEW] = { title: "Ustawa z dnia 1 grudnia 2026 r. o oświetleniu", type: "Ustawa", status: "obowiązujący", promulgation: "2026-12-30", html: "<p>Art. 1. Światło jest stałe.</p>", raw: { references: { "Akty uchylone": [{ id: "DU/2019/60" }] } } };
    ACTS["DU/2019/60"] = { ...kept, status: "uchylony", raw: { ...kept.raw, repealDate: "2026-12-31", references: { "Akty uchylające": [{ id: NEW, date: "2026-12-31" }] } } };
  };

  it("akt uchylony od wczoraj dochodzi bez ponownego czytania całej listy i tekstów już posiadanych", async () => {
    const history = daily();
    await history.readAll(Date.now() + 60_000, 2);
    expect(history.search("latarnię zapala automat", "2021-01-01").some((hit) => hit.eli === "DU/2019/60")).toBe(false);
    repeal();
    feed = ["DU/2019/60", NEW];
    clock += DAY;
    asked = [];
    const second = await history.readAll(Date.now() + 60_000, 2);
    expect(second.read).toBe(1);
    expect(asked.filter((url) => /\/acts\/DU\/\d{4}$/u.test(url))).toEqual([]);
    expect(asked.filter((url) => url.endsWith("/text.html")).map((url) => url.split("/acts/")[1])).toEqual(["DU/2019/60/text.html"]);
    expect(await history.version("DU/2019/60", "2026-12-31")).toMatchObject({ state: "REPEALED", end: "2026-12-31" });
    asked = [];
    expect(await history.readAll(Date.now() + 60_000, 2)).toMatchObject({ read: 0 });
    expect(asked).toEqual([]);
  });

  it("posiadany tekst dostaje nową datę końca, także gdy na liście zmian jest tylko akt uchylający", async () => {
    const history = daily();
    await history.readAll(Date.now() + 60_000, 2);
    await history.version("DU/2019/60", "2026-12-31");
    repeal();
    feed = [NEW];
    clock += DAY;
    expect((await history.readAll(Date.now() + 60_000, 2)).changed).toBeGreaterThan(0);
    expect(await history.version("DU/2019/60", "2026-12-31")).toMatchObject({ state: "REPEALED" });
  });

  it("gdy ELI nie odda listy zmian, budowa kończy się błędem, a pytanie użytkownika ma odpowiedź z posiadanej bazy", async () => {
    const history = daily();
    await history.readAll(Date.now() + 60_000, 2);
    feed = null;
    clock += DAY;
    await expect(history.readAll(Date.now() + 1_000, 1)).rejects.toThrow(/ELI_CHANGES_HTTP_503/u);
    expect(await history.version("DU/2001/10", "2013-01-01")).toMatchObject({ state: "IN_FORCE", text: "DU/2010/20" });
  });
});
