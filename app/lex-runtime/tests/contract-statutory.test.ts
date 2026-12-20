import { describe, expect, it } from "vitest";
import { contractFlags, contractGraph, contractGraphPrompt } from "../src/contract-graph.js";
import { amountOf, contractYear, minimumPayFrom, settleStatutoryCheck, statutoryCatalogue, type StatutoryFlag } from "../src/contract-statutory.js";

// User 2026-12-20: a term the statute replaces ("umowa jest zmieniana przez ustawę, np. wynagrodzenie,
// umowa o pracę"), for each kind of agreement.
const EMPLOYMENT = [
  "UMOWA O PRACĘ",
  "zawarta w Lublinie dnia 5 stycznia 2026 r. pomiędzy:",
  "[PII:FIRM:0001] z siedzibą w Lublinie, KRS 0000234567, zwaną dalej „Pracodawcą”,",
  "a [PII:PERSON:0001], zwanym dalej „Pracownikiem”.",
  "1. Pracodawca zatrudnia Pracownika na stanowisku magazyniera w pełnym wymiarze czasu pracy, na czas nieokreślony.",
  "2. Pracownikowi przysługuje wynagrodzenie zasadnicze w wysokości 3 000 zł brutto miesięcznie.",
  "3. Pracownik będzie pracował 10 godzin dziennie od poniedziałku do piątku.",
  "4. Pracownikowi przysługuje urlop wypoczynkowy w wymiarze 15 dni w roku kalendarzowym.",
  "5. Okres wypowiedzenia umowy wynosi 7 dni dla każdej ze stron.",
  "6. Strony zawierają umowę o zakazie konkurencji po ustaniu stosunku pracy na 12 miesięcy; Pracodawca wypłaci Pracownikowi odszkodowanie w wysokości 10% wynagrodzenia.",
  "7. Za każde spóźnienie do pracy Pracownik zapłaci Pracodawcy karę umowną w wysokości 200 zł.",
  "8. Pracownik zrzeka się wynagrodzenia za pracę w godzinach nadliczbowych."
].join("\n");

const flagsOf = (text: string) => {
  const graph = contractGraph(text)!;
  return contractFlags(graph, graph.kind) as StatutoryFlag[];
};
const at = (flags: StatutoryFlag[], unit: string) => flags.filter((flag) => flag.unit === unit);

describe("an employment contract the labour code replaces", () => {
  const flags = flagsOf(EMPLOYMENT);
  it("the leave, the notice and the non-compete compensation are replaced, with what applies instead", () => {
    expect(at(flags, "pkt 4")).toEqual([expect.objectContaining({ level: "ZASTAPIONE", instead: expect.stringContaining("20 dni"), basis: [expect.objectContaining({ act: "KP", article: "154" }), expect.objectContaining({ act: "KP", article: "18" })] })]);
    expect(at(flags, "pkt 5")[0]).toMatchObject({ level: "ZASTAPIONE", instead: expect.stringContaining("2 tygodnie") });
    expect(at(flags, "pkt 6")[0]).toMatchObject({ level: "ZASTAPIONE", reason: "odszkodowanie 10% wynagrodzenia", basis: [expect.objectContaining({ article: "101²", unit: "§ 3" })] });
  });
  it("the pay is compared with the year's regulation; working time and the penalty stay risky", () => {
    expect(at(flags, "pkt 2")[0]).toMatchObject({ check: { amount: "MINIMUM_WAGE", value: 3000, year: 2026 } });
    expect(at(flags, "pkt 3")[0]).toMatchObject({ level: "RYZYKOWNA", reason: "10 godzin na dobę" });
    expect(at(flags, "pkt 7").map((flag) => flag.basis?.[0]?.article)).toContain("108");
    expect(at(flags, "pkt 8")[0]).toMatchObject({ level: "MOZLIWA_NIEWAZNA", basis: expect.arrayContaining([expect.objectContaining({ article: "84" })]) });
  });
  it("no rule of a civil contract applies to it", () => {
    expect(flags.some((flag) => flag.basis?.some((basis) => basis.article === "483"))).toBe(false);
  });
  it("the prompt lists the rules of the kind and what applies instead", () => {
    const prompt = contractGraphPrompt(contractGraph(EMPLOYMENT)!);
    expect(prompt).toContain("zastąpione przez ustawę");
    expect(prompt).toContain("Przepisy bezwzględnie obowiązujące dla tego rodzaju umowy");
    expect(prompt).toMatch(/porównaj z minimalnym wynagrodzeniem na 2026/u);
  });
});

