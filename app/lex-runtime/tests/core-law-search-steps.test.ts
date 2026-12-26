import { describe, expect, it } from "vitest";
import { CoreLawIndex } from "../src/core-law-index.js";
import { CoreLawSearchIndex, type SearchableArticle } from "../src/core-law-search.js";

const act = (eli: string, texts: Record<string, string>): SearchableArticle[] => Object.entries(texts).map(([article, text]) => ({ eli, title: eli, article, text }));
const first = act("DU/2020/1", { "1": "Roszczenie przedawnia się z upływem trzech lat.", "2": "Najemca opłaca czynsz co miesiąc." });
const second = act("DU/2020/2", { "1": "Kto zabiera cudzą rzecz w celu przywłaszczenia, podlega karze." });

describe("search index of the acts", () => {
  it("replaces one act's text and ranks as an index built anew", () => {
    const index = new CoreLawSearchIndex();
    index.add("a", first);
    index.add("b", second);
    const changed = act("DU/2020/1", { "1": "Roszczenie przedawnia się z upływem sześciu lat.", "3": "Wynajmujący wydaje lokal najemcy." });
    index.add("a", changed);
    const anew = new CoreLawSearchIndex([...second, ...changed]);
    for (const query of ["przedawnienie roszczenia", "czynsz najemcy", "kradzież cudzej rzeczy", "wydanie lokalu najemcy"]) expect(index.search(query)).toEqual(anew.search(query));
    expect(index.size).toBe(3);
    index.remove("b");
    expect(index.search("kradzież cudzej rzeczy")).toEqual([]);
  });

  it("lets the application answer while the index is completed, once for searches that wait together", async () => {
    const index = new CoreLawIndex("/nonexistent", (async () => { throw new Error("NO_NETWORK"); }) as never);
    let reads = 0;
    const acts = Array.from({ length: 30 }, (_, at) => ({ eli: `DU/2020/${at}`, articleCount: 1, fetchedAt: "2026-12-26", amendmentsAfter: [] }));
    Object.assign(index, {
      distinctSummaries: () => acts,
      readRecord: (eli: string) => {
        reads += 1;
        for (const until = performance.now() + 5; performance.now() < until; );
        return { eli, title: eli, articleOrder: ["1"], articles: { "1": `Roszczenie numer ${eli} przedawnia się.` } };
      }
    });
    let turns = 0;
    const clock = setInterval(() => { turns += 1; }, 1);
    await Promise.all([index.prepareSearch(), index.prepareSearch()]);
    clearInterval(clock);
    expect(turns).toBeGreaterThan(2);
    expect(reads).toBe(30);
    expect(index.search("przedawnienie roszczenia", { limit: 50 })).toHaveLength(30);
    expect(reads).toBe(30);
  });
});
