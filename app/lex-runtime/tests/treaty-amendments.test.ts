import { describe, expect, it } from "vitest";
import { articleChanges } from "../src/amendment-instructions.js";
import { postConsolidationImpact } from "../src/core-law-verification.js";
import { amendmentMentionsArticle } from "../src/temporal-source-freshness.js";
import type { CoreActRecord } from "../src/core-law-index.js";

// The form of amendments to a treaty in the journal: no "w ustawie …", no numbered points of an amending act.
const AMENDMENTS = [
  "Poprawki do Statutu dotyczące nowej zbrodni",
  "1. Uchyla się artykuł 5 ust. 2.",
  "2. Następującą treść dodaje się po artykule 8 Statutu:",
  "Artykuł 8 bis",
  "Trybunał może wykonywać jurysdykcję zgodnie z artykułem 13 ust. (a), na zasadach określonych w artykule 12.",
  "6. Pierwsze zdanie artykułu 9 ust. 1 Statutu zastępuje się następującym zdaniem:",
  "Elementy stanowią pomoc w interpretacji i stosowaniu artykułu 6, 7 i 8."
].join("\n");
const index = { record: () => ({ textSource: "html", text: AMENDMENTS, articleOrder: [], articles: {} }) as unknown as CoreActRecord };
const impact = (article: string) => postConsolidationImpact(index, ["DU/2018/1"], article, "Statut Trybunału").status;

describe("poprawki do umowy międzynarodowej („artykuł 5”, nie „art. 5”)", () => {
  it("artykuł zmieniany nie uchodzi za nietknięty", () => {
    expect(amendmentMentionsArticle(AMENDMENTS.toLocaleLowerCase("pl"), "5")).toBe(true);
    for (const article of ["5", "8", "9"]) expect(impact(article), article).toBe("AFFECTED");
  });
  it("artykuł tylko przywołany albo nienazwany jest nietknięty", () => {
    for (const article of ["6", "7", "12", "13", "21", "61"]) expect(impact(article), article).toBe("UNAFFECTED");
    expect(articleChanges(AMENDMENTS, "13")).toEqual([]);
  });
});
