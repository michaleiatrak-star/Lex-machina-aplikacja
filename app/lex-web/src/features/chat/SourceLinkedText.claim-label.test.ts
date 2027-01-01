import { describe, expect, it } from "vitest";
import { verifiedClaimLabel } from "./SourceLinkedText.js";

const PAGE = "https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf#page=92";
const sources = ["art. 477^9 § 1 KPC", "art. 477^8 KPC", "art. 477^9 § 3 KPC", "art. 477^8 § 2 pkt 1 KPC"].map((claim) => ({ claim, url: PAGE }));

describe("verifiedClaimLabel: kilka przepisów z jednej strony ELI", () => {
  it("bierze przepis powołany w wierszu z indeksem górnym i jednostką (test 500, C03-016)", () => {
    expect(verifiedClaimLabel(PAGE, "Wyjątek dotyczy niewielkiego spóźnienia: art. 477^9 § 3 KPC ✅ ", sources)).toBe("art. 477^9 § 3 KPC");
    expect(verifiedClaimLabel(PAGE, "Sprawę rozpozna sąd rejonowy: art. 477⁸ § 2 pkt 1 KPC ✅ ", sources)).toBe("art. 477^8 § 2 pkt 1 KPC");
    expect(verifiedClaimLabel(PAGE, "Odwołanie wnosi się w terminie miesiąca: art. 477^9 §1 KPC ✅ ", sources)).toBe("art. 477^9 § 1 KPC");
  });

  it("§ 1 nie pasuje do § 12; bez pełnego powołania zostaje dopasowanie po numerze", () => {
    const own = [{ claim: "art. 5 § 1 KC", url: "u" }, { claim: "art. 7 KC", url: "u" }];
    expect(verifiedClaimLabel("u", "zob. art. 5 § 12 KC, a dalej art. 7 KC ", own)).toBe("art. 7 KC");
    expect(verifiedClaimLabel("u", "zob. art. 5 KC ", own)).toBe("art. 5 § 1 KC");
  });

  it("indeks w nawiasie z tekstu ELI: art. 458¹¹ nie dostaje etykiety art. 458[10] (mała sprawa 2026-12-25)", () => {
    const own = ["art. 458[10] KPC", "art. 458[11] KPC"].map((claim) => ({ claim, url: PAGE }));
    expect(verifiedClaimLabel(PAGE, "wykazuje się co do zasady dokumentem: art. 458¹¹ KPC ✅ ", own)).toBe("art. 458[11] KPC");
    expect(verifiedClaimLabel(PAGE, "dowód ze świadków: art. 458^10 KPC ✅ ", own)).toBe("art. 458[10] KPC");
    expect(verifiedClaimLabel(PAGE, "zob. art. 458¹² KPC ", own)).toBeNull();
  });

  it("numer innego przepisu nie staje się etykietą (benchmark 2026-12-31)", () => {
    const one = (claim: string) => [{ claim, url: PAGE }];
    expect(verifiedClaimLabel(PAGE, "Klauzula przeciwko małżonkowi: art. 787¹ KPC ✅ ", one("art. 787 KPC"))).toBeNull();
    expect(verifiedClaimLabel(PAGE, "art. 787 KPC ✅ ", one("art. 787 KPC"))).toBe("art. 787 KPC");
    expect(verifiedClaimLabel(PAGE, "przepisy art. 780–790 KPC ✅ ", one("art. 787 KPC"))).toBe("art. 787 KPC");
    expect(verifiedClaimLabel(PAGE, "Klauzulę nadaje się po wykazaniu zgody. ✅ ", one("art. 787 KPC"))).toBe("art. 787 KPC");
    expect(verifiedClaimLabel(PAGE, "Oznaczenie deepfake: art. 50 ust. 4 AI Act ✅ ", one("art. 50 ust. 1 AI Act"))).toBe("art. 50 AI Act");
    const act = ["art. 50 ust. 2 rozporządzenia (UE) 2024/1689", "art. 99 ust. 4 rozporządzenia (UE) 2024/1689"].map((claim) => ({ claim, url: PAGE }));
    expect(verifiedClaimLabel(PAGE, "Rozmowa z AI: art. 50 ust. 1 AI Act ✅ ", act)).toBe("art. 50 rozporządzenia (UE) 2024/1689");
    expect(verifiedClaimLabel(PAGE, "Oznakowanie: art. 50 ust. 2 AI Act ✅ ", act)).toBe("art. 50 ust. 2 rozporządzenia (UE) 2024/1689");
    expect(verifiedClaimLabel(PAGE, "Dla MŚP kwota niższa (art. 99 ust. 6 AI Act ✅ ", act)).toBe("art. 99 rozporządzenia (UE) 2024/1689");
    expect(verifiedClaimLabel(PAGE, "art. 50 ust. 1 i 4 AI Act ✅ ", one("art. 50 ust. 1 AI Act"))).toBe("art. 50 ust. 1 AI Act");
  });
});

describe("verifiedClaimLabel: orzeczenie z cytatami", () => {
  it("pokazuje sygnaturę, bez cytowanych zdań", () => {
    const url = "https://www.sn.pl/orzecznictwo/a.pdf";
    const sources = [
      { url, claim: "Odpowiedzialność bez względu na przyczynę powinna być w umowie wyraźnie określona, nie ma podstaw do dorozumienia" },
      { url, claim: "sygn. II CSK 180/10" }
    ];
    expect(verifiedClaimLabel(url, "2. Wyrok z 6.10.2010, II CSK 180/10 ✅ ", sources)).toBe("sygn. II CSK 180/10");
  });
});

describe("verifiedClaimLabel: znacznik w osobnej kolumnie tabeli", () => {
  const read = ["art. 115 KC", "art. 117 KC", "art. 118 KC", "art. 120 KC"].map((claim) => ({ claim, url: PAGE }));
  it("nazywa przepis z wiersza, nie wszystkie przepisy z tej strony dziennika", () => {
    expect(verifiedClaimLabel(PAGE, "art. 118 KC ✅ ", read)).toBe("art. 118 KC");
    expect(verifiedClaimLabel(PAGE, "art. 117¹ KC ✅ ", read)).toBeNull();
    expect(verifiedClaimLabel(PAGE, "✅ ", read)).toBeNull();
  });

  it("one judgment read twice is named once", () => {
    const url = "https://www.sn.pl/orzeczenie.pdf";
    const read = ["I CSK 748/12", "sygn. I CSK 748/12"].map((claim) => ({ claim, url }));
    expect(verifiedClaimLabel(url, "Wyrok SN z 27.09.2013, I CSK 748/12 ✅ ", read)).toBe("sygn. I CSK 748/12");
  });
});
