import { describe, expect, it } from "vitest";
import { contractGraph, contractGraphPrompt, contractUnits, articleUnit, contractDependencies, contractFlags, contractKind, contractParties, contractSubject } from "../src/contract-graph.js";

// The structure of the agreement of the user report (2026-11-06), without its data.
const agreement = [
  "Porozumienie stron o rozwiązaniu umowy o pracę",
  "zawarte w dniu 9 października 2024 r. pomiędzy:",
  "Spółką X sp. z o.o., zwaną dalej „Pracodawcą”,",
  "a Panem Y, zwanym dalej „Pracownikiem”.",
  "1. Łącząca Strony umowa o pracę zostaje rozwiązana z dniem 31 października 2024 r.",
  "2. W okresie od dnia 9 października 2024 r. do dnia 31 października 2024 r. Pracodawca zwalnia",
  "Pracownika z obowiązku świadczenia pracy z zachowaniem prawa do wynagrodzenia.",
  "3. Porozumienie stanowi całkowite porozumienie pomiędzy Stronami.",
  "4. Strony wspólnie uzgadniają, że zobowiązują się do zachowania poufności.",
  "5. Za każde nieuprawnione naruszenie każda ze stron zobowiązana będzie do zapłaty kary w kwocie",
  "5.000,00 zł",
  "6. Pracownik zobowiązuje się zachować w ścisłej tajemnicy wszelkie informacje (zwane dalej „Informacjami”).",
  "7. Obowiązek określony w ust. 6 odnosi się do wszelkich informacji.",
  "8. Pracownik oświadcza, że ponosi odpowiedzialność za szkodę wywołaną ujawnieniem Informacji.",
  "9. W sytuacji powzięcia informacji przez Pracodawcę o naruszeniu zapisów nr 6, 7 i 8, Pracownik zobowiązany będzie do zapłaty kary w kwocie 20.000,00 zł za każde naruszenie.",
  "10. Na mocy niniejszego porozumienia Pracownik zrzeka się wszystkich roszczeń przeszłych i przyszłych względem Pracodawcy.",
  "11. Pracownik po ustaniu stosunku pracy zobowiązuje się do nienaruszania zasad uczciwej konkurencji.",
  "12.W sytuacji powzięcia informacji przez Pracodawcę o naruszeniu zapisu nr 11, Pracownik zobowiązany będzie do zapłaty kary w kwocie 20.000,00 zł za każde naruszenie.",
  "13. Porozumienie sporządzono w dwóch egzemplarzach."
].join("\n");

const lease = [
  "UMOWA NAJMU",
  "zawarta w dniu 1 lutego 2024 r. pomiędzy A, zwanym dalej „Wynajmującym”, a B, zwanym dalej „Najemcą”.",
  "§ 1 Wynajmujący oddaje Najemcy lokal do używania.",
  "§ 2 Najemca zobowiązuje się płacić czynsz do 10. dnia miesiąca.",
  "§ 3 Wynajmujący zobowiązuje się dokonywać napraw obciążających wynajmującego w terminie 14 dni.",
  "§ 4 Za opóźnienie w zapłacie czynszu, o którym mowa w § 2, Najemca zapłaci karę umowną w wysokości 500 zł za każdy dzień.",
  "§ 5 Po zakończeniu najmu Wynajmujący wypłaci Najemcy zwrot kaucji.",
  "§ 6 Najemca zrzeka się wszelkich roszczeń wobec Wynajmującego."
].join("\n");

