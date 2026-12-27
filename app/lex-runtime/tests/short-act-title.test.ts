import { describe, expect, it } from "vitest";
import { detectLegalReferences } from "../src/finalization-gate.js";

const claims = (text: string) => detectLegalReferences(text).filter((item) => item.kind === "statute").map((item) => item.claim);
const DEFINED = "Stosuje się ustawa z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych (Dz. U. z 2023 r. poz. 1790; dalej: ustawa o opóźnieniach).";
const ACT = "ustawy o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych";

describe("a statute's short title defined in the letter", () => {
  it("names the act of the article it follows", () => {
    expect(claims(`${DEFINED}\nOdsetki należą się wcześniej (art. 5 ustawy o opóźnieniach).\nZarzut z art. 5 KC jest chybiony.`)).toEqual([`art. 5 ${ACT}`, "art. 5 KC"]);
  });
  it("with units and an article that is in no code", () => {
    expect(claims(`${DEFINED}\nTermin wynosi 60 dni (art. 13 ust. 2 pkt 1 ustawy o opóźnieniach).`)).toEqual([`art. 13 ust. 2 pkt 1 ${ACT}`]);
  });
  it("does not read another act with a similar title as this one", () => {
    expect(claims(`${DEFINED}\nZob. art. 5 ustawy o ochronie konkurencji.`)[0]).not.toContain("opóźnieniom");
  });
  it("given to two acts names neither", () => {
    const second = "ustawa z dnia 1 marca 2020 r. o opłatach za spóźnione przewozy (dalej: ustawa o opóźnieniach)";
    expect(claims(`${DEFINED}\n${second}\nart. 5 ustawy o opóźnieniach`).join()).not.toMatch(/przeciwdziałaniu|przewozy/u);
  });
  it("without a definition stays as written", () => {
    expect(claims("Zob. art. 5 ustawy o opóźnieniach.")).toEqual(["art. 5"]);
  });

  it("names the act written in full with its date and journal address right after the article", () => {
    expect(claims("Odsetki należą się na podstawie art. 7 ust. 1 ustawy z dnia 8 marca 2013 r. o przeciwdziałaniu nadmiernym opóźnieniom w transakcjach handlowych (Dz. U. z 2023 r. poz. 1790). Zob. też art. 481 KC.")).toEqual([`art. 7 ust. 1 ${ACT}`, "art. 481 KC"]);
  });
});
