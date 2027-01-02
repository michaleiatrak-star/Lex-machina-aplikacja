import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CoreLawIndex,
  coreLawEliCaution,
  extractCoreActs,
  htmlToText,
  splitArticles,
  needsAnchorUpgrade
} from "../src/core-law-index.js";
import { CoreLawToolRuntime, coreLawRetrievalPrompt } from "../src/core-law-tool-runtime.js";

const roots: string[] = [];

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  while (roots.length) {
    fs.rmSync(roots.pop()!, { recursive: true, force: true });
  }
});

function corpus(): string {
  const root = tempDir("lex-core-corpus-");
  fs.mkdirSync(path.join(root, "dr-03-karne"));
  fs.writeFileSync(
    path.join(root, "dr-03-karne", "MAPA-AKTOW.md"),
    [
      "**Baza KK:** Dz.U. 2025 poz. 383 t.j. ✅",
      "⛔ KROK 2C: nowelizacje po tekście jednolitym — Dz.U. 2026 poz. 421, 638, 2026 poz. 901.",
      "| Kodeks wykroczeń | Dz.U. 2025 poz. 734 t.j. ze zm. | `mod-KW` | ✅ |",
      "| Stary akt | poprzedni t.j. 2016.283 NIEAKTUALNY | x | x |"
    ].join("\n")
  );
  fs.mkdirSync(path.join(root, "prawo-polskie-v2"));
  fs.writeFileSync(
    path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"),
    "| Konstytucja RP | Dz.U. 1997 nr 78 poz. 483 | x | x |\n"
  );
  return root;
}

const KK_HTML =
  "<html><head><style>x{}</style></head><body><p>Art. 1. § 1. Odpowiedzialności karnej podlega ten tylko, kto popełnia czyn zabroniony.</p>" +
  "<p>Art. 148. § 1. Kto zabija człowieka,</p><p>podlega karze pozbawienia wolności&nbsp;na czas nie krótszy od lat 10.</p>" +
  "<p>Art. 148a. § 1. Kto zabija człowieka ze szczególnym okrucieństwem</p></body></html>";

function fakeEli(
  options: { deny?: boolean; references?: Record<string, unknown>; emptyKkHtml?: boolean; amendmentText?: boolean; changes?: unknown[] } = {}
) {
  const requested: string[] = [];
  // The ELI changes feed (task 08.4b) apart: unavailable unless the test gives its items.
  const changes: string[] = [];
  const fetcher = async (url: string) => {
    if (url.includes("/eli/changes/acts")) {
      changes.push(url);
      return options.changes ? Response.json({ items: options.changes, totalCount: options.changes.length }) : new Response("", { status: 503 });
    }
    requested.push(url);
    if (options.deny) return new Response("", { status: 403 });
    const references = /\/acts\/(DU\/\d+\/\d+)\/references$/.exec(url);
    if (references) return Response.json(options.references?.[references[1]!] ?? {});
    if (options.amendmentText && url.endsWith("/DU/2026/999")) {
      return Response.json({ title: "Ustawa o zmianie ustawy — Kodeks karny", textHTML: true });
    }
    if (options.amendmentText && url.endsWith("/DU/2026/999/text.html")) {
      return new Response("<p>Art. 1. W ustawie Kodeks karny dodaje się przepis o czynnym żalu sprawcy kradzieży.</p>");
    }
    if (url.endsWith("/DU/2026/1500")) {
      return Response.json({ title: "Obwieszczenie — Kodeks karny (nowszy t.j.)", textHTML: true });
    }
    if (url.endsWith("/DU/2026/1500/text.html")) {
      return new Response("<p>Art. 148. § 1. Kto zabija człowieka, podlega karze w nowym brzmieniu.</p>");
    }
    if (url.endsWith("/DU/2025/383")) {
      return Response.json({ title: "Obwieszczenie — Kodeks karny", status: "akt jednorazowy", textHTML: true, textPDF: true });
    }
    if (url.endsWith("/DU/2025/383/text.html")) return new Response(options.emptyKkHtml ? "" : KK_HTML);
    if (url.endsWith("/DU/2025/383/text.pdf")) return new Response(new Uint8Array([4, 5, 6]));
    if (url.endsWith("/DU/2025/734")) {
      return Response.json({ title: "Kodeks wykroczeń", status: "obowiązujący", textHTML: false, textPDF: true });
    }
    if (url.endsWith("/DU/2025/734/text.pdf")) return new Response(new Uint8Array([1, 2, 3]));
    return Response.json({ title: "Inny akt", textHTML: false, textPDF: false });
  };
  const pdf = {
    extract: async () => ({
      text: "Art. 51. § 1. Kto krzykiem, hałasem zakłóca spokój,\npodlega karze aresztu.",
      pages: 1,
      truncated: false
    })
  };
  return { fetcher, pdf, requested, changes };
}