describe("the relation graph of a delivered agreement (user report 2026-11-06)", () => {
  it("numbered points in order; an amount at the start of a line is no point", () => {
    expect(contractUnits(agreement).map((unit) => unit.unit)).toEqual(Array.from({ length: 13 }, (_, index) => `pkt ${index + 1}`));
  });

  it("pkt 10 cancels the employee's rights of pkt 2 and pkt 5; pkt 5 and pkt 9 sanction the same confidentiality", () => {
    const graph = contractGraph(agreement)!;
    expect(graph.parties).toEqual(["Pracodawca", "Pracownik"]);
    const edges = graph.edges.map((edge) => `${edge.from} ${edge.relation} ${edge.to}`);
    expect(edges).toEqual(expect.arrayContaining([
      "pkt 10 ZNOSI PRAWO pkt 2",
      "pkt 10 ZNOSI PRAWO pkt 5",
      "pkt 5 PODWÓJNA SANKCJA pkt 9",
      "pkt 9 SANKCJONUJE pkt 6",
      "pkt 9 SANKCJONUJE pkt 8",
      "pkt 12 SANKCJONUJE pkt 11",
      "pkt 7 ODSYŁA pkt 6"
    ]));
    expect(edges.some((edge) => edge.includes("PODWÓJNA SANKCJA pkt 12"))).toBe(false);
    const prompt = contractGraphPrompt(graph);
    expect(prompt).toContain("Bilans — Pracownik:");
    expect(prompt).not.toContain("Informacjami:");
  });

  it("any contract with §: the lessee's waiver against the deposit, the lessor's duty without a sanction", () => {
    const graph = contractGraph(lease)!;
    expect(graph.parties).toEqual(["Wynajmujący", "Najemca"]);
    const edges = graph.edges.map((edge) => `${edge.from} ${edge.relation} ${edge.to}`);
    expect(edges).toEqual(expect.arrayContaining(["§ 6 ZNOSI PRAWO § 5", "§ 4 SANKCJONUJE § 2"]));
    expect(graph.edges.find((edge) => edge.relation === "ASYMETRIA")?.from).toContain("§ 3");
  });

  it("no graph without points or parties", () => {
    expect(contractGraph("Zwykły list bez punktów.")).toBeNull();
  });
});

// User 2026-12-20: a short lease contradicting itself; the case file shows its dependency matrix.
const contradicting = [
  "UMOWA NAJMU LOKALU MIESZKALNEGO",
  "zawarta w Krakowie dnia 2 stycznia 2026 r. pomiędzy:",
  "A, zwaną dalej „Wynajmującym”,",
  "a B, zwanym dalej „Najemcą”.",
  "1. Wynajmujący oddaje Najemcy do używania lokal mieszkalny przy ul. Długiej 5 w Krakowie.",
  "2. Czynsz wynosi 2 500 zł miesięcznie i jest płatny do 10. dnia każdego miesiąca.",
  "3. Umowa zostaje zawarta na czas oznaczony 12 miesięcy i żadna ze stron nie może jej wypowiedzieć przed upływem tego terminu.",
  "4. Każda ze stron może wypowiedzieć umowę w każdym czasie z zachowaniem miesięcznego okresu wypowiedzenia.",
  "5. Za opóźnienie w zapłacie czynszu Najemca zapłaci karę umowną 50 zł za każdy dzień opóźnienia.",
  "6. Najemca wpłaca kaucję w wysokości 3 000 zł, którą Wynajmujący zwróci w terminie 14 dni od wydania lokalu.",
  "7. Czynsz najmu wynosi 3 000 zł miesięcznie.",
  "8. Najemca zrzeka się wszelkich roszczeń wobec Wynajmującego, w tym roszczenia o zwrot kaucji."
].join("\n");

