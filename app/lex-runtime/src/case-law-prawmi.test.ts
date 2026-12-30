import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { CaseLawDatabase } from "./case-law-db.js";
import { prawmiCourtType, prawmiDate, prawmiRuling, prawmiSitemap, prawmiSourceOf } from "./case-law-prawmi.js";
import { CASE_LAW_ADAPTERS, prawmiStage, runAdapter, withSecondary, type SyncAdapter, type SyncFetch } from "./case-law-sync.js";

process.env.LEX_SYNC_RETRY_MS = "1";
vi.mock("./eli/check-browser.js", async (original) => ({ ...(await original<typeof import("./eli/check-browser.js")>()), openCheckBrowser: async () => null }));

const fixtures = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../tests/fixtures/prawmi");
const page = (slug: string) => fs.readFileSync(path.join(fixtures, `${slug}.html`), "utf8");
const database = () => new CaseLawDatabase(fs.mkdtempSync(path.join(os.tmpdir(), "lex-prawmi-")));
const now = () => new Date("2026-12-09T12:00:00Z");
const sitemap = (...slugs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${slugs
    .map((slug) => `<url><loc>https://prawmi.pl/orzeczenie/${slug}</loc><lastmod>2026-09-03</lastmod><changefreq>yearly</changefreq></url>`)
    .join("")}</urlset>`;

describe("PrawMi: pages and sitemap", () => {
  it("reads the sitemap's rulings", () => {
    expect(prawmiSitemap(sitemap("iv-ko-74-26", "v-kk-356-26"))).toEqual([
      { slug: "iv-ko-74-26", lastmod: "2026-09-03" },
      { slug: "v-kk-356-26", lastmod: "2026-09-03" }
    ]);
  });

  it("an NSA ruling: fields, glued judges, the official HTML text", () => {
    const ruling = prawmiRuling(page("ii-fsk-432-23"), "ii-fsk-432-23")!;
    expect(ruling).toMatchObject({
      source: "PRAWMI",
      sourceId: "ii-fsk-432-23",
      court: "Naczelny Sąd Administracyjny",
      courtType: "ADMINISTRATIVE",
      division: null,
      signatures: ["II FSK 432/23"],
      date: "2025-12-05",
      kind: "wyrok",
      url: "https://prawmi.pl/orzeczenie/ii-fsk-432-23"
    });
    expect(ruling.judges).toEqual(["Jan Grzęda", "Paweł Kowalski", "Tomasz Kolanowski"]);
    expect(ruling.text).toMatch(/^Sentencja\nNaczelny Sąd Administracyjny w składzie/u);
    expect(ruling.text).not.toMatch(/<|Rozwiń pełny tekst/u);
  });

  it("an SP ruling: the date is the ruling's, not the publication time; xPart XML as lines", () => {
    const ruling = prawmiRuling(page("i-aca-1578-22"), "i-aca-1578-22")!;
    expect(ruling).toMatchObject({ court: "Sąd Apelacyjny w Poznaniu", courtType: "COMMON", signatures: ["I ACa 1578/22"], date: "2024-05-08", legalBases: ["art.385(1) kc"] });
    expect(ruling.judges).toEqual(["Bogdan Wysocki"]);
    expect(ruling.keywords).toEqual(["Klauzule niedozwolone", "Kredyt walutowy", "Konsument"]);
    expect(ruling.text).toMatch(/Sygn\. akt I ACa 1578\/22\n/u);
    expect(ruling.text).toMatch(/\nUZASADNIENIE\n/u);
    expect(ruling.text).not.toMatch(/xPart|<\?xml|xText/u);
  });

  it("an SN ruling: division, judges once", () => {
    const ruling = prawmiRuling(page("iii-kk-326-26"), "iii-kk-326-26")!;
    expect(ruling).toMatchObject({ courtType: "SUPREME", division: "Izba Karna Wydział III", date: "2026-09-03", kind: "postanowienie SN" });
    expect(ruling.judges).toEqual(["SSN Piotr Mirek"]);
    expect(ruling.text).toMatch(/Mając powyższe na uwadze, Sąd Najwyższy orzekł jak w sentencji\./u);
  });

  it("dates and court types", () => {
    expect(prawmiDate("2025-12-05", "")).toBe("2025-12-05");
    expect(prawmiDate("2024-08-08 19:30:04.0 CEST", "WYROK\nDnia 8 maja 2024 r.\nSąd")).toBe("2024-05-08");
    expect(prawmiDate("2024-08-08 19:30:04.0 CEST", "bez daty")).toBe("2024-08-08");
    expect(prawmiCourtType("Wojewódzki Sąd Administracyjny w Gliwicach")).toBe("ADMINISTRATIVE");
    expect(prawmiCourtType("Sąd Rejonowy w Kielcach")).toBe("COMMON");
    expect(prawmiRuling("<html><body>Nie znaleziono</body></html>", "x")).toBeNull();
  });
});

describe("PrawMi: sync with official sources first", () => {
  const pages: Record<string, string> = {
    "ii-fsk-432-23": page("ii-fsk-432-23"),
    "iii-kk-326-26": page("iii-kk-326-26"),
    "i-aca-1578-22": page("i-aca-1578-22")
  };
  const fetcherFor = (seen: string[]): SyncFetch => async (url) => {
    const target = String(url);
    seen.push(target);
    if (target.endsWith("sitemap-rulings?page=1")) return new Response(sitemap("ii-fsk-432-23", "iii-kk-326-26"));
    if (target.endsWith("sitemap-rulings?page=2")) return new Response(sitemap("i-aca-1578-22"));
    if (target.includes("sitemap-rulings")) return new Response(sitemap());
    const slug = target.split("/orzeczenie/")[1] ?? "";
    return pages[slug] ? new Response(pages[slug], { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 });
  };

  const stages = async (db: CaseLawDatabase, seen: string[]) => {
    for (const target of ["CBOSA", "SN", "SP"] as const) {
      const run = await runAdapter(prawmiStage(target), db, fetcherFor(seen), 20, 0, now);
      expect(run.error).toBeUndefined();
    }
  };

  it("runs when the official source breaks off, not only after its whole download (user 2026-12-10)", async () => {
    const official = (run: SyncAdapter["run"]): SyncAdapter => withSecondary({ source: "SN", label: "SN", progress: () => "", run });
    const diagnose = async () => "diagnoza";
    // The official portal resets the connection: PrawMi is read in the same run, on its own connection.
    const db = database();
    const broken = await runAdapter(official(async () => {
      throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNRESET" } });
    }), db, fetcherFor([]), 20, 0, now, null, diagnose);
    expect(broken.error).toMatch(/ECONNRESET|fetch failed/u);
    expect(broken.secondary?.error).toBeUndefined();
    expect(db.holds("SN", "prawmi-iii-kk-326-26")).toBe(true);
    // The portal waits for the user's check: PrawMi too.
    const waitingDb = database();
    const waiting = await runAdapter(official(async (ctx) => {
      ctx.waiting = "czeka na sn.pl";
    }), waitingDb, fetcherFor([]), 20, 0, now, null, diagnose);
    expect(waiting.secondary).toBeDefined();
    expect(waitingDb.holds("SN", "prawmi-iii-kk-326-26")).toBe(true);
    // A run that only spent its budget on the official download: PrawMi waits as before.
    const busyDb = database();
    const busy = await runAdapter(official(async (ctx) => {
      ctx.requests = ctx.budget;
    }), busyDb, fetcherFor([]), 20, 0, now, null, diagnose);
    expect(busy.secondary).toBeUndefined();
    expect(busyDb.holds("SN", "prawmi-iii-kk-326-26")).toBe(false);
    // A failure of the content (not of the connection) does not start it either.
    const bugDb = database();
    const bug = await runAdapter(official(async () => {
      throw new Error("SN_PARSE_FAILED");
    }), bugDb, fetcherFor([]), 20, 0, now, null, diagnose);
    expect(bug.secondary).toBeUndefined();
  });

  it("is no base of its own: a stage of the SN, CBOSA and SP builds", () => {
    expect(CASE_LAW_ADAPTERS.map((adapter) => adapter.source)).not.toContain("PRAWMI");
    expect(prawmiSourceOf("ii-fsk-432-23")).toBe("CBOSA");
    expect(prawmiSourceOf("i-sa-wa-1234-21")).toBe("CBOSA");
    expect(prawmiSourceOf("iii-kk-326-26")).toBe("SN");
    expect(prawmiSourceOf("i-aca-1578-22")).toBe("SP");
    expect(prawmiSourceOf("ii-cz-12-20")).toBeNull();
  });

  it("stores each ruling in its court's base as secondary, skips one held officially, and completes the pass", async () => {
    const db = database();
    db.upsert({ source: "CBOSA", sourceId: "ABC", court: "NSA", courtType: "ADMINISTRATIVE", division: null, signatures: ["II FSK 432/23"], date: "2025-12-05", kind: "wyrok", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null }, prawmiRuling(page("ii-fsk-432-23"), "ii-fsk-432-23")!.text!.replace(/\s+/gu, " "), []);
    const seen: string[] = [];
    await stages(db, seen);
    expect(db.holds("CBOSA", "prawmi-ii-fsk-432-23")).toBe(false);
    expect(db.holds("SN", "prawmi-iii-kk-326-26")).toBe(true);
    expect(db.holds("SP", "prawmi-i-aca-1578-22")).toBe(true);
    expect(db.secondaryCount("SN")).toBe(1);
    expect(db.copies("SN")).toBe(0);
    expect(prawmiStage("SN").progress(db)).toMatch(/przejrzane w całości/u);
    // Each ruling is asked once, by the base its address names.
    expect(seen.filter((url) => url.includes("/orzeczenie/")).length).toBe(3);
    // The map is read once a day, not in every run; between two passes there is no "strona mapy 1 z 50".
    const again: string[] = [];
    await stages(db, again);
    expect(again).toEqual([]);
    expect(prawmiStage("SN").progress(db)).toMatch(/nowe sprawdzane raz na dobę, ostatnio \d{4}-\d\d-\d\d \d\d:\d\d/u);
    expect(prawmiStage("SN").progress(db)).not.toContain("strona mapy");
    // A pass of the next day reads the sitemap only: every ruling was handled.
    const tomorrow = () => new Date(now().getTime() + 25 * 3_600_000);
    await runAdapter(prawmiStage("SN"), db, fetcherFor(again), 20, 0, tomorrow);
    expect(again.filter((url) => url.includes("sitemap")).length).toBe(3);
    expect(again.filter((url) => url.includes("/orzeczenie/"))).toEqual([]);
  });

  it("names a skipped ruling at its own court's base only, and asks for it again (user 2026-12-29)", async () => {
    const db = database();
    db.saveState("PRAWMI:SKIP", { count: 39, last: ["i-aca-1578-22", "iii-kk-326-26"] });
    expect(prawmiStage("CBOSA").progress(db)).not.toMatch(/pominięto|ponowienia/u);
    for (const target of ["SN", "SP"] as const) db.saveState(`PRAWMI:${target}`, { page: 1, pages: 2, completedAt: "2026-12-13T00:00:00Z" });
    expect(prawmiStage("SN").progress(db)).toMatch(/w PrawMi do ponowienia 1$/u);
    const seen: string[] = [];
    const failing: SyncFetch = async (url) => (String(url).endsWith("i-aca-1578-22") ? new Response("", { status: 500 }) : fetcherFor(seen)(url));
    await runAdapter(prawmiStage("SN"), db, failing, 20, 0, now);
    expect(db.holds("SN", "prawmi-iii-kk-326-26")).toBe(true);
    expect(prawmiStage("SN").progress(db)).not.toMatch(/pominięto|ponowienia/u);
    await runAdapter(prawmiStage("SP"), db, failing, 20, 0, now);
    expect(prawmiStage("SP").progress(db)).toMatch(/w PrawMi pominięto \d+ \(ostatnio i-aca-1578-22\)/u);
    expect(prawmiStage("SN").progress(db)).not.toContain("i-aca-1578-22");
  });

  it("an official ruling stored later removes PrawMi's copy; an official one is never blocked by it", async () => {
    const db = database();
    await runAdapter(prawmiStage("SN"), db, fetcherFor([]), 20, 0, now);
    expect(db.holds("SN", "prawmi-iii-kk-326-26")).toBe(true);
    expect(db.duplicateOf("SN", ["III KK 326/26"], "2026-09-03")).toBeNull();
    const { SyncContext } = await import("./case-law-sync.js");
    const ctx = new SyncContext(db, async () => new Response(""), 1, 0, now);
    expect(ctx.store({ source: "SN", sourceId: "III-KK-326-26", court: "Sąd Najwyższy", courtType: "SUPREME", division: null, signatures: ["III KK 326/26"], date: "2026-09-03", kind: "postanowienie", judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null }, `Strona 1 z 2\n${prawmiRuling(page("iii-kk-326-26"), "iii-kk-326-26")!.text}`)).toBe(true);
    expect(db.holds("SN", "prawmi-iii-kk-326-26")).toBe(false);
    expect(db.secondaryCount("SN")).toBe(0);
    expect(prawmiStage("SN").progress(db)).toMatch(/porównanie z innymi bazami .*: 1, tekst zgodny 0, różnice tylko w zapisie \(odstępy, anonimizacja, OCR\) 1, inne dokumenty 0/u);
  });

  it("a judgment and a decision of one case on the same day are not copies of each other", async () => {
    const db = database();
    const card = (source: "SP" | "PRAWMI", sourceId: string, kind: string | null) => ({ source, sourceId, court: "Sąd Apelacyjny w Gdańsku", courtType: "COMMON" as const, division: null, signatures: ["I ACa 1164/06"], date: "2007-04-20", kind, judges: [], keywords: [], legalBases: [], summary: null, url: null, modified: null });
    const judgment = "Sygn. akt I ACa 1164/06 WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ Dnia 20 kwietnia 2007 r. Sąd Apelacyjny w Gdańsku oddala apelację i zasądza od powoda na rzecz pozwanego kwotę tytułem kosztów postępowania apelacyjnego.";
    db.upsert(card("PRAWMI", "i-aca-1164-06-p", "Postanowienie"), "Sygn. akt I ACa 1164/06 POSTANOWIENIE Dnia 20 kwietnia 2007 r. Sąd Apelacyjny w Gdańsku sprostowuje oczywistą omyłkę pisarską w wyroku.", []);
    db.upsert(card("PRAWMI", "i-aca-1164-06-w", "Wyrok"), judgment.replace("WYROK", "W Y R O K"), []);
    const { SyncContext } = await import("./case-law-sync.js");
    const ctx = new SyncContext(db, async () => new Response(""), 1, 0, now);
    expect(ctx.store(card("SP", "I-ACa-1164-06-001", "Wyrok"), judgment)).toBe(true);
    expect(db.holds("PRAWMI", "i-aca-1164-06-w")).toBe(false);
    expect(db.holds("PRAWMI", "i-aca-1164-06-p")).toBe(true);
    expect(db.duplicateOf("PRAWMI", ["I ACa 1164/06"], "2007-04-20", "Postanowienie")).toBeNull();
    expect(db.duplicateOf("PRAWMI", ["I ACa 1164/06"], "2007-04-20", "Wyrok")).toBe("SP:I-ACa-1164-06-001");
    expect(db.duplicateOf("PRAWMI", ["I ACa 1164/06"], "2007-04-20", null)).toBe("SP:I-ACa-1164-06-001");
  });
});

describe("agreement of two texts of one ruling", () => {
  it("ignores spacing glued or split by a copy; two rulings with one signature stay apart", async () => {
    const { textAgreement, SAME_DOCUMENT_CONTAIN } = await import("./case-law-agreement.js");
    const official = "Przewodniczący SSR Marta Kowalska Protokolant Jan Nowak po rozpoznaniu sprawy z powództwa Spółdzielni przeciwko J. K. o zapłatę zasądza od pozwanego kwotę 59 zł z odsetkami.";
    const copy = "Przewodniczący:SSR Marta Kowalska Protokolant:Jan Nowak po rozpoznaniu sprawy z powództwaSpółdzielni przeciwkoJ. K. o zapłatę zasądza od pozwanego kwotę 59zł z odsetkami.";
    expect(textAgreement(official, copy)).toMatchObject({ identical: true, contain: 1 });
    const other = "Przewodniczący SSO Anna Nowak po rozpoznaniu apelacji oskarżonego od wyroku Sądu Rejonowego utrzymuje zaskarżony wyrok w mocy i zwalnia oskarżonego od kosztów.";
    expect(textAgreement(official, other).contain).toBeLessThan(SAME_DOCUMENT_CONTAIN);
    const coApplicant = `${"Wojewódzki Sąd Administracyjny po rozpoznaniu wniosku skarżącego o przyznanie prawa pomocy odmawia przyznania prawa pomocy w zakresie całkowitym. ".repeat(3)}`;
    expect(textAgreement(`D. K. ${coApplicant}`, `T. K. ${coApplicant}`).contain).toBeGreaterThan(0.9);
  });
});
