import { describe, expect, it } from "vitest";
import { credibilityGoals, statementPairs, witnessStatements } from "../src/witness-statements.js";
import { samePersonGroups } from "../src/privacy/identity-legend.js";

const MARCH = `Sygn. akt IV P 12/25
Dnia,17 marca 2026 r.
00:16:23
W tym miejscu stawił się świadek Yurii Lenk.
Staje świadek – Yurii Lenk
lat – 40, pouczony, zeznaje:
Powód był zatrudniony na początku jako informatyk, a później został rekruterem.
- Po rozwiązaniu umowy powód wysyłał mi wiadomości smsowo. Trwało to może 3 miesiące. Ostatnią wiadomość otrzymałem w zeszłym roku.
00:36:23
Świadka zwolniono o godz. 9:39.`;
const NOVEMBER = `Sygn. akt: V P 3/26
Dnia 13 listopada 2026 r.
00:06:39      Świadek Jurij Lenk - lat 41, pouczony, po odebraniu przyrzeczenia zeznaje:
           - Ja współpracowałem z powodem wówczas kiedy zajmował się rekrutacją pracowników, a później jako programista już nie.
           - Dostawałem wiadomości raz na miesiąc.
           - Ostatnią wiadomość od powoda dostałem na Whatsapp w marcu 2026r.
00:31:46   Sąd postanowił rozprawę odroczyć`;

describe("the same witness in two hearings (universal: no topics or words per case)", () => {
  it("one person across transliterations; a different given name stays another person", () => {
    const names: Record<string, string> = { A: "Yurii Lenk", B: "Jurij Lenk", C: "Anna Lenk" };
    expect(samePersonGroups(["A", "B", "C"], (token) => names[token] ?? null)).toEqual([["A", "B"]]);
  });

  it("statements are taken from each record and paired by topic, the differences marked", () => {
    const march = witnessStatements("doc_march", 0, MARCH);
    const november = witnessStatements("doc_november", 0, NOVEMBER);
    expect([...march.keys()]).toEqual(["Yurii Lenk"]);
    expect(march.get("Yurii Lenk")!.every((item) => item.heading === "IV P 12/25, 17 marca 2026")).toBe(true);
    const pairs = statementPairs(new Map([["Lenk", [...march.get("Yurii Lenk")!, ...november.get("Jurij Lenk")!]]]));
    const last = pairs.find((pair) => /Ostatnią wiadomość/u.test(pair.first.text) && /Ostatnią wiadomość/u.test(pair.second.text));
    expect(last?.differences.join(" ")).toContain("zeszlym roku");
    expect(last?.first.documentId).not.toBe(last?.second.documentId);
    const roles = pairs.find((pair) => /informatyk/u.test(pair.first.text) && /programista/u.test(pair.second.text));
    expect(roles).toBeTruthy();
    expect(credibilityGoals(pairs)[0]).toMatch(/^Wykazać sprzeczność lub niespójność zeznań świadka Lenk w temacie: /u);
  });
});

describe("F-240: a disclaimer of memory against knowledge shown in another record (SW-A9)", () => {
  it("pairs „współpraca układała się dobrze” with „nie pamiętam … programista” across records", () => {
    const s = (documentId: string, heading: string, text: string) => ({ documentId, chunkIndex: 0, heading, text });
    const M = "IV P 12/25, 17 marca 2026";
    const N = "V P 3/26, 13 listopada 2026";
    const pairs = statementPairs(new Map([["Lenk", [
      s("m", M, "Jak powód był informatykiem to współpraca układała się dobrze. Później jak powód został rekruterem to nasza współpraca nie układała się dobrze."),
      s("m", M, "Było zarządzenie wewnętrzne u pozwanej, żeby pracownicy nie kontaktowali się z powodem."),
      s("n", N, "Nie pamiętam dokładnie od jakiego okresu czasu powód był zatrudniony jako programista."),
      s("n", N, "Nie słyszałem aby ograniczono nam możliwości kontaktu z powodem.")
    ]]]));
    const sw = pairs.filter((pair) => pair.differences.some((item) => item.includes("SW-A9")));
    expect(sw.some((pair) => /informatykiem/u.test(pair.first.text) && /programista/u.test(pair.second.text))).toBe(true);
    expect(sw.some((pair) => /zarządzenie/u.test(pair.first.text) && /ograniczono/u.test(pair.second.text))).toBe(true);
  });
});

