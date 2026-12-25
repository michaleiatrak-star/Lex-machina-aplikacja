import { describe, expect, it } from "vitest";
import { articlePlaces, divisionChanges, divisionHolds, divisionNumber, markSuperscripts } from "../src/amended-divisions.js";
import { postConsolidationImpact } from "../src/core-law-verification.js";

const KC = "Obwieszczenie\n„Art. 9. Do umów …”\nKSIĘGA TRZECIA\nZOBOWIĄZANIA\nTYTUŁ VI\nCzyny niedozwolone\nArt. 445. § 1. Sąd może.\nTYTUŁ XI\nSprzedaż\nDZIAŁ II\nRękojmia za wady\nArt. 561. § 1. Wada.\nArt. 561 1 . § 1. Jeżeli rzecz.\nArt. 576. Do wykonywania.\nDZIAŁ II 1\nRoszczenia sprzedawcy\nArt. 576 1 . § 1. Jeżeli rzecz nie miała.\nArt. 576[4]. Roszczenia.\nDZIAŁ III\nGwarancja\nArt. 577. § 1. Udzielenie.";
const NOWELA = "Art. 2. W ustawie z dnia 23 kwietnia 1964 r. – Kodeks cywilny (Dz. U. z 2022 r. poz. 1360) wprowadza się następujące zmiany:\n6) w art. 561 1 uchyla się § 3;\n8) w art. 568 w § 1 skreśla się zdanie drugie;\n9) w księdze trzeciej w tytule XI uchyla się dział II 1 ;\n10) w art. 577 1 § 2 otrzymuje brzmienie:\n„§ 2. Oświadczenie, o którym mowa w art. 445.”.\n";
const impact = (article: string, body = NOWELA, text = KC) =>
  postConsolidationImpact({ record: () => ({ text: body, textSource: "text", articleOrder: [], articles: {} }) as never }, ["DU/2022/2337"], article, "Kodeks cywilny", text);

describe("amendments of a whole division and of an article with a superscript", () => {
  it("reads the number of a division however it is written", () => {
    expect(["II 1", "II[1]", "drugi", "jedenasty", "IIb", "3a", "XIV"].map(divisionNumber)).toEqual(["2^1", "2^1", "2", "11", "2b", "3a", "14"]);
  });
  it("art. 576¹ KC is repealed with its division, the articles outside it are not", () => {
    const repealed = impact("576^1");
    expect(repealed).toMatchObject({ status: "AFFECTED", amendments: ["DU/2022/2337"] });
    expect("articleChanges" in repealed && repealed.articleChanges?.[0]?.kind).toBe("REPEALED");
    expect(impact("576^4").status).toBe("AFFECTED");
    for (const article of ["445", "576", "577", "561"]) expect(impact(article).status, article).toBe("UNAFFECTED");
  });
  it("art. 561¹ KC is changed though the amendment prints „561 1”", () => {
    expect(impact("561^1")).toMatchObject({ status: "AFFECTED" });
    expect(impact("577^1")).toMatchObject({ status: "AFFECTED" });
  });
  it("an article whose place is not known is not called unchanged", () => {
    expect(impact("576", NOWELA, "").status).toBe("UNKNOWN");
  });
  it("an article changed in its own point too stays on the list, and another act's division is not taken for this act's", () => {
    const both = impact("576", "Art. 2. W ustawie z dnia 23 kwietnia 1964 r. – Kodeks cywilny (Dz. U. poz. 1) wprowadza się następujące zmiany:\n1) w art. 576 § 1 otrzymuje brzmienie: „§ 1. Inaczej.”;\n2) w tytule XI uchyla się dział II.\n");
    expect(both).toMatchObject({ status: "AFFECTED", amendments: ["DU/2022/2337"] });
    expect(impact("445", "Art. 1. W ustawie z dnia 1 maja 2020 r. o żłobkach (Dz. U. poz. 1) uchyla się tytuł VI.\nArt. 2. W ustawie z dnia 2 maja 2020 r. o Policji (Dz. U. poz. 2) uchyla się art. 3.\n").status).toBe("UNKNOWN");
  });
  it("a division repealed and given anew by the same act is a change, not a repeal", () => {
    const anew = impact("576^1", NOWELA.replace("dział II 1 ;", "dział II 1 ;\n9a) dodaje się dział II 1 w brzmieniu:\n„DZIAŁ II 1\nRoszczenia\nArt. 576 1 . Nowe.”;"));
    expect("articleChanges" in anew && anew.articleChanges?.some((change) => change.kind === "REPEALED")).toBe(false);
    expect(anew.status).toBe("AFFECTED");
  });
  it("a heading of the table with a dash", () => {
    expect(articlePlaces("Rozdział 3 - Wyłączenie odpowiedzialności\nArt. 12. Kto.", "12")).toEqual([new Map([["rozdział", "3"]])]);
  });
  it("lists, ranges, the nested point and the new wording of a division", () => {
    expect(divisionChanges("27) uchyla się rozdziały 4 i 5;")[0]).toMatchObject({ kind: "REPEALED", level: "rozdział", numbers: ["4", "5"] });
    expect(divisionChanges("uchyla się rozdziały 4–7;")[0]!.numbers).toEqual(["4", "5", "6", "7"]);
    expect(divisionChanges("2) w dziale drugim: a) w rozdziale 1 w art. 5 uchyla się § 2, b) uchyla się rozdział IIb,")[0]).toMatchObject({ level: "rozdział", numbers: ["2b"], within: [{ level: "dział", number: "2" }] });
    expect(divisionChanges("5) rozdział 3 otrzymuje brzmienie: „Rozdział 3 …”;")[0]).toMatchObject({ kind: "REPLACED", numbers: ["3"] });
  });
  it("a new title, an annex or an article inside a division is no change of the whole", () => {
    for (const point of ["27) tytuł rozdziału 3 otrzymuje brzmienie: „Zadania”;", "w załączniku nr 3 do rozporządzenia uchyla się rozdział 7.", "w rozdziale 3 w art. 5 uchyla się § 2;", "12) po rozdziale 7 dodaje się rozdział 7a w brzmieniu: „…”;", "4) w art. 9 otrzymuje brzmienie: „uchyla się rozdział 3”;"]) {
      expect(divisionChanges(point), point).toEqual([]);
    }
  });
  it("a place that contradicts the named outer division is outside the change", () => {
    const [change] = divisionChanges("w dziale II uchyla się rozdział 3;");
    const text = "DZIAŁ I\nRozdział 3\nZadania\nArt. 5. Jeden.\nDZIAŁ II\nRozdział 3\nOrgany\nArt. 9. Dwa.";
    expect(divisionHolds(change!, articlePlaces(text, "5"))).toBe(false);
    expect(divisionHolds(change!, articlePlaces(text, "9"))).toBe(true);
  });
  it("superscripts are marked, note markers and other numbers are not", () => {
    expect(markSuperscripts("w art. 561 1 uchyla się § 3")).toBe("w art. 561^1 uchyla się § 3");
    expect(markSuperscripts("w art. 131 1a § 2, art. 385[1] – 385[3] i 131 1 a w § 1")).toBe("w art. 131^1a § 2, art. 385^1 – 385^3 i 131^1a w § 1");
    for (const same of ["w art. 5 1) uchyla się", "art. 10, 11 i 12 otrzymują", "w art. 5 ust. 1 pkt 2", "Dz. U. poz. 1360 i 2337", "art. 5 2. Ustawa", "art. 561^1"]) expect(markSuperscripts(same)).toBe(same);
  });
});