describe("an agreement contradicting itself", () => {
  const graph = contractGraph(contradicting)!;
  const edge = (from: string, relation: string, to: string) => graph.edges.find((item) => item.from === from && item.relation === relation && item.to === to);
  it("two amounts of the rent and a prohibition against a permission are contradictions", () => {
    expect(edge("pkt 2", "SPRZECZNOŚĆ", "pkt 7")?.note).toContain("czynsz");
    expect(edge("pkt 3", "SPRZECZNOŚĆ", "pkt 4")?.note).toContain("wypowiedzenie");
    // The deposit (3 000 zł) and the second rent (3 000 zł) are different subjects.
    expect(edge("pkt 6", "SPRZECZNOŚĆ", "pkt 7")).toBeUndefined();
  });
  it("the penalty sanctions the rent, the waiver cancels the return of the deposit", () => {
    expect(edge("pkt 5", "SANKCJONUJE", "pkt 2")).toBeDefined();
    expect(graph.nodes.find((item) => item.unit === "pkt 5")).toMatchObject({ bound: ["Najemca"], favour: ["Wynajmujący"], kinds: ["KARA"] });
    expect(graph.nodes.find((item) => item.unit === "pkt 6")).toMatchObject({ favour: ["Najemca"], kinds: ["PRAWO"] });
    expect(graph.nodes.find((item) => item.unit === "pkt 3")?.bound).toEqual(["obie strony"]);
    expect(edge("pkt 8", "ZNOSI PRAWO", "pkt 6")).toBeDefined();
  });
  it("an amount repeated, or a permission alone, is no contradiction", () => {
    const same = contractGraph(contradicting.replace("3 000 zł miesięcznie", "2 500 zł miesięcznie").replace("żadna ze stron nie może jej wypowiedzieć", "strony mogą ją przedłużyć"))!;
    expect(same.edges.filter((item) => item.relation === "SPRZECZNOŚĆ")).toEqual([]);
  });
});

// User 2026-12-20: the marks and their basis follow the type of the agreement and of its parties.
const draft = (title: string, first: string, second: string, points: string[]) =>
  [title, "zawarta w Krakowie dnia 2 stycznia 2026 r. pomiędzy:", `${first},`, `a ${second}.`, ...points.map((point, index) => `${index + 1}. ${point}`)].join("\n");
const kindOf = (text: string) => contractKind(text, contractParties(text));

describe("the type and subject of an agreement", () => {
  it("an employment contract, a B2B, a consumer and a private agreement", () => {
    const work = draft("UMOWA O PRACĘ", "X sp. z o.o. z siedzibą w Krakowie, KRS 0000123456, zwaną dalej „Pracodawcą”", "Jan Kowalski, zwanym dalej „Pracownikiem”", ["Pracownik będzie wykonywał pracę na stanowisku księgowego."]);
    expect(kindOf(work)).toMatchObject({ type: "PRACA", subject: "PRACA" });
    const b2b = draft("UMOWA DOSTAWY", "Alfa sp. z o.o., NIP 1234567890, zwaną dalej „Dostawcą”", "Beta S.A., KRS 0000654321, zwaną dalej „Odbiorcą”", ["Dostawca zobowiązuje się dostarczać Odbiorcy części zamienne."]);
    expect(kindOf(b2b)).toMatchObject({ type: "B2B", subject: "DOSTAWA" });
    const b2c = draft("UMOWA SPRZEDAŻY", "Gamma sp. z o.o., NIP 1234567890, zwaną dalej „Sprzedawcą”", "Jan Nowak, zwanym dalej „Kupującym”", ["Sprzedawca sprzedaje Kupującemu rower."]);
    expect(kindOf(b2c)).toMatchObject({ type: "KONSUMENCKA", subject: "SPRZEDAZ" });
    expect(kindOf(contradicting)).toMatchObject({ type: "PRYWATNA", subject: "NAJEM", dwelling: true });
  });
  it("a lease of land, a consortium and a mandate", () => {
    expect(contractSubject("UMOWA DZIERŻAWY\n1. Wydzierżawiający oddaje Dzierżawcy grunt rolny do używania i pobierania pożytków.")).toBe("DZIERZAWA");
    expect(contractSubject("UMOWA KONSORCJUM\n1. Strony tworzą konsorcjum w celu wspólnego złożenia oferty.")).toBe("KONSORCJUM");
    expect(contractSubject("UMOWA ZLECENIA\n1. Zleceniobiorca zobowiązuje się dokonać dla Zleceniodawcy czynności.")).toBe("ZLECENIE");
  });
});