describe("core law index", () => {
  it("reads 'Nr X, poz.' and 'a i b' lists, and re-reads the maps after a skill update", () => {
    const root = corpus();
    fs.writeFileSync(
      path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"),
      "| Timeshare | Dz.U. 2011 Nr 230, poz. 1370 | x | ✅ |\n| KK | nowelizacje Dz.U. 2026 poz. 760, 882 i 901 | x | ✅ |\n"
    );
    expect(extractCoreActs(root).map((act) => act.eli)).toEqual(expect.arrayContaining(["DU/2011/1370", "DU/2026/760", "DU/2026/882"]));
    const index = new CoreLawIndex(tempDir("lex-core-reload-"));
    index.load(root);
    expect(index.reloadMapsIfChanged()).toEqual([]);
    const map = path.join(root, "dr-03-karne", "MAPA-AKTOW.md");
    fs.appendFileSync(map, "\n| Taryfikator | Dz.U. 2013 poz. 1624 t.j. | `mod-x` | ✅ |\n");
    fs.utimesSync(map, new Date(), new Date(Date.now() + 5_000));
    expect(index.reloadMapsIfChanged()).toEqual(["DU/2013/1624"]);
  });

  it("wymuszone odświeżenie rusza także po błędzie trwającego", async () => {
    const index = new CoreLawIndex(tempDir("lex-core-refresh-chain-"));
    const calls: string[] = [];
    const refreshAll = vi
      .spyOn(index as unknown as { refreshAll: (options: unknown) => Promise<void> }, "refreshAll")
      .mockImplementationOnce(async () => {
        calls.push("first");
        throw new Error("ELI_HTTP_503");
      })
      .mockImplementationOnce(async () => {
        calls.push("forced");
      });
    const first = index.refresh();
    const forced = index.refresh({ force: true });
    await expect(first).rejects.toThrow("ELI_HTTP_503");
    await expect(forced).resolves.toBeUndefined();
    expect(calls).toEqual(["first", "forced"]);
    expect(refreshAll).toHaveBeenCalledTimes(2);
  });

  it("names an act by its own row, never by a status note or by the row of another act", () => {
    const root = corpus();
    fs.writeFileSync(
      path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"),
      "| ✅ **DODANE 2026-10-04 (AUDYT-2026-10-04h):** Umowa o małym ruchu granicznym PL–UA | **Dz.U. 2009 nr 103 poz. 858** — ⛔ Nie mylić z umową o zabezpieczeniu społecznym (Dz.U. 2013 poz. 1373) | x | ✅ |\n"
    );
    const acts = extractCoreActs(root);
    expect(acts.find((act) => act.eli === "DU/2009/858")?.labels).toEqual(["Umowa o małym ruchu granicznym PL–UA"]);
    expect(acts.find((act) => act.eli === "DU/2013/1373")?.labels).toEqual([]);
  });

  it("adds amendments from a domain source registry, never its historical texts, and reloads on change", () => {
    const root = corpus();
    const registry = path.join(root, "dr-03-karne", "references", "insolvency");
    fs.mkdirSync(registry, { recursive: true });
    const sources = path.join(registry, "sources.json");
    fs.writeFileSync(
      sources,
      JSON.stringify({
        sources: [
          { id: "amendment-2026-340", eli: "DU/2026/340", role: "nowelizacja" },
          { id: "amendment-2026-421", eli: "DU/2026/421", role: "nowelizacja" },
          { id: "original-prup", eli: "DU/2003/535", role: "historyczny_nie_stosuj_jako_biezacy" },
          { id: "bez-eli", role: "nowelizacja" }
        ]
      })
    );
    const acts = extractCoreActs(root);
    const added = acts.find((act) => act.eli === "DU/2026/340");
    expect(added).toMatchObject({ consolidated: false, labels: [], domains: ["dr-03-karne"] });
    expect(added?.notes).toEqual(["references/insolvency/sources.json: nowelizacja (amendment-2026-340)"]);
    expect(acts.filter((act) => act.eli === "DU/2026/421")).toHaveLength(1);
    expect(acts.map((act) => act.eli)).not.toContain("DU/2003/535");

    const index = new CoreLawIndex(tempDir("lex-core-registry-"));
    index.load(root);
    const data = JSON.parse(fs.readFileSync(sources, "utf8")) as { sources: unknown[] };
    data.sources.push({ id: "amendment-2026-1206", eli: "DU/2026/1206", role: "nowelizacja" });
    fs.writeFileSync(sources, JSON.stringify(data));
    fs.utimesSync(sources, new Date(), new Date(Date.now() + 5_000));
    expect(index.reloadMapsIfChanged()).toEqual(["DU/2026/1206"]);
  });

  it("collects every Dz.U. act from the domain maps and the routing map", () => {
    const acts = extractCoreActs(corpus());
    expect(acts.map((act) => act.eli)).toEqual([
      "DU/2025/383",
      "DU/2025/734",
      "DU/1997/483",
      "DU/2026/421",
      "DU/2026/638",
      "DU/2026/901"
    ]);
    const kk = acts[0]!;
    expect(kk.consolidated).toBe(true);
    expect(kk.labels).toEqual(["KK"]);
    // Shorthand references to superseded texts are not treated as core acts.
    expect(acts.some((act) => act.eli === "DU/2016/283")).toBe(false);
  });

  it("turns ELI HTML into text and splits articles", () => {
    const { order, articles } = splitArticles(htmlToText(KK_HTML));
    expect(order).toEqual(["1", "148", "148a"]);
    expect(articles["148"]).toBe(
      "Art. 148. § 1. Kto zabija człowieka,\npodlega karze pozbawienia wolności na czas nie krótszy od lat 10."
    );
  });

  it("downloads HTML and PDF texts, then serves articles to every model", async () => {
    const eli = fakeEli();
    const index = new CoreLawIndex(tempDir("lex-core-store-"), eli.fetcher as never, eli.pdf as never, () => Date.parse("2026-09-23T12:00:00Z"), 0);
    index.load(corpus());
    await index.refresh();

    const tools = new CoreLawToolRuntime(index);
    const [kk, kw, search, missing] = await tools.runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } },
      { id: "2", name: "read_core_law_article", input: { act: "Dz.U. 2025 poz. 734", article: "art. 51" } },
      { id: "3", name: "search_core_law", input: { query: "zabija czlowieka" } },
      { id: "4", name: "read_core_law_article", input: { act: "KK", article: "999" } }
    ]);
    expect(JSON.parse(kk!.content)).toMatchObject({
      status: "OK",
      eli: "DU/2025/383",
      consolidatedText: true,
      text: expect.stringContaining("Kto zabija człowieka"),
      mapNotes: [expect.stringContaining("Baza KK")]
    });
    expect(JSON.parse(kw!.content)).toMatchObject({
      status: "OK",
      title: "Kodeks wykroczeń",
      text: expect.stringContaining("zakłóca spokój")
    });
    expect(JSON.parse(search!.content).hits.map((hit: { article: string }) => hit.article).sort()).toEqual(["148", "148a"]);
    // Ranked, and inflected question words still find the article.
    expect(index.search("zabił człowieka ze szczególnym okrucieństwem")[0]).toMatchObject({ article: "148a" });
    expect(index.search("kara za zakłócanie spokoju krzykiem")[0]).toMatchObject({ eli: "DU/2025/734", article: "51" });
    // Local models get the best articles in the prompt; small talk gets none.
    const rag = coreLawRetrievalPrompt(index, "Czy [PII:PERSON:0001|NOM] zakłócał spokój krzykiem i hałasem?");
    expect(rag).toContain("[DU/2025/734] Kodeks wykroczeń — art. 51");
    // Every article carries the date of its text.
    expect(rag).toContain("(tekst z ELI z dnia 2026-09-23");
    // A pending amendment: the copy is not presented as the current wording.
    const stale = coreLawRetrievalPrompt(
      {
        search: index.search.bind(index),
        currentRecord: index.currentRecord.bind(index),
        summaries: () =>
          index.summaries().map((act) =>
            act.eli === "DU/2025/734" ? { ...act, pendingAmendments: [{ eli: "DU/2026/1", title: "nowelizacja" } as never] } : act
          )
      },
      "Czy sąsiad zakłócał spokój krzykiem i hałasem?"
    );
    expect(stale).toContain("UWAGA: nowe nowelizacje w ELI, jeszcze niezastosowane (1) — brzmienie sprawdź w ELI przed powołaniem");
    expect(rag).not.toContain("PII:");
    expect(coreLawRetrievalPrompt(index, "Napisz ok")).toBeNull();
    expect(JSON.parse(missing!.content)).toEqual({ status: "BLOCKED", error: "CORE_LAW_ARTICLE_NOT_FOUND" });
  });

  const DAY = 25 * 60 * 60 * 1000;

  async function downloadedIndex(store: string, start: number) {
    const eli = fakeEli();
    const index = new CoreLawIndex(store, eli.fetcher as never, eli.pdf as never, () => start, 0);
    index.load(corpus());
    await index.refresh();
    return eli;
  }

  function later(store: string, now: number, options: Parameters<typeof fakeEli>[0]) {
    const eli = fakeEli(options);
    const index = new CoreLawIndex(store, eli.fetcher as never, eli.pdf as never, () => now, 0);
    index.load(corpus());
    return { eli, index };
  }

  it("follows the ELI changes feed: unchanged acts wait for the weekly check, a changed one is checked now", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    // The first run after the copy sets the feed's starting point only.
    const quiet = later(store, start + DAY, { changes: [] });
    await quiet.index.refresh();
    expect(quiet.eli.changes[0]).toContain("since=2026-09-21T12%3A00%3A00");
    // A fresh feed: the daily per-act check waits for the weekly one.
    const next = later(store, start + 2 * DAY + 2 * 3_600_000, { changes: [] });
    await next.index.refresh();
    expect(next.eli.requested.filter((url) => url.endsWith("/references"))).toEqual([]);
    // The feed names the Kodeks karny t.j. as changed: only its relations are checked.
    const changed = later(store, start + 2 * DAY + 4 * 3_600_000, { changes: [{ ELI: "DU/2026/1700", changeDate: "2026-09-25T10:00:00", references: { "Akty zmienione": [{ id: "DU/2025/383" }] } }] });
    await changed.index.refresh();
    expect(changed.eli.requested.filter((url) => url.endsWith("/references"))).toEqual(["https://api.sejm.gov.pl/eli/acts/DU/2025/383/references"]);
  });

  const BASE = { references: { "DU/2025/383": { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553", title: "Kodeks karny" } }] } } };
  const relations = (eli: ReturnType<typeof fakeEli>) => eli.requested.filter((url) => url.endsWith("/references")).map((url) => url.split("/acts/")[1]);

  it("an amending act names the base act: the consolidated text held is checked, once for one change", async () => {
    const store = tempDir("lex-core-base-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    // A full check reads whose consolidated text is held.
    await later(store, start + DAY, BASE).index.refresh({ force: true });
    await later(store, start + DAY + 2 * 3_600_000, { ...BASE, changes: [] }).index.refresh();
    const change = [{ ELI: "DU/2026/1700", changeDate: "2026-09-25T00:00:00", references: { "Akty zmienione": [{ id: "DU/1997/553" }] } }];
    const named = later(store, start + 2 * DAY + 4 * 3_600_000, { ...BASE, changes: change });
    await named.index.refresh();
    expect(relations(named.eli)).toEqual(["DU/2025/383/references", "DU/1997/553/references"]);
    // The same record comes again in the overlap of two days: nothing new.
    const again = later(store, start + 2 * DAY + 6 * 3_600_000, { ...BASE, changes: change });
    await again.index.refresh();
    expect(again.eli.changes).toHaveLength(1);
    expect(relations(again.eli)).toEqual([]);
  });

  it("a run for the release leaves the weekly checks of unchanged acts to later runs, unless ELI's list of changes is down", async () => {
    const start = Date.parse("2026-09-23T12:00:00Z");
    for (const followed of [true, false]) {
      const store = tempDir("lex-core-periodic-");
      await downloadedIndex(store, start);
      await later(store, start + DAY, { changes: [] }).index.refresh({ force: true });
      const now = start + 20 * DAY;
      const run = later(store, now, followed ? { changes: [] } : {});
      await run.index.refresh({ until: now + 60_000, periodicUntil: now });
      expect(relations(run.eli)).toHaveLength(followed ? 0 : 2);
      const rest = later(store, now + 1, { changes: [] });
      await rest.index.refresh({ until: now + 60_000, periodicUntil: now + 30_000 });
      expect(relations(rest.eli)).toHaveLength(followed ? 2 : 0);
    }
  });

  it("the release copy takes no act repealed; the installed application reads it at its first start as any other act", async () => {
    const store = tempDir("lex-core-repealed-");
    const eli = fakeEli();
    const fetcher = async (url: string) => (url.endsWith("/DU/2025/734") ? Response.json({ title: "Kodeks wykroczeń", status: "uchylony", textPDF: true }) : eli.fetcher(url));
    const index = new CoreLawIndex(store, fetcher as never, eli.pdf as never, undefined, 0);
    index.load(corpus());
    await index.refresh({ skipRepealed: true });
    const act = () => index.summaries().find((item) => item.eli === "DU/2025/734")!;
    expect(act().fetchedAt).toBeNull();
    expect([act().status, act().lastError, act().unavailable]).toEqual(["uchylony", null, null]);
    expect(index.summaries().find((item) => item.eli === "DU/2025/383")!.fetchedAt).not.toBeNull();
    await index.refresh();
    expect(act().fetchedAt).not.toBeNull();
    expect(act().articleCount).toBeGreaterThan(0);
    expect(index.record("DU/2025/734")!.status).toBe("uchylony");
  });

  it("downloads each text once and afterwards only checks ELI relations", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    const first = await downloadedIndex(store, start);
    expect(first.requested.filter((url) => url.endsWith("/references"))).toEqual([]);

    const { eli, index } = later(store, start + DAY, {});
    await index.refresh();
    // Only the consolidated texts are checked, and only their relations.
    expect(eli.requested).toEqual([
      "https://api.sejm.gov.pl/eli/acts/DU/2025/383/references",
      "https://api.sejm.gov.pl/eli/acts/DU/2025/734/references"
    ]);

    await index.refresh();
    expect(eli.requested).toHaveLength(2);
  });

  it("gives a text held without an entry its title and date also when its check falls in the same run", async () => {
    const store = tempDir("lex-core-held-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const file = path.join(store, "index.json");
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    delete saved.acts["DU/2025/383"];
    fs.writeFileSync(file, JSON.stringify(saved));
    const { index: again } = later(store, start + DAY, {});
    await again.refresh({ force: true });
    const act = again.summaries().find((item) => item.eli === "DU/2025/383")!;
    expect(act.title).toContain("Kodeks karny");
    expect(act.fetchedAt).not.toBeNull();
    expect(act.articleCount).toBeGreaterThan(0);
  });

  it("reads the consolidated text from PDF when ELI serves an empty text.html", async () => {
    const eli = fakeEli({ emptyKkHtml: true });
    const index = new CoreLawIndex(tempDir("lex-core-store-"), eli.fetcher as never, eli.pdf as never, () => Date.parse("2026-09-23T12:00:00Z"), 0);
    index.load(corpus());
    await index.refresh();
    const kk = index.currentRecord("DU/2025/383");
    expect(kk?.textSource).toBe("pdf");
    expect(kk?.sourceUrl).toBe("https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.pdf");
    expect(kk?.articleOrder.length).toBeGreaterThan(0);
  });

  it("downloads again a copy without articles saved before extraction v2", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const file = path.join(store, "DU_2025_734.json");
    const stale = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(stale.extraction).toBe(5);
    delete stale.extraction;
    stale.articleOrder = [];
    stale.articles = {};
    fs.writeFileSync(file, JSON.stringify(stale));

    const { eli, index } = later(store, start + 60_000, {});
    expect(index.currentRecord("DU/2025/734")).toBeNull();
    await index.refresh();
    expect(eli.requested).toContain("https://api.sejm.gov.pl/eli/acts/DU/2025/734/text.pdf");
    expect(index.currentRecord("DU/2025/734")?.articleOrder).toEqual(["51"]);
  });

  it("adopts an act verified at the source outside the maps and keeps it across restarts", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const { eli, index } = later(store, start + 60_000, {});
    expect(index.summary("DU/2025/2000")).toBeNull();

    index.adopt({ eli: "DU/2025/2000", baseEli: "DU/1985/14", title: "o drogach publicznych" });
    await index.refresh();
    expect(eli.requested).toContain("https://api.sejm.gov.pl/eli/acts/DU/2025/2000");
    expect(index.summary("DU/2025/2000")?.labels).toEqual(["o drogach publicznych"]);

    const restarted = later(store, start + 120_000, {}).index;
    expect(restarted.summary("DU/2025/2000")).not.toBeNull();
    // Akt z map z tym samym t.j. nie jest dodawany drugi raz.
    restarted.adopt({ eli: "DU/2025/734", baseEli: "DU/1971/114", title: "Kodeks wykroczeń" });
    expect(restarted.summaries().filter((act) => act.eli === "DU/2025/734")).toHaveLength(1);
  });

  it("downloads a new amendment on its own and flags it on the article", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { eli, index } = later(store, start + DAY, {
      references: {
        "DU/2025/383": {
          "Nowelizacje po tekście jednolitym": [
            { act: { ELI: "DU/2026/999", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-09-20" } }
          ]
        }
      }
    });
    await index.refresh();
    expect(eli.requested).toContain("https://api.sejm.gov.pl/eli/acts/DU/2026/999");
    expect(eli.requested).not.toContain("https://api.sejm.gov.pl/eli/acts/DU/2025/383/text.html");

    const [read] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(JSON.parse(read!.content)).toMatchObject({
      eli: "DU/2025/383",
      amendmentsAfter: [{ eli: "DU/2026/999", title: "Ustawa o zmianie ustawy — Kodeks karny" }],
      warning: expect.stringContaining("nowelizac")
    });
  });

  it("replaces the copy when ELI publishes a newer consolidated text", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { index } = later(store, start + DAY, {
      references: {
        "DU/2025/383": {
          "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553" } }]
        },
        "DU/1997/553": {
          "Inf. o tekście jednolitym": [
            { act: { ELI: "DU/2025/383", status: "akt objęty tekstem jednolitym" } },
            { act: { ELI: "DU/2026/1500", status: "obowiązujący" } }
          ]
        }
      }
    });
    await index.refresh();

    const [read] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(JSON.parse(read!.content)).toMatchObject({
      eli: "DU/2026/1500",
      mapEli: "DU/2025/383",
      text: expect.stringContaining("w nowym brzmieniu"),
      amendmentsAfter: []
    });
  });

  it("a newer consolidated text listed before its file does not replace the text held, and is read once the file is there", async () => {
    const eli = fakeEli({
      references: {
        "DU/2025/383": { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553", title: "Kodeks karny", year: 1997, pos: 553 } }] },
        "DU/1997/553": { "Inf. o tekście jednolitym": [{ act: { ELI: "DU/2026/1500", title: "Nowszy t.j.", year: 2026, pos: 1500, status: "obowiązujący" } }] }
      }
    });
    let file = false;
    const fetcher = async (input: unknown) =>
      !file && String(input).endsWith("/DU/2026/1500")
        ? Response.json({ title: "Obwieszczenie — Kodeks karny (nowszy t.j.)", type: "Obwieszczenie", promulgation: new Date().toISOString().slice(0, 10), textHTML: false, textPDF: false })
        : eli.fetcher(input as never);
    const index = new CoreLawIndex(tempDir("lex-core-awaited-"), fetcher as never, eli.pdf as never, undefined, 0);
    index.load(corpus());
    await index.refresh({ force: true, only: ["DU/2025/383"] });
    await index.refresh({ force: true, only: ["DU/2025/383"] });
    expect(index.record("DU/2026/1500")).toBeNull();
    const act = () => index.summaries().find((item) => item.eli === "DU/2025/383")!;
    expect([act().currentEli, act().pendingConsolidated?.eli, act().lastError]).toEqual(["DU/2025/383", "DU/2026/1500", null]);
    expect(index.record("DU/2025/383")?.articles["148"]).toBeTruthy();
    file = true;
    await index.refresh({ force: true, only: ["DU/2025/383"] });
    expect([act().currentEli, act().pendingConsolidated]).toEqual(["DU/2026/1500", null]);
  });

  it("a copy held with no text since a day its file was not there is read again, one that never got a file is not", () => {
    const held = { extraction: 5, textSource: "none", articleOrder: [], text: "", promulgation: "2026-12-22", fetchedAt: "2026-12-23T11:02:30Z" } as const;
    expect(needsAnchorUpgrade({ ...held, articleOrder: [] })).toBe(true);
    expect(needsAnchorUpgrade({ ...held, articleOrder: [], fetchedAt: "2027-06-01T00:00:00Z" })).toBe(false);
    expect(needsAnchorUpgrade({ ...held, articleOrder: [], promulgation: null })).toBe(false);
  });

  it("leaves out numbers a map names only to set them aside", () => {
    const root = corpus();
    fs.writeFileSync(
      path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"),
      [
        "| Szkody w środowisku | t.j. Dz.U. 2020 poz. 2187 ⚠️ KOREKTA: było „Dz.U. 2007 poz. 75 ze zm.” | x | ✅ |",
        "| Nadzór KNF | Dz.U. 2026 poz. 935 t.j. (poprzedni t.j. Dz.U. 2024 poz. 135) | x | ✅ |",
        "| NATO | Dz.U. 2000 poz. 970 | x | ✅ VER; usunięto błędne Dz.U. 2020 poz. 1287 |",
        "| PKPiR | Dz.U. 2025 poz. 1299 ⛔ ZASTĄPIŁO Dz.U. 2019 poz. 2544 | x | ✅ |"
      ].join("\n")
    );
    const elis = extractCoreActs(root).map((act) => act.eli);
    expect(elis).toEqual(expect.arrayContaining(["DU/2020/2187", "DU/2026/935", "DU/2000/970", "DU/2025/1299"]));
    for (const aside of ["DU/2007/75", "DU/2024/135", "DU/2020/1287", "DU/2019/2544"]) expect(elis).not.toContain(aside);
  });

  it("lists and indexes an act once although two map numbers lead to its current text; an amendment does not take the row's name", async () => {
    const root = corpus();
    fs.writeFileSync(
      path.join(root, "prawo-polskie-v2", "ROUTING-MAP.md"),
      "| Kodeks karny — zabójstwo | Dz.U. 2026 poz. 999 (zmiana), Dz.U. 2026 poz. 1500 t.j. | x | ✅ |\n"
    );
    const eli = fakeEli({
      amendmentText: true,
      references: {
        "DU/2025/383": { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553" } }] },
        "DU/1997/553": {
          "Inf. o tekście jednolitym": [
            { act: { ELI: "DU/2025/383", status: "akt objęty tekstem jednolitym" } },
            { act: { ELI: "DU/2026/1500", status: "obowiązujący" } }
          ]
        },
        "DU/2026/1500": { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553" } }] }
      }
    });
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    const first = new CoreLawIndex(store, eli.fetcher as never, eli.pdf as never, () => start, 0);
    first.load(root);
    await first.refresh();
    const index = new CoreLawIndex(store, eli.fetcher as never, eli.pdf as never, () => start + DAY, 0);
    index.load(root);
    await index.refresh();

    const served = index.search("zabija człowieka", { limit: 10 }).filter((hit) => hit.article === "148");
    expect(served.map((hit) => hit.eli)).toEqual(["DU/2026/1500"]);
    expect(index.distinctSummaries().filter((act) => act.currentEli === "DU/2026/1500")).toHaveLength(1);
    expect(index.summary("DU/2026/999")?.labels).toEqual([]);
    expect(index.resolve("Kodeks karny — zabójstwo")?.eli).not.toBe("DU/2026/999");
  });

  it("flags a t.j. that already carries a change not in force yet, also on the newer t.j. it serves", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const { index } = later(store, start + DAY, {
      references: {
        "DU/2025/383": { "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553" } }] },
        "DU/1997/553": {
          "Inf. o tekście jednolitym": [
            { act: { ELI: "DU/2025/383", status: "akt objęty tekstem jednolitym", promulgation: "2025-03-27" } },
            { act: { ELI: "DU/2026/1500", status: "obowiązujący", promulgation: "2026-09-01" } }
          ],
          "Akty zmieniające": [
            { act: { ELI: "DU/2026/1046", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-08-04" }, date: "2026-11-05" },
            { act: { ELI: "DU/2026/17", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-01-10" }, date: "2026-02-01" },
            { act: { ELI: "DU/2026/1700", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-09-20" }, date: "2026-12-01" }
          ]
        }
      }
    });
    await index.refresh();

    const kk = index.summary("DU/2025/383")!;
    expect(kk.currentEli).toBe("DU/2026/1500");
    // In force already (2026/17) or published after the t.j. (2026/1700): not inside it.
    expect(kk.notYetInForce).toEqual([{ eli: "DU/2026/1046", title: "Ustawa o zmianie ustawy — Kodeks karny", from: "2026-11-05" }]);
    expect(coreLawEliCaution(kk)).toContain("jeszcze nieobowiązujące (DU/2026/1046 od 2026-11-05)");
    expect(coreLawEliCaution({ ...kk, notYetInForce: [], status: "uznany za uchylony" })).toBe("akt nieobowiązujący według ELI (uznany za uchylony)");
    expect(coreLawEliCaution({ ...kk, notYetInForce: [], status: "obowiązujący" })).toBeNull();
    // One short article in the test corpus scores under the prompt threshold; the ranking is not under test.
    const rag = coreLawRetrievalPrompt(
      {
        search: (query: string, options?: { limit?: number }) => index.search(query, options).map((hit) => ({ ...hit, score: 10 })),
        currentRecord: (eli: string) => index.currentRecord(eli),
        summaries: () => index.summaries()
      },
      "kto zabija człowieka, kara w nowym brzmieniu"
    );
    expect(rag).toContain("[DU/2026/1500]");
    expect(rag).toContain("UWAGA: tekst jednolity zawiera zmiany jeszcze nieobowiązujące");
  });

  it("keeps the texts it has when ELI refuses access", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { eli, index } = later(store, start + DAY, { deny: true });
    await index.refresh();
    expect(eli.requested).toHaveLength(2);
    expect(index.summary("DU/2025/383")).toMatchObject({ articleCount: 3, lastError: "ELI_HTTP_403" });
    expect(index.currentRecord("DU/2025/383")!.articles["148"]).toContain("Kto zabija");
  });

  it("pauses after five refusals in a row instead of hammering ELI", async () => {
    const store = tempDir("lex-core-store-");
    const { eli, index } = later(store, Date.parse("2026-09-23T12:00:00Z"), { deny: true });
    await index.refresh();
    expect(eli.requested).toHaveLength(5);
    await index.refresh();
    expect(eli.requested).toHaveLength(5);
  });

  const NEWER_TJ = {
    "DU/2025/383": {
      "Tekst jednolity dla aktu": [{ act: { ELI: "DU/1997/553" } }],
      "Nowelizacje po tekście jednolitym": [
        { act: { ELI: "DU/2026/999", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-09-20" } }
      ]
    },
    "DU/1997/553": {
      "Inf. o tekście jednolitym": [
        { act: { ELI: "DU/2025/383", status: "akt objęty tekstem jednolitym" } },
        { act: { ELI: "DU/2026/1500", status: "obowiązujący" } }
      ]
    }
  };

  it("bez automatycznych aktualizacji sprawdzenie tylko wykrywa zmiany; zastosowanie podmienia t.j.", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { eli, index } = later(store, start + DAY, { references: NEWER_TJ });
    index.setAutoApply(false);
    await index.checkNow();
    // Found, not downloaded.
    expect(eli.requested).not.toContain("https://api.sejm.gov.pl/eli/acts/DU/2026/1500/text.html");
    const found = index.status();
    expect(found.autoApply).toBe(false);
    expect(found.pending).toEqual({ consolidated: 1, amendments: 1 });
    expect(found.acts.find((act) => act.eli === "DU/2025/383")).toMatchObject({
      state: "UPDATE_AVAILABLE",
      currentEli: "DU/2025/383",
      pendingConsolidated: { eli: "DU/2026/1500" }
    });
    const [stale] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(JSON.parse(stale!.content)).toMatchObject({
      eli: "DU/2025/383",
      pendingUpdate: { consolidated: { eli: "DU/2026/1500" } },
      warning: expect.stringContaining("niezastosowane")
    });

    await index.applyUpdates(["DU/2025/383"]);
    const applied = index.status();
    expect(applied.pending).toEqual({ consolidated: 0, amendments: 0 });
    expect(applied.recent[0]).toMatchObject({ kind: "CONSOLIDATED", actEli: "DU/2025/383", eli: "DU/2026/1500" });
    const [current] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(JSON.parse(current!.content)).toMatchObject({
      eli: "DU/2026/1500",
      text: expect.stringContaining("w nowym brzmieniu")
    });
  });

  it("zastosowana nowelizacja jest osobnym dokumentem w wyszukiwaniu RAG", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { index } = later(store, start + DAY, {
      amendmentText: true,
      references: {
        "DU/2025/383": {
          "Nowelizacje po tekście jednolitym": [
            { act: { ELI: "DU/2026/999", title: "Ustawa o zmianie ustawy — Kodeks karny", promulgation: "2026-09-20" } }
          ]
        }
      }
    });
    await index.refresh();
    expect(index.status()).toMatchObject({
      counts: { amendments: 1 },
      recent: [{ kind: "AMENDMENT", eli: "DU/2026/999" }]
    });
    expect(index.search("czynnym żalu sprawcy kradzieży").map((hit) => hit.eli)).toContain("DU/2026/999");
  });
  it("pobiera ponownie kopię sprzed kotwic jednostek; link do artykułu prowadzi do jednostki w ELI", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const file = path.join(store, "DU_2025_734.json");
    const old = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(old.articleAnchors).toEqual({ "51": "page=1" });
    old.extraction = 2;
    delete old.articleAnchors;
    fs.writeFileSync(file, JSON.stringify(old));

    const { eli, index } = later(store, start + 60_000, {});
    expect(index.currentRecord("DU/2025/734")?.articleAnchors).toBeUndefined();
    await index.refresh();
    // Tylko kopia bez kotwic: KK (z kotwicami) nie jest pobierany ponownie.
    expect(eli.requested).toEqual([
      "https://api.sejm.gov.pl/eli/acts/DU/2025/734",
      "https://api.sejm.gov.pl/eli/acts/DU/2025/734/text.pdf"
    ]);
    const record = index.currentRecord("DU/2025/734")!;
    expect(record).toMatchObject({ extraction: 5, articleAnchors: { "51": "page=1" } });

    await index.refresh();
    expect(eli.requested).toHaveLength(2);
    const [read] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "Dz.U. 2025 poz. 734", article: "51" } }
    ]);
    expect(JSON.parse(read!.content)).toMatchObject({
      sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/734/text.pdf",
      sourceAnchorUrl: "https://api.sejm.gov.pl/eli/acts/DU/2025/734/text.pdf#page=1"
    });
  });

  it("przy użyciu kopii sprawdza ELI: nowszy t.j. jest wykrywany i od razu pobierany", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    // Pół godziny po pobraniu (przed dobowym sprawdzeniem) ELI ma nowszy t.j.
    const { eli, index } = later(store, start + 30 * 60_000, { references: NEWER_TJ });
    const tools = new CoreLawToolRuntime(index);
    const [stale] = await tools.runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(eli.requested).toContain("https://api.sejm.gov.pl/eli/acts/DU/2025/383/references");
    expect(JSON.parse(stale!.content)).toMatchObject({
      eli: "DU/2025/383",
      liveCheck: { state: "UPDATE_FOUND" },
      pendingUpdate: { consolidated: { eli: "DU/2026/1500" } },
      warning: expect.stringContaining("niezastosowane")
    });

    // Automatyczne aktualizacje: odświeżenie kopii ruszyło w tle.
    for (let i = 0; i < 50 && index.status().refreshing; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(index.summary("DU/2025/383")).toMatchObject({ currentEli: "DU/2026/1500", pendingConsolidated: null });
    const requests = eli.requested.length;
    const [fresh] = await tools.runTools([
      { id: "2", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    expect(JSON.parse(fresh!.content)).toMatchObject({
      eli: "DU/2026/1500",
      liveCheck: { state: "CURRENT" },
      text: expect.stringContaining("w nowym brzmieniu")
    });
    // Sprawdzone przed chwilą: bez ponownego zapytania do ELI.
    expect(eli.requested).toHaveLength(requests);
  });

  it("gdy ELI nie odpowiada przy użyciu kopii, tekst z kopii ma datę i informację o niedostępności", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);

    const { index } = later(store, start + 30 * 60_000, { deny: true });
    const [read] = await new CoreLawToolRuntime(index).runTools([
      { id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }
    ]);
    const payload = JSON.parse(read!.content);
    expect(payload).toMatchObject({
      status: "OK",
      eli: "DU/2025/383",
      liveCheck: { state: "UNREACHABLE" },
      text: expect.stringContaining("Kto zabija")
    });
    expect(payload.liveCheck.notice).toContain("ELI niedostępne (ELI_HTTP_403)");
    expect(payload.liveCheck.notice).toContain("z dnia 2026-09-23");
  });

  it("nieudane sprawdzenie w ELI nie jest ponawiane przy każdym przepisie tego aktu (2026-11-11)", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    const { eli, index } = later(store, start + 30 * 60_000, { deny: true });
    const tools = new CoreLawToolRuntime(index);
    await tools.runTools([{ id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }]);
    const requests = eli.requested.length;
    const [second] = await tools.runTools([{ id: "2", name: "read_core_law_article", input: { act: "KK", article: "148" } }]);
    expect(eli.requested).toHaveLength(requests);
    expect(JSON.parse(second!.content).liveCheck).toMatchObject({ state: "UNREACHABLE" });
  });

  it("kopia sprawdzona w ciągu 7 dni odpowiada od razu; wersja sprawdzana w tle, nowsza kieruje dalej do ELI (2026-11-11)", async () => {
    const store = tempDir("lex-core-store-");
    const start = Date.parse("2026-09-23T12:00:00Z");
    await downloadedIndex(store, start);
    // Relations checked one day after download (the daily refresh).
    const checked = later(store, start + DAY, {});
    await checked.index.refresh();
    // Two days later ELI has a newer t.j.: the first read is served from the copy at once.
    const { eli, index } = later(store, start + 3 * DAY, { references: NEWER_TJ });
    const tools = new CoreLawToolRuntime(index);
    const [first] = await tools.runTools([{ id: "1", name: "read_core_law_article", input: { act: "KK", article: "148" } }]);
    // Served from the copy without waiting for ELI (the background check may already have finished).
    expect(JSON.parse(first!.content)).toMatchObject({ status: "OK", eli: "DU/2025/383", text: expect.stringContaining("Kto zabija") });
    for (let i = 0; i < 50 && !eli.requested.some((url) => url.endsWith("/DU/2025/383/references")); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(eli.requested).toContain("https://api.sejm.gov.pl/eli/acts/DU/2025/383/references");
    for (let i = 0; i < 50 && index.summary("DU/2025/383")?.currentEli !== "DU/2026/1500"; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(index.summary("DU/2025/383")).toMatchObject({ currentEli: "DU/2026/1500" });
  });

  // Release 0.2.137: one pass over all acts outlasted the job, which was cut with nothing packed.
  it("begins no further act after the time given and goes on from there in the next run", async () => {
    const dir = tempDir("lex-core-until-");
    let now = Date.parse("2027-01-01T00:00:00Z");
    const eli = fakeEli();
    const index = new CoreLawIndex(dir, (async (url: string) => {
      now += 60_000;
      return eli.fetcher(url);
    }) as never, undefined, () => now, 0);
    index.load(corpus());
    const all = index.summaries().length;
    await index.refresh({ until: now + 30_000 });
    const first = index.summaries().filter((act) => act.fetchedAt || act.lastError || act.unavailable).length;
    expect(first).toBeLessThan(all);
    expect(fs.existsSync(path.join(dir, "index.json"))).toBe(true);
    await index.refresh({ force: true });
    expect(index.summaries().filter((act) => act.fetchedAt || act.lastError || act.unavailable).length).toBe(all);
    // The next run with a limit: the act with no text comes before those only to be checked.
    const gone = index.summaries().filter((act) => act.fetchedAt).at(-1)!;
    fs.rmSync(path.join(dir, `${gone.eli.replaceAll("/", "_")}.json`));
    const again = new CoreLawIndex(dir, (async (url: string) => {
      now += 60_000;
      return eli.fetcher(url);
    }) as never, undefined, () => now, 0);
    again.load(corpus());
    eli.requested.length = 0;
    const held = index.summaries().filter((act) => act.fetchedAt && act.eli !== gone.eli).map((act) => act.eli);
    await again.refresh({ force: true, until: now + 3_600_000 });
    const firstOf = (list: string[]) => eli.requested.findIndex((url) => list.some((id) => url.includes(id)));
    expect(firstOf([gone.eli])).toBeGreaterThanOrEqual(0);
    expect(held.length).toBeGreaterThan(0);
    expect(firstOf(held)).toBeGreaterThan(firstOf([gone.eli]));
  });
});
