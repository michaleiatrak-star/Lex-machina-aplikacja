import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CoreLawIndex, SCAN_WAITS, damagedLayer, namesPlainAct } from "../src/core-law-index.js";
import { FinalizationGate, markUnverifiedReferences } from "../src/finalization-gate.js";
import { applyAutomaticVerificationMarkers } from "../src/gate-i-auto-verification.js";
import { stripUnbackedVerificationMarkers } from "../src/status-consistency-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { resolveActByTitle, verifyFromCoreLaw } from "../src/core-law-verification.js";
import { emptyCatalog, isPlainAct, plainRefs, refreshEliCatalog } from "../src/eli-catalog.js";

const CHILD = "Konwencja o prawach dziecka, przyjęta przez Zgromadzenie Ogólne Narodów Zjednoczonych dnia 20 listopada 1989 r.";
const TAX = "Umowa między Rzecząpospolitą Polską a Republiką Malty w sprawie unikania podwójnego opodatkowania i zapobiegania uchylaniu się od opodatkowania w zakresie podatków od dochodu, sporządzona w La Valetta dnia 7 stycznia 1994 r.";
const previous = process.env.LEX_ELI_FULL_CATALOG;
afterEach(() => { if (previous === undefined) delete process.env.LEX_ELI_FULL_CATALOG; else process.env.LEX_ELI_FULL_CATALOG = previous; });
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "lex-plain-"));

// The PIT act stands in a map row, the rest only in the catalogue.
function copy(options: { ocr?: ConstructorParameters<typeof CoreLawIndex>[5]; scan?: boolean } = {}) {
  process.env.LEX_ELI_FULL_CATALOG = "1";
  const corpus = temp();
  const map = path.join(corpus, "dr-06-podatki-finanse-publiczne-aml");
  fs.mkdirSync(map);
  fs.writeFileSync(path.join(map, "MAPA-AKTOW.md"), "| Ustawa o PIT | Dz.U. 1991 poz. 350 |\n");
  const directory = temp();
  const now = new Date().toISOString();
  fs.writeFileSync(path.join(directory, "eli-catalog.json"), JSON.stringify({
    ...emptyCatalog(), builtAt: now, plainReadAt: now, complete: true,
    plain: {
      "DU/1991/526": { title: CHILD, type: "Konwencja" },
      "DU/1995/49": { title: TAX, type: "Umowa międzynarodowa" },
      "DU/2014/301": { title: "Ustawa z dnia 21 lutego 2014 r. o funduszu sołeckim", type: "Ustawa" }
    }
  }));
  const acts: Record<string, [string, string]> = {
    "DU/1991/350": ["Ustawa z dnia 26 lipca 1991 r. o podatku dochodowym od osób fizycznych", "Art. 3. Osoba mająca miejsce zamieszkania w Polsce podlega opodatkowaniu od całości dochodów."],
    "DU/1991/526": [CHILD, "Artykuł 1\nDziecko oznacza każdą istotę ludzką w wieku poniżej osiemnastu lat.\nArtykuł 2\nPaństwa szanują prawa dziecka."],
    "DU/1995/49": [TAX, "Artykuł 1\nUmowa dotyczy osób mających miejsce zamieszkania w Polsce i opodatkowania ich dochodów, dochodów i dochodów.\nArtykuł 2\nPodatki od dochodu."],
    "DU/2014/301": ["Ustawa z dnia 21 lutego 2014 r. o funduszu sołeckim", "Art. 1. Ustawa określa zasady wyodrębnienia funduszu sołeckiego.\nArt. 2. Fundusz jest wyodrębniony w budżecie gminy."]
  };
  acts["DU/2024/1572"] = ["Ustawa z dnia 1 października 2024 r. o zmianie ustawy o finansach publicznych", "Art. 1. W ustawie wprowadza się zmiany."];
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    const eli = /acts\/(DU\/\d+\/\d+)/u.exec(url)?.[1] ?? "";
    const [title, text] = acts[eli] ?? ["", ""];
    const scan = Boolean(options.scan) && eli === "DU/1991/526";
    if (url.endsWith("/text.html")) return new Response(text.split("\n").map((line) => `<p>${line}</p>`).join(""));
    if (url.endsWith("/text.pdf")) return new Response(new TextEncoder().encode("%PDF-1.4 obraz"));
    if (url.endsWith("/references")) return Response.json(eli === "DU/2014/301" ? { "Akty zmieniające": [{ act: { ELI: "DU/2024/1572", title: "Ustawa o zmianie", status: "obowiązujący", year: 2024, pos: 1572 }, date: "2025-01-01" }] } : {});
    return acts[eli] ? Response.json({ title, status: "obowiązujący", type: "Ustawa", textHTML: !scan, textPDF: scan }) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  const pdf = { extract: async () => ({ text: "", pages: 2, pageTexts: ["", ""] }) };
  const index = new CoreLawIndex(directory, fetcher, pdf as never, undefined, 0, options.ocr ?? null);
  index.load(corpus);
  return { index, calls };
}