describe("marks of terms by the type of agreement", () => {
  const levelOf = (text: string) => {
    const graph = contractGraph(text)!;
    return contractFlags(graph, graph.kind).filter((flag) => /zrzecz/u.test(flag.reason));
  };
  it("a waiver: void under the labour code, possibly unfair to a consumer, risky between private parties", () => {
    const work = levelOf(draft("UMOWA O PRACĘ", "X sp. z o.o., KRS 0000123456, zwaną dalej „Pracodawcą”", "Jan Kowalski, zwanym dalej „Pracownikiem”", ["Pracownik będzie wykonywał pracę na stanowisku księgowego za wynagrodzeniem 6 000 zł miesięcznie.", "Pracownik zrzeka się wszelkich roszczeń o wynagrodzenie wobec Pracodawcy.", "Umowa wchodzi w życie z dniem podpisania."]));
    expect(work[0]).toMatchObject({ level: "MOZLIWA_NIEWAZNA", basis: expect.arrayContaining([expect.objectContaining({ act: "KP", article: "84" })]) });
    const consumer = levelOf(draft("UMOWA SPRZEDAŻY", "Gamma sp. z o.o., NIP 1234567890, zwaną dalej „Sprzedawcą”", "Jan Nowak, zwanym dalej „Kupującym”", ["Sprzedawca sprzedaje Kupującemu rower za cenę 2 000 zł.", "Kupujący zrzeka się wszelkich roszczeń wobec Sprzedawcy.", "Umowa wchodzi w życie z dniem podpisania."]));
    expect(consumer[0]).toMatchObject({ level: "MOZLIWA_NIEDOZWOLONA", basis: expect.arrayContaining([expect.objectContaining({ act: "KC", article: "385¹" })]) });
    const own = levelOf(contradicting);
    expect(own[0]).toMatchObject({ level: "RYZYKOWNA", basis: expect.arrayContaining([expect.objectContaining({ act: "KC", article: "353¹" })]) });
  });
  it("the wording of a point of an article, and the dependencies of each point", () => {
    const body = "§ 1. Postanowienia umowy zawieranej z konsumentem nie wiążą go.\n§ 2. Inne.";
    expect(articleUnit(body, "§ 1")).toContain("nie wiążą go");
    expect(articleUnit(body, "§ 1")).not.toContain("Inne");
    // The ELI copy writes "§ 2¹" as "§ 2 [1] ." (art. 25 KP, test 2026-12-20).
    const kp25 = "Art. 25. § 1. Umowę zawiera się na okres próbny. § 2. Umowę na okres próbny zawiera się na okres nieprzekraczający 3 miesięcy, z zastrzeżeniem § 2 [1] – 2 [3] , w celu sprawdzenia. § 2 [1] . Strony mogą uzgodnić przedłużenie. § 3. Inne.";
    expect(articleUnit(kp25, "§ 2")).toBe("§ 2. Umowę na okres próbny zawiera się na okres nieprzekraczający 3 miesięcy, z zastrzeżeniem § 2 [1] – 2 [3] , w celu sprawdzenia.");
    expect(articleUnit(kp25, "§ 2¹")).toBe("§ 2¹. Strony mogą uzgodnić przedłużenie.");
    const dependencies = contractDependencies(contractGraph(contradicting)!);
    expect(dependencies.get("pkt 2")?.affects.join(" ")).toContain("pkt 7");
    expect(dependencies.get("pkt 7")?.affects.join(" ")).toContain("pkt 2");
    expect(dependencies.get("pkt 6")?.dependsOn.join(" ")).toContain("pkt 8");
  });
});