describe("the testimony matrix: topics × records, facts taken from it", async () => {
  const { testimonyMatrix, matrixGoals } = await import("../src/witness-statements.js");
  const s = (documentId: string, heading: string, text: string) => ({ documentId, chunkIndex: 0, heading, text });
  const M = "IV P 12/25, 17 marca 2026";
  const N = "V P 3/26, 13 listopada 2026";
  const statements = [
    s("m", M, "Po rozwiązaniu umowy powód wysyłał mi wiadomości smsowo, w których straszył mnie przepisami karnymi."),
    s("m", M, "Trwało to może 3 miesiące."),
    s("m", M, "Wynagrodzenie płatne jest 10-go każdego miesiąca na konto bankowe."),
    s("m", M, "Opłaty za zezwolenia ponosił wyłącznie prezes."),
    s("n", N, "Wysyłał na Whatsapp wiadomości że mamy jako świadkowie mówić prawdę."),
    s("n", N, "Dostawałem je raz na miesiąc."),
    s("n", N, "Na spotkaniu pracowników poinformowano o zakazie kontaktu."),
    s("n", N, "Po zwolnieniu zmieniono hasła dostępu.")
  ];
  const rows = testimonyMatrix(statements);

  it("a statement that continues the previous one stays in its topic; the topic heard in both records comes first", () => {
    const first = rows[0]!;
    expect(first.byRecord.map((column) => column.documentId).sort()).toEqual(["m", "n"]);
    const texts = first.byRecord.flatMap((column) => column.statements.map((item) => item.text));
    expect(texts).toContain("Trwało to może 3 miesiące.");
    expect(texts).toContain("Dostawałem je raz na miesiąc.");
    expect(first.differences.join(" ")).toContain("raz na miesiac");
  });

  it("one goal per topic heard in both records", () => {
    expect(matrixGoals("Lenk", rows)).toHaveLength(rows.filter((row) => row.byRecord.length >= 2).length);
  });
});

describe("the ways clerks write a testimony (test 2026-12-22)", () => {
  const texts = (record: string, witness = "Jan Testowy") => (witnessStatements("d", 0, record).get(witness) ?? []).map((item) => item.text);

  it("a transcript: each turn of the witness, not the questions of others", () => {
    expect(
      texts("PROTOKÓŁ\nŚwiadek Jan Testowy: Pracowałem na budowie od marca 2025 r. Roboty zakończono 14 lipca.\nPełnomocnik powoda: Czy widział pan protokół?\nŚwiadek Jan Testowy: Tak, podpisał go kierownik budowy.")
    ).toEqual(["Pracowałem na budowie od marca 2025 r.", "Roboty zakończono 14 lipca.", "Tak, podpisał go kierownik budowy."]);
  });

  it("„podaje:”, an answer „Na pytanie …:”, an abbreviation", () => {
    expect(
      texts("Staje świadek Jan Testowy, lat 45, pouczony, podaje:\nRoboty zakończono przy ul. Długiej 5 w lipcu. Na pytanie pełnomocnika pozwanego: Kierownik nie zgłaszał uwag do projektu. Na pytanie Sądu powód wyjaśnia: Faktura była zapłacona w całości.")
    ).toEqual(["Roboty zakończono przy ul. Długiej 5 w lipcu.", "Kierownik nie zgłaszał uwag do projektu."]);
  });

  it("a double surname whole, capitals as the same person, another witness only named ends nothing", () => {
    expect(texts("Świadek Anna Nowak-Testowa zeznaje: Widziałam dokument w marcu 2025 r.", "Anna Nowak-Testowa")).toHaveLength(1);
    expect(texts("ŚWIADEK JAN TESTOWY zeznaje: Widziałem dokument w marcu 2025 r.")).toHaveLength(1);
    expect(
      texts("Nie stawił się świadek Adam Fikcyjny. Staje świadek Jan Testowy i zeznaje: Widziałem dokument w marcu 2025 r. Świadek Adam Fikcyjny kierował budową do lipca. Byłem tam codziennie do końca.")
    ).toEqual(["Widziałem dokument w marcu 2025 r.", "Świadek Adam Fikcyjny kierował budową do lipca.", "Byłem tam codziennie do końca."]);
  });
});