describe("the amount of the year's regulation", () => {
  const flag = flagsOf(EMPLOYMENT).find((item) => item.check)!;
  it("with no regulation in the copy, the comparison stays open and says so", () => {
    expect(settleStatutoryCheck(flag, null)).toMatchObject({ level: "RYZYKOWNA", reason: expect.stringContaining("nie ma w lokalnej kopii ELI") });
  });
  it("a pay at or above it drops the mark, below it the statute replaces the term (amounts of the test, not of any year)", () => {
    expect(settleStatutoryCheck(flag, { year: 2026, wage: 2500, hourly: null, source: "rozporządzenie testowe" })).toBeNull();
    expect(settleStatutoryCheck(flag, { year: 2026, wage: 3500, hourly: null, source: "rozporządzenie testowe" })).toMatchObject({ level: "ZASTAPIONE", reason: expect.stringContaining("3500") });
    expect(settleStatutoryCheck(flag, { year: 2025, wage: 3500, hourly: null, source: "inny rok" })).toMatchObject({ level: "RYZYKOWNA" });
  });
  it("reads the amounts from the regulation's wording and parses Polish amounts", () => {
    expect(minimumPayFrom("§ 1. Ustala się minimalne wynagrodzenie za pracę w wysokości 1 234 zł. § 2. Ustala się minimalną stawkę godzinową w wysokości 12,34 zł.")).toEqual({ wage: 1234, hourly: 12.34 });
    expect([amountOf("4 300"), amountOf("4.300,00"), amountOf("31,50")]).toEqual([4300, 4300, 31.5]);
    expect(contractYear("zawarta w Lublinie dnia 5 stycznia 2026 r.")).toBe(2026);
  });
});

describe("other kinds of agreement", () => {
  const draft = (title: string, first: string, second: string, points: string[]) =>
    [title, "zawarta w Krakowie dnia 2 stycznia 2026 r. pomiędzy:", `${first},`, `a ${second}.`, ...points.map((point, index) => `${index + 1}. ${point}`)].join("\n");
  it("a mandate: the hourly rate of a natural person is compared, a company's is not", () => {
    const person = flagsOf(draft("UMOWA ZLECENIA", "Alfa sp. z o.o., KRS 0000123456, zwaną dalej „Zleceniodawcą”", "Jan Nowak, zwanym dalej „Zleceniobiorcą”", ["Zleceniobiorca będzie sprzątał biuro Zleceniodawcy.", "Wynagrodzenie wynosi 20 zł brutto za każdą godzinę wykonywania zlecenia.", "Umowa wchodzi w życie z dniem podpisania."]));
    expect(person.find((flag) => flag.check)).toMatchObject({ unit: "pkt 2", check: { amount: "MINIMUM_HOURLY", value: 20 } });
    const company = flagsOf(draft("UMOWA ZLECENIA", "Alfa sp. z o.o., KRS 0000123456, zwaną dalej „Zleceniodawcą”", "Beta sp. z o.o., KRS 0000654321, zwaną dalej „Zleceniobiorcą”", ["Zleceniobiorca będzie sprzątał biuro Zleceniodawcy.", "Wynagrodzenie wynosi 20 zł brutto za każdą godzinę wykonywania zlecenia.", "Umowa wchodzi w życie z dniem podpisania."]));
    expect(company.some((flag) => flag.check)).toBe(false);
  });
  it("a lease of a dwelling: a deposit over twelve months' rent and a lease over ten years", () => {
    const flags = flagsOf(draft("UMOWA NAJMU LOKALU MIESZKALNEGO", "Anna Wiśniewska, zwaną dalej „Wynajmującym”", "Tomasz Lewandowski, zwanym dalej „Najemcą”", ["Wynajmujący oddaje Najemcy do używania lokal mieszkalny na okres 15 lat.", "Czynsz wynosi 1 000 zł miesięcznie.", "Najemca wpłaca kaucję w wysokości 15 000 zł.", "Za opóźnienie w zapłacie czynszu Najemca zapłaci karę umowną 50 zł."]));
    expect(at(flags, "pkt 1")[0]).toMatchObject({ level: "ZASTAPIONE", basis: [expect.objectContaining({ article: "661" }), expect.anything()] });
    expect(at(flags, "pkt 3")[0]).toMatchObject({ level: "ZASTAPIONE", reason: expect.stringContaining("dwunastokrotność"), basis: [expect.objectContaining({ act: "UOPL", article: "6", unit: "ust. 1" })] });
    expect(at(flags, "pkt 4").find((flag) => flag.basis?.[0]?.article === "483")).toMatchObject({ level: "MOZLIWA_NIEWAZNA", instead: expect.stringContaining("odsetki") });
  });
  it("a consumer: a withdrawal shorter than 14 days and an excluded warranty", () => {
    const flags = flagsOf(draft("UMOWA SPRZEDAŻY", "Gamma sp. z o.o., NIP 1234567890, zwaną dalej „Sprzedawcą”", "Jan Nowak, zwanym dalej „Kupującym”", ["Sprzedawca sprzedaje Kupującemu rower przez sklep internetowy za cenę 2 000 zł.", "Kupujący może odstąpić od umowy w terminie 7 dni.", "Strony wyłączają odpowiedzialność z tytułu rękojmi."]));
    expect(at(flags, "pkt 2")[0]).toMatchObject({ level: "ZASTAPIONE", basis: expect.arrayContaining([expect.objectContaining({ act: "UPK", article: "27" })]) });
    expect(at(flags, "pkt 3").some((flag) => flag.basis?.some((basis) => basis.article === "558"))).toBe(true);
  });
  it("each kind has its own catalogue", () => {
    const topics = (text: string) => statutoryCatalogue(contractGraph(text)!.kind!).map((rule) => rule.topic);
    expect(topics(EMPLOYMENT)).toEqual(expect.arrayContaining(["wynagrodzenie", "urlop wypoczynkowy", "okres wypowiedzenia"]));
    expect(topics(EMPLOYMENT)).not.toContain("kara umowna");
  });
});
