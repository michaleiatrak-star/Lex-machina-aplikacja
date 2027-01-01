import { describe, expect, it } from "vitest";
import { argumentSchemaGaps, evidenceMotionGaps } from "../src/pleading-standard.js";

const head = "Sąd Okręgowy w Katowicach\nSygn. akt XI P 27/26\n";
const body = [
  "\nUZASADNIENIE\n",
  "17 marca 2026 r. w protokole rozprawy w sprawie VII P 94/25 świadek zeznał: „Było zarządzenie wewnętrzne u pozwanej, żeby pracownicy nie kontaktowali się z powodem”.",
  "Pracownikom wysłano wiadomości do grup pracowniczych 29 września 2024 r."
].join("\n");

describe("evidence motions of a pleading (XI P 27/26, 2026-11-20)", () => {
  it("the opponent's documents and another case's record without their motions", () => {
    const gaps = evidenceMotionGaps(`${head}Wnoszę o:\n1. uwzględnienie stanowiska przy ocenie zeznań.${body}`).map((gap) => gap.element);
    expect(gaps).toEqual(expect.arrayContaining(["DOKUMENT U PRZECIWNIKA", "DOWÓD Z INNEJ SPRAWY"]));
  });

  it("with the motions (art. 248 for each document, the record of VII P 94/25): no gap", () => {
    const petitum = "Wnoszę o:\n1. dopuszczenie dowodu z protokołu rozprawy z 17 marca 2026 r., sygn. akt VII P 94/25;\n2. zobowiązanie pozwanej (art. 248 § 1 k.p.c.) do przedstawienia zarządzenia wewnętrznego oraz wiadomości wysłanych do grup pracowniczych.";
    expect(evidenceMotionGaps(`${head}${petitum}${body}`)).toEqual([]);
  });

  it("a variant on the party's own act and an unchecked form: ask, check", () => {
    const text = `${head}Wnoszę o: 1. ocenę zeznań.\nUZASADNIENIE\nJeśli wysłał ją Pan po tej rozprawie, sprzeczność znika. ⚠️ Nie sprawdziłem, czy pismo zawierające wyłącznie wnioski dowodowe podlega tym samym ograniczeniom.`;
    expect(evidenceMotionGaps(text).map((gap) => gap.element)).toEqual(expect.arrayContaining(["PYTANIE DO STRONY", "FORMA PISMA"]));
  });
});

describe("evidence named once at the fact", () => {
  const letter = (body: string) => `POZEW\n\nWnoszę o zapłatę 10 000 zł.\n\nUZASADNIENIE\n\n${body}\n\nNawet gdyby Sąd uznał inaczej, pozwana może twierdzić, że cena była niższa.`;
  const facts = "**1. Wydanie towaru.** Powódka wydała pozwanej wszystkie zamówione krzesła w dniu 4 kwietnia 2025 r. i tego samego dnia doręczyła fakturę na całą umówioną cenę, a pozwana odebrała towar bez zastrzeżeń i nie zgłosiła wówczas żadnych uwag co do liczby ani stanu krzeseł, po czym przez kolejny miesiąc nie zapłaciła nawet części należności.";
  const law = "**2. Odsetki.** Wierzycielowi, który spełnił swoje świadczenie, należą się odsetki za opóźnienie bez wezwania (art. 7 ust. 1 ustawy z dnia 8 marca 2013 r.). Pozwana odebrała towar w dniu 4 kwietnia 2025 r., termin zapłaty upłynął więc po czternastu dniach, a odsetki biegną od dnia następnego aż do dnia zapłaty całej należności głównej.";
  const evidence = (text: string) => argumentSchemaGaps(letter(text)).filter((gap) => gap.element === "DOWÓD");

  it("accepts the short form of an attachment and a block of law resting on a proven fact", () => {
    expect(evidence(`${facts} (zał. nr 2, protokół wydania)\n\n${law}`)).toEqual([]);
    expect(evidence(`${facts} (zał. nr 2)\n\n${law}`)).toEqual([]);
  });

  it("still reports a fact without evidence, also inside a block of law", () => {
    expect(evidence(`${facts}\n\n${law}`)).toHaveLength(1);
    expect(evidence(`${facts} (zał. nr 2)\n\n${law} Pozwana potwierdziła dług w dniu 9 maja 2025 r.`)).toHaveLength(1);
  });

  it("takes an objection named and refuted for an anticipated one", () => {
    const gaps = argumentSchemaGaps("POZEW\n\nWnoszę o zapłatę.\n\nUZASADNIENIE\n\nZarzut wad towaru jest spóźniony.");
    expect(gaps.map((gap) => gap.element)).not.toContain("ANTYCYPACJA");
  });
});
