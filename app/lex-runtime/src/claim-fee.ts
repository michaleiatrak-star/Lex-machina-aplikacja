import fs from "node:fs";
import path from "node:path";
import { activeCountry } from "./jurisdiction.js";

// The value in dispute and the court fee of a claim, checked without a model before its file is given
// (test report of 0.2.61: a claim for payment came out with neither). The rates are the corpus's
// (shared/tools/dane_kalkulatory.json, read from the act), never typed here. A notice, not a block:
// special provisions set other fees and exempt whole kinds of cases.

type Rates = { progi: Array<[number, number]>; stosunkowa_procent: number; maksimum: Array<{ kwota: number; od?: string }> };
export type FeeRates = Rates;

export function feeRates(corpusRoot: string): Rates | null {
  try {
    const rates = (JSON.parse(fs.readFileSync(path.join(corpusRoot, "shared", "tools", "dane_kalkulatory.json"), "utf8")) as { oplata_sadowa?: Rates }).oplata_sadowa;
    return rates && Array.isArray(rates.progi) && Array.isArray(rates.maksimum) && rates.stosunkowa_procent > 0 ? rates : null;
  } catch {
    return null;
  }
}

/** The general fee on a claim of this value (whole zlotys, both rounded up), as shared/tools/kalkulatory.py counts it. */
export function claimFee(value: number, rates: Rates, day: string): number {
  const whole = Math.ceil(value);
  const step = rates.progi.find(([limit]) => whole <= limit);
  if (step) return step[1];
  const cap = rates.maksimum.filter((item) => !item.od || item.od <= day).at(-1)!.kwota;
  return Math.min(Math.ceil((whole * rates.stosunkowa_procent) / 100), cap);
}

const AMOUNT = "(\\d{1,3}(?:[\\s.\\u00a0]\\d{3})+|\\d+)(?:,(\\d{2}))?\\s*(?:zł|PLN)";
const number = (match: RegExpMatchArray): number => Number(match[1]!.replace(/\D/gu, "")) + Number(match[2] ?? 0) / 100;
const zloty = (value: number): string => `${String(value).replace(/\B(?=(\d{3})+(?!\d))/gu, " ")} zł`;

export function claimFeeNotices(lines: readonly string[], rates: Rates | null, day: string): string[] {
  if (activeCountry() !== "PL") return [];
  const text = lines.join("\n");
  // A claim: its own title, not a letter that mentions one.
  if (!lines.slice(0, 60).some((line) => /^[\s#*]*POZEW(?![\p{L}])/u.test(line))) return [];
  const claimed = new RegExp(`(?:zasądzeni|zapłat)\\p{L}*[^\\n]{0,200}?${AMOUNT}`, "iu").test(text);
  if (!claimed) return [];
  const valued = new RegExp(`(?:warto[śs]\\p{L}*\\s+przedmiotu\\s+sporu|(?<![\\p{L}])w\\.?p\\.?s\\.?(?![\\p{L}]))[^\\d\\n]{0,80}\\n?[^\\d\\n]{0,20}${AMOUNT}`, "iu").exec(text);
  // "Wartość przedmiotu sporu: [Kwota do ustalenia] zł": the next amount of the letter (the fee) is no value in dispute.
  const valueLine = lines.find((line) => /warto[śs]\p{L}*\s+przedmiotu\s+sporu\s*:/iu.test(line));
  if (valueLine && /:[\s*]*\[/u.test(valueLine)) return ["Wartość przedmiotu sporu w pozwie jest pustym polem: wpisz ją i sprawdź opłatę sądową."];
  if (!valued) return ["Pozew o zapłatę nie podaje wartości przedmiotu sporu: uzupełnij ją przed złożeniem."];
  // Labour courts and exemptions have rules of their own: the general rate would mislead.
  if (!rates || /s[ąa]d\p{L}*\s+pracy|wydzia\p{L}*\s+pracy|zwoln\p{L}*\s+(?:od|z)\s+(?:\p{L}+\s+)?(?:koszt|opłat)|elektroniczn\p{L}*\s+postępowani/iu.test(text)) return [];
  const value = number(valued);
  const full = claimFee(value, rates, day);
  const quarter = Math.ceil(full / 4);
  const base = `od wartości przedmiotu sporu ${zloty(Math.ceil(value))} opłata według stawki ogólnej to ${zloty(full)}`;
  const fees = [...text.matchAll(new RegExp(`opłat\\p{L}*[^\\n]{0,120}?${AMOUNT}`, "giu"))].map(number);
  if (!fees.length) return [`Pozew nie podaje opłaty sądowej: ${base}. Sprawdź, czy przepis szczególny nie przewiduje innej.`];
  return fees.some((fee) => fee === full || fee === quarter)
    ? []
    : [`Opłata sądowa w pozwie do sprawdzenia: ${base}, a w piśmie jest ${zloty(fees[0]!)}. Inna kwota może wynikać z przepisu szczególnego.`];
}
