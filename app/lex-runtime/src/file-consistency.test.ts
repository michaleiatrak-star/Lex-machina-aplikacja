import { describe, expect, it } from "vitest";
import { astLines, compareFileWithDraft, draftLines, fileCheckReason, sumNotices, wrongSums } from "./file-consistency.js";

const DRAFT = [
  "Wnoszę o zasądzenie 12 000,00 zł ✅ [VER: isap.sejm.gov.pl, 2026-05-25].",
  "Należność 10 000 zł + odsetki 2 000 zł; 10 000 + 2 000 = 12 000.",
  "Umowa z 12 marca 2026 r. (zał. nr 1), wezwanie z 01.04.2026 (zał. nr 2).",
  "",
  "**Załączniki:**",
  "1. umowa z 12.03.2026",
  "2. wezwanie do zapłaty",
  "",
  "CZĘŚĆ ROBOCZA",
  "metryka: 999 zł, 2020-01-01"
].join("\n");

const text = (value: string) => [{ type: "text", text: value }];
function ast(overrides: { amount?: string; sum?: string; items?: string[]; start?: number } = {}) {
  return {
    schemaVersion: "1",
    blocks: [
      { type: "paragraph", content: [...text("Powód wnosi o zasądzenie "), { type: "text", text: "12 000 zł" }, ...text(".")] },
      { type: "paragraph", content: text(`Należność 10 000 zł + odsetki ${overrides.amount ?? "2 000"} zł; ${overrides.sum ?? "10 000 + 2 000 = 12 000"}.`) },
      { type: "paragraph", content: text("Umowa z 12 marca 2026 r. (zał. nr 1), wezwanie z 01.04.2026 (zał. nr 2).") },
      { type: "heading", level: 2, content: text("Załączniki") },
      {
        type: "list",
        ordered: true,
        ...(overrides.start ? { start: overrides.start } : {}),
        items: (overrides.items ?? ["umowa z 12.03.2026", "wezwanie do zapłaty"]).map(text)
      },
      { type: "table", rows: [[{ blocks: [{ type: "signature", content: text("radca prawny") }] }]] }
    ]
  };
}

const check = (file: unknown) => compareFileWithDraft(draftLines(DRAFT), astLines(file));
const codes = (file: unknown) => check(file).map((finding) => finding.code).sort();