describe("the common layouts of an agreement (test 2026-12-22)", () => {
  const works = (parties: string) =>
    [
      "UMOWA O ROBOTY BUDOWLANE", "zawarta 12 marca 2025 r. między:", parties, "",
      "§ 1", "Przedmiot", "1. Wykonawca zobowiązuje się wykonać halę.", "2. Zamawiający przekaże Wykonawcy projekt do 1 kwietnia 2025 r.", "",
      "§ 2", "Wynagrodzenie", "1. Zamawiający zapłaci Wykonawcy 400 000 zł.", "2. Faktura płatna w 14 dni.", "",
      "§ 3", "Kary umowne", "1. Wykonawca zapłaci Zamawiającemu karę umowną 0,5% wynagrodzenia za każdy dzień zwłoki w wykonaniu obowiązku z", "§ 1 ust. 1.",
      "2. Do kar stosuje się art. 484 § 2 k.c. oraz ust. 1.", "",
      "§ 4", "Zmiany wymagają formy pisemnej."
    ].join("\n");

  it.each([
    ["Alfa sp. z o.o. (dalej: „Zamawiający”)\na\nBeta S.A. (dalej: „Wykonawca”)"],
    ["Alfa sp. z o.o. (zwana dalej „Zamawiającym”)\na\nBeta S.A. (zwana dalej „Wykonawcą”)"],
    ["Alfa sp. z o.o., zwaną w dalszej części umowy „Zamawiającym”,\na\nBeta S.A., zwaną w dalszej części umowy „Wykonawcą”"],
    ["Alfa sp. z o.o., dalej jako Zamawiający,\na\nBeta S.A., dalej jako Wykonawca"],
    ["Alfa sp. z o.o., zwaną dalej ZAMAWIAJĄCYM,\na\nBeta S.A., zwaną dalej WYKONAWCĄ"],
    ["Alfa sp. z o.o. (Zamawiający)\na\nBeta S.A. (Wykonawca)"],
    ["Zamawiający: Alfa sp. z o.o.\nWykonawca: Beta S.A."]
  ])("§ on its own line with paragraphs, parties: %s", (parties) => {
    const graph = contractGraph(works(parties))!;
    expect(graph.parties).toEqual(["Zamawiający", "Wykonawca"]);
    expect(graph.kind).toMatchObject({ type: "B2B", companies: ["Zamawiający", "Wykonawca"] });
    expect(graph.nodes.map((item) => item.unit)).toEqual(["§ 1 ust. 1", "§ 1 ust. 2", "§ 2 ust. 1", "§ 2 ust. 2", "§ 3 ust. 1", "§ 3 ust. 2", "§ 4"]);
    expect(graph.nodes.map((item) => item.bound[0] ?? null).slice(0, 3)).toEqual(["Wykonawca", "Zamawiający", "Zamawiający"]);
    const edges = graph.edges.map((edge) => `${edge.from} ${edge.relation} ${edge.to}`);
    expect(edges).toEqual(expect.arrayContaining(["§ 3 ust. 1 SANKCJONUJE § 1 ust. 1", "§ 3 ust. 2 ODSYŁA § 3 ust. 1"]));
    // art. 484 § 2 k.c. is a provision, not § 2 of the agreement.
    expect(edges.some((edge) => edge.startsWith("§ 3 ust. 2 ODSYŁA § 2"))).toBe(false);
  });

  it("a gap in the numbering ends no section late; a percentage of the price is not what a penalty sanctions", () => {
    const graph = contractGraph("Alfa sp. z o.o. (Zamawiający) a Beta S.A. (Wykonawca).\n§ 1. Wykonawca wykona remont hali.\n§ 3. Wynagrodzenie ryczałtowe: 400 000 zł netto.\n§ 7. Za zwłokę Wykonawca zapłaci karę umowną 0,5% wynagrodzenia za każdy dzień.")!;
    expect(graph.nodes.map((item) => item.text)[1]).toBe("Wynagrodzenie ryczałtowe: 400 000 zł netto.");
    expect(graph.edges.filter((edge) => edge.relation === "SANKCJONUJE").map((edge) => edge.to)).toEqual(["§ 1"]);
  });
});
