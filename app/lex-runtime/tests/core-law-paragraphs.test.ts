import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CoreLawIndex, splitParagraphs } from "../src/core-law-index.js";

// A regulation's main unit is the paragraph (user 2026-12-21, "i teraz ten paragraf"): the copy split
// by "Art." held 2440 of 2444 regulations without units.
describe("a regulation read by paragraphs", () => {
  const text = [
    "ROZPORZĄDZENIE MINISTRA",
    "Na podstawie art. 337 ust. 2 ustawy zarządza się, co następuje:",
    "§ 1. Rozporządzenie określa zakres danych, o których mowa w § 2.",
    "§ 2. 1. Roczne dane sporządza się według wzoru.",
    "2. Roczne dane obejmują:",
    "1) informacje ogólne;",
    "§ 2 [1] . Dane przekazuje się elektronicznie.",
    "§ 3. Rozporządzenie wchodzi w życie po upływie 14 dni od dnia ogłoszenia.",
    "Załącznik",
    "§ 1. Wzór (powtórzony numer w załączniku)."
  ].join("\n");
  it("splits paragraphs at a line start, § n¹ included, first print kept", () => {
    const { order, articles } = splitParagraphs(text);
    expect(order).toEqual(["§1", "§2", "§2¹", "§3", "załącznik"]);
    expect(articles["§3"]).toBe("§ 3. Rozporządzenie wchodzi w życie po upływie 14 dni od dnia ogłoszenia.");
    expect(articles["załącznik"]).toContain("Wzór (powtórzony numer w załączniku)");
    expect(articles["§1"]).toBe("§ 1. Rozporządzenie określa zakres danych, o których mowa w § 2.");
    expect(articles["§2"]).toContain("1) informacje ogólne;");
    expect(articles["§2¹"]).toBe("§ 2 [1] . Dane przekazuje się elektronicznie.");
  });
  it("gives a regulation held as text its paragraphs when the copy is read", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-par-"));
    const seed = path.resolve(__dirname, "../../../core-law-seed/DU_2022_1222.json");
    fs.copyFileSync(seed, path.join(dir, "DU_2022_1222.json"));
    const index = new CoreLawIndex(dir, (async () => { throw new Error("NO_NETWORK"); }) as never);
    const record = index.record("DU/2022/1222")!;
    expect(record.paragraphUnits).toBe(true);
    expect(record.articleOrder.slice(0, 3)).toEqual(["§1", "§2", "§3"]);
    expect(record.articles["§1"]).toMatch(/^§ 1\. Rozporządzenie określa szczegółowy zakres/u);
  });
});
