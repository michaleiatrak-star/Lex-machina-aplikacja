import path from "node:path";
import { describe, expect, it } from "vitest";
import { claimFee, claimFeeNotices, feeRates } from "../src/claim-fee.js";

const rates = feeRates(path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana"))!;
const day = "2026-12-24";
const claim = (...lines: string[]) => claimFeeNotices(["Sąd Rejonowy w Krakowie", ...lines], rates, day);
const DEMAND = "Wnoszę o zasądzenie od pozwanego na rzecz powoda kwoty 34 512,30 zł z odsetkami.";

describe("value in dispute and court fee of a claim", () => {
  it("the fee is counted from the corpus's rates", () => {
    expect([500, 500.01, 20000, 20000.01, 34512.3, 5_000_000].map((value) => claimFee(value, rates, day))).toEqual([30, 100, 1000, 1001, 1726, 100000]);
  });

  it("a claim without them is said so, with the amount", () => {
    expect(claim("POZEW O ZAPŁATĘ", DEMAND)[0]).toContain("nie podaje wartości przedmiotu sporu");
    expect(claim("Wartość przedmiotu sporu: 34 513 zł", "POZEW O ZAPŁATĘ", DEMAND)[0]).toContain("1 726 zł");
    expect(claim("Wartość przedmiotu sporu: 34 513 zł", "Opłata sądowa: 1 000 zł", "POZEW O ZAPŁATĘ", DEMAND)[0]).toContain("do sprawdzenia");
  });

  it("an empty field of the value in dispute is named, the fee below it is not taken for the value", () => {
    const notices = claim("Wartość przedmiotu sporu: [Kwota do ustalenia] zł", "Opłata sądowa: 1 558 zł (czwarta część)", "POZEW O ZAPŁATĘ", DEMAND);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("jest pustym polem");
  });

  it("nothing for a right fee, a quarter of it, an exemption, a labour court or another letter", () => {
    const value = "Wartość przedmiotu sporu: 34.513,00 zł";
    for (const lines of [
      [value, "Opłata od pozwu w kwocie 1726 zł", "POZEW O ZAPŁATĘ", DEMAND],
      [value, "Opłata: 432 zł", "POZEW O ZAPŁATĘ w postępowaniu nakazowym", DEMAND],
      [value, "POZEW O ZAPŁATĘ", DEMAND, "Wnoszę o zwolnienie od kosztów sądowych."],
      [value, "Wydział Pracy", "POZEW O ZAPŁATĘ", DEMAND],
      ["ODPOWIEDŹ NA POZEW", DEMAND],
      ["POZEW O ROZWÓD", "Wnoszę o rozwiązanie małżeństwa."]
    ]) expect(claim(...lines), lines.join(" | ")).toEqual([]);
  });
});