describe("acts in force without a consolidated text", () => {
  it("are treaties and statutes with rules of their own", () => {
    expect(isPlainAct({ title: CHILD, type: "Konwencja" })).toBe(true);
    expect(isPlainAct({ title: "Ustawa z dnia 23 września 2016 r. o pozasądowym rozwiązywaniu sporów konsumenckich", type: "Ustawa" })).toBe(true);
    expect(isPlainAct({ title: "Ustawa z dnia 6 czerwca 1997 r. - Przepisy wprowadzające Kodeks karny", type: "Ustawa" })).toBe(true);
    for (const title of [
      "Ustawa z dnia 9 maja 2025 r. o zmianie ustawy - Prawo budowlane",
      "Ustawa z dnia 9 maja 2025 r. zmieniająca ustawę o podatku",
      "Ustawa z dnia 9 maja 2025 r. o ratyfikacji Konwencji o prawach dziecka",
      "Ustawa z dnia 21 grudnia 2001 o zmianie ustawy o uprawnieniach do bezpłatnych przejazdów",
      "Ustawa z dnia 5 lipca 1922 r. w przedmiocie ratyfikacji konwencji handlowej między Polską a Szwajcarją",
      "Ustawa budżetowa na rok 2025 z dnia 9 stycznia 2025 r."
    ]) expect(isPlainAct({ title, type: "Ustawa" }), title).toBe(false);
    expect(isPlainAct({ title: "Rozporządzenie w sprawie wzoru", type: "Rozporządzenie" })).toBe(false);
  });

  it("are listed from ELI once a day; an act with a consolidated text is not among them and an empty answer erases nothing", async () => {
    const directory = temp();
    const items = [{ ELI: "DU/1991/526", title: CHILD, type: "Konwencja" }];
    let held = items;
    const calls: string[] = [];
    const fetcher = async (url: string) => {
      calls.push(url);
      return { ok: true, status: 200, json: async () => ({ items: url.includes("type=Konwencja") ? held : [] }) };
    };
    const { catalog } = await refreshEliCatalog({ directory, fetcher, gapMs: 0 });
    expect(plainRefs(catalog)).toEqual([{ eli: "DU/1991/526", title: CHILD, treaty: true, domains: ["dr-14-prawo-ue-miedzynarodowe-prawa-czlowieka"] }]);
    const read = calls.length;
    await refreshEliCatalog({ directory, fetcher, gapMs: 0 });
    expect(calls.length).toBe(read + 1);
    held = [];
    const later = await refreshEliCatalog({ directory, fetcher, gapMs: 0, now: () => Date.now() + 25 * 3_600_000 });
    expect(plainRefs(later.catalog)).toHaveLength(1);
    expect(plainRefs({ ...catalog, acts: { "DU/1991/526": { eli: "DU/1991/526", tj: "DU/2026/1" } as never } })).toEqual([]);
  });

  it("are held, found by name and never push out the acts of the maps", async () => {
    const { index } = copy();
    await index.refresh({});
    expect(index.summaries().filter((act) => act.articleCount > 0).map((act) => [act.eli, act.plain ?? null])).toEqual([
      ["DU/1991/350", null], ["DU/1991/526", "TREATY"], ["DU/1995/49", "TREATY"], ["DU/2014/301", "STATUTE"]
    ]);
    // What amended a statute never consolidated is known from the first reading.
    expect(index.summary("DU/2014/301")!.amendmentsAfter.map((item) => item.eli)).toEqual(["DU/2024/1572"]);
    const ordinary = index.search("opodatkowanie dochodów osoby mającej miejsce zamieszkania w Polsce");
    expect(ordinary.map((hit) => hit.eli)).toEqual(["DU/1991/350"]);
    expect(index.search("umowa z Maltą o unikaniu podwójnego opodatkowania dochodu")[0]?.eli).toBe("DU/1995/49");
    expect(index.search("konwencja o prawach dziecka wiek dziecka")[0]?.eli).toBe("DU/1991/526");
    expect(index.search("dochód", { eli: "DU/1995/49" }).length).toBeGreaterThan(0);
    expect(index.resolve("Konwencja o prawach dziecka")?.eli).toBe("DU/1991/526");
    expect(resolveActByTitle(index, "Konwencji o prawach dziecka")).toBe("DU/1991/526");
    expect(resolveActByTitle(index, "ustawy o podatku dochodowym od osób fizycznych")).toBe("DU/1991/350");
  });

  it("a scan is not read by OCR until the act is asked for", async () => {
    const read: number[] = [];
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => { read.push(...pages); return pages.map((page) => ({ page, text: `Artykuł ${page}\nDziecko ma prawo do opieki rodziców i ochrony ze strony państwa.` })); } };
    const { index, calls } = copy({ scan: true, ocr: ocr as never });
    await index.refresh({});
    expect(read).toEqual([]);
    expect(index.summary("DU/1991/526")).toMatchObject({ unavailable: SCAN_WAITS, lastError: null, articleCount: 0 });
    calls.length = 0;
    await index.refresh({});
    expect(calls.filter((url) => url.includes("DU/1991/526"))).toEqual([]);
    const asked = await index.addMissingAct({ currentEli: "DU/1991/526", baseEli: "DU/1991/526", inputEli: "DU/1991/526", title: CHILD } as never);
    expect(asked.ready).toBe(true);
    expect(read).toEqual([1, 2]);
    expect(index.summary("DU/1991/526")).toMatchObject({ unavailable: null, articleCount: 2 });
  });

  it("a text layer of misread characters is told from a readable one", () => {
    const good = "Każda z Umawiających się Stron zapewni obywatelom drugiej Strony ochronę prawną (art. 3 ust. 2), jeżeli przepisy tak stanowią. ".repeat(12);
    const bad = "Ka:i:da z Umaw1ającycb s!ę Str~n zapewn' oby'\\vatelom dr\\lgiej . _ Str(l,ny o_chro:nę pr~wną , -.. ".repeat(12);
    expect(damagedLayer(good)).toBe(false);
    expect(damagedLayer(bad)).toBe(true);
    // Too little to judge by.
    expect(damagedLayer("·~ :; _ a~b")).toBe(false);
  });

  it("a query names an act by the words of its title, not by its kind", () => {
    expect(namesPlainAct("fundusz sołecki a budżet gminy", "Ustawa z dnia 21 lutego 2014 r. o funduszu sołeckim")).toBe(true);
    expect(namesPlainAct("umowa sprzedaży samochodu", TAX)).toBe(false);
    expect(namesPlainAct("podatek od dochodu z najmu", TAX)).toBe(false);
  });

  it("marks an article read in an official scan 🟨 with its place, right after the citation; never ✅, and ⚠️ where the reading does not show it", async () => {
    const ocr = { recognizePages: async (_data: Uint8Array, pages: number[]) => pages.map((page) => ({ page, text: `Artykuł ${page}\nDziecko ma prawo do opieki rodziców i ochrony ze strony państwa.` })) };
    const { index } = copy({ scan: true, ocr: ocr as never });
    await index.refresh({});
    await index.addMissingAct({ currentEli: "DU/1991/526", baseEli: "DU/1991/526", inputEli: "DU/1991/526", title: CHILD } as never);
    const answer = "Dobro dziecka chroni art. 2 Konwencji o prawach dziecka, a nie art. 40 Konwencji o prawach dziecka.";
    const ledger = new VerificationLedger();
    const read = (claim: string) => verifyFromCoreLaw({ index, claim, kind: "statute", act: "DU/1991/526", toolCallId: "t" });
    const found = read("art. 2 Konwencji o prawach dziecka");
    expect(found).toMatchObject({ decision: "RECORD" });
    if (found.decision !== "RECORD") return;
    expect(found.record).toMatchObject({ status: "UNVERIFIED", officialAnchor: true });
    expect(read("art. 40 Konwencji o prawach dziecka").decision).toBe("DENY");
    ledger.add(found.record);
    const auto = applyAutomaticVerificationMarkers(answer, ledger).text;
    expect(auto).toBe(answer);
    const marked = markUnverifiedReferences(auto, new FinalizationGate().evaluate(auto, ledger));
    expect(marked).toBe(
      "Dobro dziecka chroni art. 2 Konwencji o prawach dziecka 🟨 [KOTWICA-URZĘDOWA: Dz.U. 1991 poz. 526, skan odczytany maszynowo; brzmienie porównaj z oryginałem], a nie art. 40 Konwencji o prawach dziecka ⚠️ [NIEWERYFIKOWANE]."
    );
    expect(new FinalizationGate().evaluate(marked, ledger).result).not.toBe("BLOCKED");
    expect(stripUnbackedVerificationMarkers(marked, ledger).text).toBe(marked);
  });
});