describe("FILE CHECK: file built from the stored draft (G99, T33)", () => {
  it("reads the list of attachments under a markdown heading (live pleading 2026-12-25)", () => {
    for (const heading of ["## ZAŁĄCZNIKI", "### **Załączniki:**", "ZAŁĄCZNIKI"]) {
      expect(compareFileWithDraft(draftLines(DRAFT.replace("**Załączniki:**", heading)), astLines(ast()))).toEqual([]);
    }
  });

  it("passes a faithful file: wording, amount notation, markers and the working part do not count", () => {
    expect(check(ast())).toEqual([]);
  });

  it("names a changed amount both ways", () => {
    expect(check(ast({ amount: "2 500" }))).toEqual([
      { code: "P1", value: "2 000,00" },
      { code: "P2", value: "2 500,00" }
    ]);
  });

  it("names a sum that does not add up", () => {
    expect(check(ast({ sum: "10 000 + 2 000 = 12 400" }))).toEqual([{ code: "P4", value: "12 400,00/12 000,00" }]);
    expect(wrongSums("15 000 zł − 3 000 zł = 12 000 zł")).toEqual([]);
  });

  it("reads products in a sum and leaves operations it cannot read", () => {
    // Live pleading 2027-01-02: "1 300 − 500" was read out of the product and the finished file was refused.
    for (const right of [
      "Strata wynosi 8 × 1 300,00 zł − 500,00 zł = 9 900,00 zł",
      "Wartość: 122 181,12 zł + 12 × 1 760,00 zł = 143 301,12 zł",
      "Razem 2 x 100 zł – 3 x 50 zł = 50 zł",
      "8 godz. × 30 zł + 10 zł = 250 zł",
      "100 zł : 2 + 50 zł = 100 zł",
      "1,5 × 33,33 zł + 10 zł = 60,00 zł"
    ]) expect(wrongSums(right), right).toEqual([]);
    expect(wrongSums("Strata: 8 × 1 300,00 zł − 500,00 zł = 9 800,00 zł")).toHaveLength(1);
    expect(wrongSums("Rachunek: 10 000 zł – 2 000 zł = 9 000 zł")).toHaveLength(1);
  });

  it("names a dropped attachment and a reference outside the list", () => {
    expect(codes(ast({ items: ["umowa z 12.03.2026"] }))).toEqual(["P5", "P7", "P8"]);
  });

  it("names attachment numbering that does not start at 1", () => {
    expect(codes(ast({ start: 2 }))).toEqual(["P6", "P7"]);
  });

  it("names a date only in the file", () => {
    const file = ast();
    file.blocks.unshift({ type: "paragraph", content: text("Warszawa, dnia 11 listopada 2026 r.") });
    expect(check(file)).toEqual([{ code: "P3", value: "2026-11-11" }]);
  });

  it("writes a compact reason for the web", () => {
    expect(fileCheckReason(check(ast({ amount: "2 500" })))).toBe("P1=2 000,00;P2=2 500,00");
  });

  it("ignores verification markers left in the file and a field square dropped from an attachment", () => {
    const draft = draftLines("Pismo z dnia 9 listopada 2026 r. (art. 248 KPC) ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf, 2026-12-17, STAN NA 2026-11-09]\n\nZałączniki:\n1. ⬛ [DOŁĄCZ: odpis z KRS]\n");
    const file = [
      { text: "Pismo z dnia 9 listopada 2026 r. (art. 248 KPC) ✅ [VER: https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf, 2026-12-17, STAN NA 2026-11-09]", listItem: false },
      { text: "Załączniki:", listItem: false },
      { text: "[DOŁĄCZ: odpis z KRS]", listItem: true, number: 1 }
    ];
    expect(compareFileWithDraft(draft, file)).toEqual([]);
  });

  it("a column headed \"Załącznik\" in the evidence table is not the list of attachments (live pleading 2026-12-26)", () => {
    const list = (item: string, number: number) => ({ text: item, listItem: true, number });
    const cells = ["Lp.", "Dowód", "Załącznik", "Fakty", "1", "Umowa", "nr 1", "zawarcie umowy"].map((cell) => ({ text: cell, listItem: false }));
    const draft = draftLines("| Lp. | Dowód | Załącznik | Fakty |\n|---|---|---|---|\n| 1 | Umowa | nr 1 | zawarcie umowy |\n\n**Załączniki:**\n\n1. Umowa.\n2. Faktura.\n");
    const file = [...cells, { text: "Załączniki:", listItem: false }, list("Umowa.", 1), list("Faktura.", 2)];
    expect(compareFileWithDraft(draft, file)).toEqual([]);
    expect(compareFileWithDraft(draft, file.slice(0, -1)).map((item) => item.code)).toEqual(["P5", "P8"]);
    expect(compareFileWithDraft(draft, cells).map((item) => item.code)).toContain("P5");
  });

  it("gives the file of a draft whose own sum is wrong, with a notice", () => {
    const line = (text: string) => [{ text, listItem: false }];
    const draft = "Reszta: 3 000 zł − 1 000 zł = **2 500 zł**.", file = "Reszta: 3 000 zł − 1 000 zł = 2 500 zł.";
    expect(compareFileWithDraft(line(draft), line(file))).toEqual([]);
    expect(sumNotices(file)).toEqual(["Rachunek w piśmie się nie zgadza: „3 000 zł − 1 000 zł = 2 500”, a z podanych liczb wychodzi 2 000,00. Sprawdź i popraw przed użyciem pisma."]);
    expect(sumNotices(draft)).toHaveLength(1);
  });
});
