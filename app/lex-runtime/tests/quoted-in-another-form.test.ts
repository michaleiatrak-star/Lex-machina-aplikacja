import { describe, expect, it } from "vitest";
import { caseContentFindings } from "../src/case-content-grounding.js";
import { locateInflected } from "../src/document-citations.js";

const clause = "Ostateczne wynagrodzenie Wykonawcy za Dzieło, obejmujące montaż, wynosi 142 000,00 zł netto. Roszczenie jest wymagalne.";

describe("short quotes in the form the sentence needs", () => {
  it("finds the same words of the document", () => {
    const found = (quote: string) => { const at = locateInflected(clause, quote); return at && clause.slice(at.start, at.end); };
    expect(found("ostatecznym")).toBe("Ostateczne");
    expect(found("obejmującym montaż")).toBe("obejmujące montaż");
    expect(found("wymagane")).toBeUndefined();
    expect(found("ostatecznym rozliczeniem")).toBeUndefined();
    expect(found("142 000,01 zł")).toBeUndefined();
    expect(found("ostatecznym wynagrodzeniem Wykonawcy za Dzieło")).toBeUndefined();
  });
});

describe("a ruling next to the parties' documents", () => {
  const ruling = "Wyrok Sądu Najwyższego sygn. II CSK 180/10. Odpowiedzialność dłużnika w zakresie kary umownej powinna być w umowie wyraźnie określona.";
  const quote = "z powodu przedłużających się prac elektrycznych prowadzonych na zlecenie Zamawiającego";
  const answer = `Argument Zamawiającego dotyczy kary umownej, sygn. II CSK 180/10.\n\nPomieszczenia udostępniono później „${quote}”.`;
  it("does not hold a report's words against the ruling, but does hold words found nowhere", () => {
    const missing = (files: string[]) => caseContentFindings(answer, [ruling], "kara umowna", files).flatMap((item) => item.missing);
    expect(missing([])).toHaveLength(1);
    expect(missing([`Protokół: pomieszczenia udostępniono ${quote}.`])).toEqual([]);
    expect(missing(["Protokół: odbiór bez zastrzeżeń."])).toHaveLength(1);
  });
});
