import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clausesOfArticle, scopeCovers, scopeOf, structureOf } from "../src/collision-clauses.js";
import { CoreLawIndex } from "../src/core-law-index.js";
import { CoreLawToolRuntime } from "../src/core-law-tool-runtime.js";

// User 2026-12-21: "zobacz czy mamy powiązania ustaw w postaci lex specialis i czy nasz system i
// Piotrowski to wykryją". Neither did: art. 556 k.c. read alone gave no sign of art. 43a u.p.k.
describe("collision clauses between acts", () => {
  const clause = (text: string, selfKey: string | null = null) =>
    clausesOfArticle({ eli: "DU/2026/1", title: "x", article: "1", text, selfKey });

  it("reads an exclusion with its structural scope", () => {
    const [c] = clause("Art. 43a. 1. Do umów sprzedaży nie stosuje się przepisów księgi trzeciej tytułu XI działu II ustawy z dnia 23 kwietnia 1964 r. – Kodeks cywilny (Dz. U. z 2026 r. poz. 795).");
    expect(c).toMatchObject({ kind: "WYLACZENIE", targetAddress: "DU/2026/795" });
    expect(c!.scope!.units).toEqual([["księga", "3"], ["tytuł", "11"], ["dział", "2"]]);
  });

  it("reads supplementary use, open special provisions and references", () => {
    expect(clause("Art. 300. W sprawach nieunormowanych przepisami prawa pracy do stosunku pracy stosuje się odpowiednio przepisy Kodeksu cywilnego.", "kodeks pracy")[0])
      .toMatchObject({ kind: "POSILKOWE", targetName: "Kodeksu cywilnego", scope: null });
    expect(clause("Art. 775. Przepisy tytułu niniejszego stosuje się do przewozu tylko o tyle, o ile przewóz ten nie jest uregulowany odrębnymi przepisami.")[0])
      .toMatchObject({ kind: "ODREBNE", targetName: null });
    expect(clause("Przepisu ust. 1 nie stosuje się w przypadkach określonych w art. 40 Kodeksu pracy.")[0])
      .toMatchObject({ kind: "ODESLANIE", scope: { articles: ["40"] } });
  });

  it("skips a defined short name and an act named outside the clause", () => {
    expect(clause("Pracownikom przysługuje odprawa, o której mowa w ustawie z dnia 26 czerwca 1974 r. – Kodeks pracy (Dz. U. z 2025 r. poz. 277), zwanej dalej „Kodeksem pracy”.")).toEqual([]);
    expect(clause("Przepisów ust. 2–4 nie stosuje się do postępowania w sprawie planu finansowego; wynagrodzenie ustala się zgodnie z przepisami Kodeksu pracy.").filter((c) => c.targetName)).toEqual([]);
  });

  it("reads superscript ranges printed as separate numbers", () => {
    const scope = scopeOf("Przepisów art. 720 2 –720 5 Kodeksu cywilnego");
    expect(scope!.ranges).toEqual([["720²", "720⁵"]]);
    expect(scopeCovers(scope, "720³", undefined)).toBe(true);
    expect(scopeCovers(scope, "720", undefined)).toBe(false);
  });

  it("maps articles to their headings, roman and ordinal numbers alike", () => {
    const structure = structureOf([
      "KSIĘGA TRZECIA", "TYTUŁ XI", "DZIAŁ II", "Art. 556. Sprzedawca odpowiada.", "Art. 556 [1] . § 1. Wada.",
      "DZIAŁ III", "Art. 577. Gwarancja.", "DZIAŁ SZÓSTY", "Rozdział I", "Art. 128. Czas pracy."
    ].join("\n"));
    expect(structure.get("556¹")).toEqual([["księga", "3"], ["tytuł", "11"], ["dział", "2"]]);
    expect(structure.get("577")).toEqual([["księga", "3"], ["tytuł", "11"], ["dział", "3"]]);
    expect(scopeCovers(scopeOf("przepisów działu szóstego"), "128", structure.get("128"))).toBe(true);
  });

  it("shows art. 43a u.p.k. when art. 556 k.c. is read, and not at art. 535", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-coll-"));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-coll-corpus-"));
    fs.mkdirSync(path.join(root, "dr-02-cywilne"));
    fs.writeFileSync(path.join(root, "dr-02-cywilne", "MAPA-AKTOW.md"),
      "| Kodeks cywilny | Dz.U. 2026 poz. 795 t.j. | `mod-KC` | ✅ |\n| Ustawa o prawach konsumenta | Dz.U. 2026 poz. 1244 t.j. | `mod-UPK` | ✅ |\n");
    const acts: Record<string, unknown> = {};
    for (const eli of ["DU/2026/795", "DU/2026/1244"]) {
      const file = `${eli.replace(/\//gu, "_")}.json`;
      const seed = path.resolve(__dirname, "../../../core-law-seed", file);
      fs.copyFileSync(seed, path.join(dir, file));
      const held = JSON.parse(fs.readFileSync(seed, "utf8"));
      acts[eli] = { title: held.title, status: held.status, textSource: held.textSource, articleCount: held.articleOrder.length,
        fetchedAt: held.fetchedAt, currentEli: eli };
    }
    fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ blockedUntil: null, acts }));
    const index = new CoreLawIndex(dir, (async () => { throw new Error("NO_NETWORK"); }) as never);
    index.load(root);
    const tools = new CoreLawToolRuntime(index);
    const [sale, warranty] = await tools.runTools([
      { id: "1", name: "read_core_law_article", input: { act: "Dz.U. 2026 poz. 795", article: "556" } },
      { id: "2", name: "read_core_law_article", input: { act: "Dz.U. 2026 poz. 795", article: "535" } }
    ]);
    const at556 = JSON.parse(sale!.content);
    expect(at556.lexSpecialis.fromOtherActs).toContainEqual(expect.objectContaining({
      kind: "wyłączenie", eli: "DU/2026/1244", article: "43a", reaches: "jednostka", act: expect.stringContaining("o prawach konsumenta")
    }));
    const at535 = JSON.parse(warranty!.content);
    expect((at535.lexSpecialis?.fromOtherActs ?? []).some((c: { article: string }) => c.article === "43a")).toBe(false);
    // Kept next to the copy: a new index reads it instead of every act again.
    const stored = JSON.parse(fs.readFileSync(path.join(dir, "collisions.json"), "utf8"));
    expect(stored.acts["DU/2026/1244"].clauses.some((c: { sourceArticle: string }) => c.sourceArticle === "43a")).toBe(true);
  });
});
