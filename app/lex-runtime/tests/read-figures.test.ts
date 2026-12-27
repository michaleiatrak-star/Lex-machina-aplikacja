import { describe, expect, it } from "vitest";
import { figuresIn, keepReadFigures, readFiguresText } from "../src/read-figures.js";
import { unsourcedFigures, type FigureSources } from "../src/unsourced-figures.js";

const invoice = "Umowa: 142 000,00 zł netto. Faktura: 148 000,00 zł netto, VAT 23%, 182 040,00 zł brutto. Wpłata 60 000,00 zł. Nota: 41 440,00 zł, 2% dziennie.";
const sources = (read = "", facts = invoice): FigureSources => ({ factKeys: [], factTexts: [facts], readTexts: [read], provisionsRead: () => true });

describe("figures read in the case stay sourced in its later steps", () => {
  it("reads a court's and a bank's way of writing figures", () => {
    expect(figuresIn('kara 0,15% dziennie, wynagrodzenie 601.851,85 zł, "mid":4.2419, 50.000 zł')).toEqual(["0,15%", "601 851,85 zł", "4.2419", "50 000 zł"]);
  });

  it("keeps them by case and from official sources only", () => {
    keepReadFigures("case_a", "get_federated_legal_document", '{"tresc":"kara umowna 0,15% dziennie"}');
    keepReadFigures("case_a", "call_federated_legal_source", '{"mid":4.2419}');
    keepReadFigures("case_a", "web_search", "stawka 0,77%");
    keepReadFigures(undefined, "get_federated_legal_document", "0,99%");
    expect(readFiguresText("case_a")).toBe("0,15%\n4.2419");
    expect(readFiguresText("case_b")).toBe("");
    const letter = "Stawka w powołanej sprawie wynosiła 0,15% dziennie.";
    expect(unsourcedFigures(letter, sources(readFiguresText("case_b")))).toEqual(["0,15%"]);
    expect(unsourcedFigures(letter, sources(readFiguresText("case_a")))).toEqual([]);
  });
});

describe("sums the application blanked in a correct statement of claim (2026-12-27)", () => {
  it("counts VAT on a net sum of the case, and what is left of the gross sum", () => {
    const letter = [
      "co do 73 220,00 zł z takimi samymi odsetkami;",
      "Nawet gdyby przyjąć wynagrodzenie z § 8 umowy (142 000,00 zł netto, czyli 174 660,00 zł brutto), pozostaje 174 660,00 zł − 60 000,00 zł − 41 440,00 zł = 73 220,00 zł."
    ].join("\n");
    expect(unsourcedFigures(letter, sources())).toEqual([]);
    expect(unsourcedFigures(letter.replaceAll("174 660,00", "174 760,00"), sources())).toContain("174 760,00");
    expect(unsourcedFigures("Kwota 142 000,00 zł netto, czyli 153 360,00 zł brutto.", sources())).toEqual(["153 360,00"]);
  });

  it("leaves the reduced penalty the party asks for, and still fields a penalty from memory", () => {
    expect(unsourcedFigures("Powódka wnosi o jej zmniejszenie do kwoty nie wyższej niż 12 295,00 zł, czyli do ok. 8,3% wynagrodzenia netto.", sources())).toEqual([]);
    expect(unsourcedFigures("W podobnej sprawie sąd zasądził karę 12 295,00 zł.", sources())).toEqual(["12 295,00"]);
  });

  it("accepts a share rounded to the place it is written to only when it says so", () => {
    expect(unsourcedFigures("Kara stanowi ok. 22,8% wynagrodzenia brutto: 41 440,00 zł.", sources())).toEqual([]);
    expect(unsourcedFigures("Kara stanowi ok. 24,1% wynagrodzenia brutto: 41 440,00 zł.", sources())).toEqual(["24,1%"]);
  });

  it("reads a calculation written after its result, and only a correct one", () => {
    expect(unsourcedFigures("Przy 13 dniach kara wyniosłaby najwyżej 38 480,00 zł (13 × 2% × 148 000,00 zł).", sources())).toEqual([]);
    expect(unsourcedFigures("Przy 13 dniach kara wyniosłaby najwyżej 39 480,00 zł (13 × 2% × 148 000,00 zł).", sources())).toEqual(["39 480,00"]);
  });

  it("checks a rate that a comma or a full stop follows", () => {
    const line = "Rekompensatę policzono po kursie 4,2791, tabela nr 124/A/NBP/2025.";
    expect(unsourcedFigures(line, sources())).toEqual(["4,2791"]);
    expect(unsourcedFigures(line, sources("4.2791"))).toEqual([]);
  });
});
