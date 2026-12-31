import { describe, expect, it } from "vitest";
import { articleSection, statuteWording } from "../src/legal-source-verifier.js";
import { amendmentNotRead } from "../src/temporal-source-freshness.js";

const body = [
  "Art. 18 [3e] . 11 ) § 1. Brzmienie dotychczasowe.",
  "§ 2. Odszkodowanie.",
  "Art. 18 [3e] . 12 ) § 1. Brzmienie nowe.",
  "§ 2. Zadośćuczynienie.",
  "Art. 18 [3f] . § 1. Następny artykuł."
].join("\n");
const footnotes = {
  "11": "W tym brzmieniu obowiązuje do wejścia w życie zmiany, o której mowa w odnośniku 12.",
  "12": "W brzmieniu ustalonym przez art. 1 pkt 2 ustawy, o której mowa w odnośniku 6.",
  "6": "W brzmieniu ustalonym przez ustawę, która wejdzie w życie z dniem 5 listopada 2026 r."
};

describe("artykuł drukowany w tekście jednolitym dwa razy", () => {
  it("odnośniki wybierają brzmienie z dnia, także przy numerze z indeksem górnym", () => {
    const section = articleSection("art. 18^3e KP", body, true)!;
    const after = statuteWording(section, footnotes, "2026-12-31");
    expect(after.unresolved).toBe(false);
    expect(after.evidence).toContain("Brzmienie nowe");
    expect(after.evidence).not.toContain("dotychczasowe");
    const before = statuteWording(section, footnotes, "2026-10-01");
    expect(before.unresolved).toBe(false);
    expect(before.evidence).toContain("dotychczasowe");
    expect(before.evidence).not.toContain("Brzmienie nowe");
    expect(section).not.toContain("Następny artykuł");
  });

  it("nowela bez żadnej jednostki w odczytanym tekście jest nieodczytana, a nie obojętna", () => {
    expect(amendmentNotRead("Dziennik Ustaw – 2 – Poz. 600\nPoprawka do Konwencji")).toBe(true);
    expect(amendmentNotRead("Art. 1. W ustawie wprowadza się zmiany")).toBe(false);
  });
});
