import { describe, expect, it } from "vitest";
import { amountKeysIn, daysBetweenOnLine, evidenceHasAmount, factSumKeys, ratioKeysOnLine } from "../src/amount-references.js";

// live C09-062: the client report on an invoice list and a demand for payment.
const invoices = [
  "Nr faktury | Kontrahent | Termin płatności | Kwota brutto",
  "FV/2026/07/12 | Techbud | 2026-08-14 | 48600,00",
  "FV/2026/06/30 | Techbud | 2026-06-18 | 23 210,00",
  "FV/2026/05/02 | Inny | 14.10.2026 | 14600"
].join("\n");

describe("the case's own figures", () => {
  const keys = amountKeysIn(invoices, new Date("2026-11-06T10:00:00Z"));
  it("table figures without a currency, with decimals as in the answer", () => {
    expect(keys).toEqual(expect.arrayContaining(["48600Z", "23210Z", "14600Z"]));
  });
  it("days between the case's dates and today (overdue)", () => {
    expect(keys).toContain("84D"); // 2026-08-14 -> 2026-11-06
    expect(keys).toContain("141D"); // 2026-06-18 -> 2026-11-06
  });
  it("a statutory period between two dates is not taken as a fact", () => {
    expect(amountKeysIn("doręczono 01.03.2026, pismo z 15.03.2026", new Date("2027-01-01T00:00:00Z"))).not.toContain("14D");
  });
  it("sums of two or three amounts", () => {
    expect(factSumKeys(keys)).toEqual(expect.arrayContaining(["71810Z", "86410Z"]));
  });
  it("years and identifiers are no amounts", () => {
    const other = amountKeysIn("W roku 2026 NIP 1234567890 sprawa", new Date("2026-11-06T00:00:00Z"));
    expect(other).not.toContain("2026Z");
    expect(other).not.toContain("1234567890Z");
  });
});

// Live test 2026-11-27 (lease analysis): a period written as an adjective and arithmetic on the
// contract's own figures are facts of the case, not statutory values to verify.
describe("contract figures", () => {
  it("reads \"7-dniowego terminu\" as 7 days and multiples of the contract's amounts as facts", async () => {
    const { amountKeysIn, factProductKeys } = await import("../src/amount-references.js");
    const keys = amountKeysIn("Czynsz wynosi 3 200 zł miesięcznie. Podwyżka z zachowaniem 7-dniowego terminu. Kara 50% czynszu za każdy dzień. Kaucja do dwunastokrotności czynszu.");
    expect(keys).toEqual(expect.arrayContaining(["3200Z", "7D", "50P", "12X"]));
    const products = factProductKeys(keys);
    expect(products).toEqual(expect.arrayContaining(["1600Z", "38400Z"]));
    expect(products).not.toContain("48000Z");
  });
});

// Live contract 2026-12-25: correct values next to a verified provision were marked as unverified.
describe("values written another way", () => {
  it("reads the number after its unit, as the codes write it", () => {
    const text = "Roszczenia wynikające z umowy o dzieło przedawniają się z upływem lat dwóch od dnia oddania dzieła.";
    expect(evidenceHasAmount(text, "2Y")).toBe(true);
    expect(evidenceHasAmount(text, "3Y")).toBe(false);
    expect(evidenceHasAmount("wynosi sześć lat, a dla roszczeń o świadczenia okresowe trzy lata", "3Y")).toBe(true);
    expect(evidenceHasAmount("podlega karze do lat trzech", "3Y")).toBe(true);
  });
  it("counts a daily rate over a year and the days of a range on the same line", () => {
    expect(ratioKeysOnLine("Stawka 0,5% dziennie (182,5% rocznie) zostałaby obniżona")).toContain("182,5P");
    expect(ratioKeysOnLine("Zamiast kary 0,5% dziennie; stawka odpowiadała około 182% rocznie")).toEqual(expect.arrayContaining(["182P", "183P"]));
    expect(ratioKeysOnLine("Stawka 0,5% dziennie")).not.toContain("182,5P");
    expect(daysBetweenOnLine("Umowa dawała na montaż 21 dni (10–31 marca).")).toContain("21D");
  });
});
