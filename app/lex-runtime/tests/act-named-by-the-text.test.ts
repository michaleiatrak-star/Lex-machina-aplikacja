import { expect, it } from "vitest";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { daysBetweenDates } from "../src/amount-references.js";
import { euAct, euActCited } from "../src/eu-law-verifier.js";
import { definedTreatyAbbreviations, treatyByName } from "../src/treaty-names.js";
import { unArticles } from "../src/un-text-verifier.js";

const claims = (text: string) => detectLegalReferences(text).filter((item) => item.kind === "statute").map((item) => item.claim);

it("gives every number of a list the code that closes it", () => {
  expect(claims("Do trzech wynagrodzeń (art. 114, 119 i 122 KP), por. art. 16 ustawy o ochronie sygnalistów.")[0]).toBe("art. 114 KP");
});

it("reads no 'ust.' as a unit of a code divided into paragraphs", () => {
  expect(claims("Zob. art. 18 ust. 1 i art. 415 KC.")).toEqual(["art. 18 ust. 1", "art. 415 KC"]);
});

it("resolves 'ustawy powołanej na wstępie' to the act the letter names first", () => {
  const text = "Na podstawie art. 11 ust. 2 pkt 2 ustawy z dnia 21 czerwca 2001 r. o ochronie praw lokatorów (Dz. U. z 2023 r. poz. 725) wypowiadam umowę.\nStosuje się też Kodeks cywilny.\nOdszkodowanie (art. 18 ust. 1 i 2 ustawy powołanej na wstępie).";
  expect(claims(text)).toEqual(expect.arrayContaining(["art. 18 ust. 1 ustawy o ochronie praw lokatorów", "art. 18 ust. 2 ustawy o ochronie praw lokatorów"]));
});

it("carries the act to the same unit cited alone, but not when two acts have it", () => {
  const alone = "Ciężar dowodu: art. 12 ust. 3 ustawy o ochronie sygnalistów.\nPracodawca musi to udowodnić (art. 12 ust. 3).";
  expect(claims(alone)[1]).toBe("art. 12 ust. 3 ustawy o ochronie sygnalistów");
  expect(claims(`${alone}\nInaczej art. 12 ust. 3 RODO.`)[1]).toBe("art. 12 ust. 3");
});

it("reads 'Karty' as the Charter of Fundamental Rights only where the text speaks of it", () => {
  expect(claims("Karta Praw Podstawowych obowiązuje.\nArt. 47 Karty wymaga kontroli, art. 30 Karty Nauczyciela to co innego.")[0]).toBe("Art. 47 KPP");
  expect(claims("Art. 47 Karty wymaga kontroli.")[0]).toBe("Art. 47");
});

it("reads the order of the number and the year of an EU act by the day it changed", () => {
  expect(euAct("dyrektywy 2024/2853")?.celex).toBe("32024L2853");
  expect(euAct("dyrektywy 2018/2001")?.celex).toBe("32018L2001");
  expect(euAct("rozporządzenia (UE) nr 1215/2012")?.celex).toBe("32012R1215");
  expect(euAct("MDR")?.celex).toBe("32017R0745");
  expect(euActCited(euAct("TFUE")!)).toBe("TFUE");
});

it("reads an abbreviation set before its agreement", () => {
  expect(definedTreatyAbbreviations("Skróty: SR – Statut Rzymski; KPP – Karta.").get("SR")?.eli).toBe("DU/2003/708");
});

it("names the texts of the UN that no journal promulgates, the ILC's among them", () => {
  expect(treatyByName("ARSIWA")?.eli).toBe("UN/ARSIWA");
  expect(treatyByName("Statutu MTS")?.eli).toBe("UN/ICJ-STATUTE");
  expect(treatyByName("Statutu spółki")).toBeNull();
  expect(claims("Przypisanie: art. 8 ARSIWA.")).toEqual(["art. 8 ARSIWA"]);
});

it("splits such a text at headings that follow in order, not at its references", () => {
  const read = unArticles("Contents\nArticle l\nFirst\nsee\nArticle 7\nof another act\nArticle 2\nTitle\n1. Text.");
  expect(Object.keys(read)).toEqual(["1", "2"]);
  expect(read["1"]).toContain("Article 7");
  expect(read["2"]).toBe("Title\n1. Text.");
});

it("counts the days between the case's dates", () => {
  expect(daysBetweenDates("Termin 14.12.2026, pismo z 21 grudnia 2026 r.").has("7D")).toBe(true);
});

it("reads an abbreviation that stands for a law named without the word 'ustawa'", () => {
  const read = claims("Skróty: PB – Prawo budowlane; PW – Prawo wodne.\nPozwolenie: art. 28 ust. 1 PB, zgoda wodnoprawna: art. 389 PW.");
  expect(read).toEqual(["art. 28 ust. 1 Prawo budowlane", "art. 389 Prawo wodne"]);
});
