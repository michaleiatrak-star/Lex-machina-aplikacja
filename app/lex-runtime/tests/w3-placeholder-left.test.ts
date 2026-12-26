import { describe, expect, it } from "vitest";
import { applyTextEdits } from "../src/process-pleading-draft.js";
import { stripVerificationMarkers } from "../src/verification-markers.js";

const W3 = (what: string) => `⚠️[${what} — WERYFIKACJA W3]`;

describe("the placeholder of W3 never reaches the file (live pleadings 2026-12-26: six of twelve)", () => {
  it("a correction that quotes the placeholder with other words for the same provision is applied", () => {
    const text = `Z chwilą oddania dzieła należy się wynagrodzenie ${W3("art. 642 i art. 643 k.c.")}.\n\nDalej.`;
    const edited = applyTextEdits(text, [{ from: `Z chwilą oddania dzieła należy się wynagrodzenie ${W3("art. 642 k.c.")}.`, to: "Wynagrodzenie należy się w chwili oddania dzieła (art. 642 § 1 k.c.)." }]);
    expect(edited).toEqual({ text: "Wynagrodzenie należy się w chwili oddania dzieła (art. 642 § 1 k.c.).\n\nDalej.", missed: [] });
    const act = "ustawy z dnia 8 marca 2013 r. o transakcjach handlowych (dalej: ustawa)";
    expect(applyTextEdits(`Jest transakcją (${W3(`art. 2 pkt 1 i art. 4 pkt 1 ${act}`)}).`, [{ from: W3(`art. 2 pkt 1 ustawy o transakcjach i art. 4 pkt 1 ${act}`), to: "art. 2 pkt 1 i art. 4 pkt 1 ustawy" }]).text)
      .toBe("Jest transakcją (art. 2 pkt 1 i art. 4 pkt 1 ustawy).");
  });

  it("another provision, other words around it or two such places: not applied and said", () => {
    const text = `Należy się cena ${W3("art. 535 k.c.")}. Należą się odsetki ${W3("art. 481 k.c.")}.`;
    expect(applyTextEdits(text, [{ from: W3("art. 535¹ k.c."), to: "(art. 535 k.c.)" }]).missed).toHaveLength(1);
    expect(applyTextEdits(text, [{ from: `Należy się kara ${W3("art. 535 i 536 k.c.")}`, to: "x" }]).missed).toHaveLength(1);
    const twice = `Cena ${W3("art. 535 i 536 k.c.")}. Zapłata ${W3("art. 535 i 537 k.c.")}.`;
    expect(applyTextEdits(twice, [{ from: W3("art. 535 k.c."), to: "x" }])).toMatchObject({ text: twice, missed: [expect.any(String)] });
  });

  it("a mark whose end a correction took away does not take the next sentence with it", () => {
    const text = `Razem 14 497 zł ⚠️[art. 19 § 1 KPC). Opłata wynosi 188 zł ${W3("art. 13 ust. 1 pkt 6 i art. 21 ustawy z dnia 28 lipca 2005 r. o kosztach")}.`;
    expect(applyTextEdits(text, [{ from: W3("art. 13 ust. 1 pkt 6 ustawy o kosztach i art. 21 ustawy z dnia 28 lipca 2005 r. o kosztach"), to: "(art. 13 ust. 1 pkt 6 i art. 21 ustawy)" }]))
      .toEqual({ text: "Razem 14 497 zł ⚠️[art. 19 § 1 KPC). Opłata wynosi 188 zł (art. 13 ust. 1 pkt 6 i art. 21 ustawy).", missed: [] });
  });

  it("one left at the end: the provision stays in the file, the mark does not", () => {
    expect(stripVerificationMarkers(`wynagrodzenie ${W3("art. 642 i art. 643 k.c.")}.`)).toBe("wynagrodzenie (art. 642 i art. 643 k.c.).");
    expect(stripVerificationMarkers(`transakcją (${W3("art. 2 pkt 1 ustawy (dalej: ustawa)")}).`)).toBe("transakcją (art. 2 pkt 1 ustawy (dalej: ustawa)).");
    expect(stripVerificationMarkers("14 497 zł ⚠️[art. 19 § 1 i art. 126¹ § 3 KPC). Opłata")).toBe("14 497 zł (art. 19 § 1 i art. 126¹ § 3 KPC). Opłata");
    expect(stripVerificationMarkers(`na podstawie ${W3("art. 235² § 1 KPC")}:`)).toBe("na podstawie art. 235² § 1 KPC:");
  });

  it("a judgment or data still to be found stays visible as a gap", () => {
    for (const gap of ["[ORZECZENIE: kara za opóźnienie → WERYFIKACJA W3]", "⬛ [UZUPEŁNIJ: numer KRS]"]) expect(stripVerificationMarkers(`Tak ${gap}.`)).toBe(`Tak ${gap}.`);
  });
});
