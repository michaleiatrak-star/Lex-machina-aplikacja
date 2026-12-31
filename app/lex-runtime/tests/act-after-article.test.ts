import { describe, expect, it } from "vitest";
import { planAutomaticLegalVerification } from "../src/gate-i-auto-verification.js";
import { VerificationLedger } from "../src/verification-ledger.js";

const acts = (text: string) =>
  planAutomaticLegalVerification(text, new VerificationLedger()).calls.map((call) => `${String((call.input as { claim: string }).claim)} → ${String((call.input as { act?: string }).act)}`);

describe("akt nazwany po przepisie", () => {
  it("akt UE z oznaczeniem w nawiasie nie kończy się na tym nawiasie", () => {
    expect(acts("Treść oznacza się: art. 50 ust. 4 rozporządzenia (UE) 2024/1689, stosowany od 2.08.2026.")).toEqual(["art. 50 ust. 4 → 32024R1689"]);
    expect(acts("Jurysdykcja: art. 7 pkt 2 rozporządzenia (UE) nr 1215/2012 i art. 1 ust. 2 lit. g rozporządzenia (WE) nr 864/2007.")).toEqual(["art. 7 pkt 2 → 32012R1215", "art. 1 ust. 2 → 32007R0864"]);
    expect(acts("Wynika to z reguły (art. 15 ust. 7 rozporządzenia (UE) 2024/900). Stosuje się RODO.")).toContain("art. 15 ust. 7 → 32024R0900");
  });
  it("nawias zdania nadal kończy powołanie", () => {
    expect(acts("Sporny przepis (art. 8 ust. 1). Dane chroni rozporządzenie (UE) 2016/679.")).toEqual([]);
  });
  it("„tej samej ustawy o …” i skrót zdefiniowany jako „ustawa AML”", () => {
    expect(acts("Odszkodowanie: art. 79 ust. 1 tej samej ustawy o prawie autorskim i prawach pokrewnych.")).toEqual(["art. 79 ust. 1 ustawy o prawie autorskim → ustawy o prawie autorskim"]);
    const text = "Ustawa z dnia 1 marca 2018 r. o przeciwdziałaniu praniu pieniędzy oraz finansowaniu terroryzmu (dalej: ustawa AML).\nTajemnica: art. 54 ustawy AML.";
    expect(acts(text)).toHaveLength(1);
    expect(acts(text)[0]).toMatch(/^art\. 54 .*→ ustawy o przeciwdziałaniu praniu pieniędzy/u);
  });
  it("nazwa ustawy przeniesiona do następnego wiersza", () => {
    expect(acts("w rozumieniu art. 4 ust. 1 ustawy z dnia 26 maja 1982 r.\n– Prawo o adwokaturze ani art. 6 ust. 1 ustawy z dnia 6 lipca 1982 r. o radcach prawnych.")).toEqual([
      "art. 4 ust. 1 Prawo o adwokaturze → Prawo o adwokaturze",
      "art. 6 ust. 1 ustawy o radcach prawnych → ustawy o radcach prawnych"
    ]);
    expect(acts("Zob. art. 4 ust. 1 ustawy z dnia 26 maja 1982 r.\nPrzepis dotyczy Prawa budowlanego.")).toEqual([]);
  });
});
