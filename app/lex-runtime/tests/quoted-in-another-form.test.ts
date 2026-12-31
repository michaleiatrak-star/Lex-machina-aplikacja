import { describe, expect, it } from "vitest";
import { caseContentFindings } from "../src/case-content-grounding.js";
import { QUOTE_UNSOURCED_MARKER, locateInflected, processDocumentCitationMarkers } from "../src/document-citations.js";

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

describe("a table of statements the claim must not make", () => {
  const file = { documentId: "DOC-1", caseId: "SPR-1", fileName: "04-Korespondencja.docx", chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "Do zapłaty z faktury pozostaje reszta, uregulujemy ją do końca września." }] } as never;
  const table = (title: string, head: string) => `**${title}**\n\n| Twierdzenie | ${head} |\n|---|---|\n| „Zamawiający uznał dług 122 040 zł” | Prezes napisał w e-mailu tylko o reszcie |\n`;
  it("is not checked as a quote from the files; another table is", () => {
    const mark = (text: string) => processDocumentCitationMarkers(text, [file]).text.includes(QUOTE_UNSOURCED_MARKER);
    expect(mark(table("Twierdzenia, których pozew nie może zawierać", "Dlaczego odpada"))).toBe(false);
    expect(mark(table("Cytaty z dokumentów", "Źródło: e-mail z akt"))).toBe(true);
  });
});

describe("a quote whose first word took the sentence's case", () => {
  const file = { documentId: "DOC-1", caseId: "SPR-1", fileName: "01-Umowa.docx", chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "§ 3. Zleceniodawca otrzymuje rabat 5% od danej faktury pod warunkiem zapłaty całej faktury w terminie." }] } as never;
  const read = (quote: string) => processDocumentCitationMarkers(`Zgodnie z § 3 umowy warunkiem jest „${quote}”, a faktury nie zapłacono.`, [file]).text;
  it("is linked without quotation marks; other words are still marked", () => {
    expect(read("zapłata całej faktury w terminie")).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(read("zapłata całej faktury w terminie")).toContain("warunkiem jest zapłata całej faktury w terminie");
    expect(read("zapłaty całej faktury w terminie")).toContain("„zapłaty całej faktury w terminie”");
    expect(read("zapłata połowy faktury w terminie")).toContain(QUOTE_UNSOURCED_MARKER);
    expect(read("zaliczka całej faktury w terminie")).toContain(QUOTE_UNSOURCED_MARKER);
  });
});

describe("wording the answer proposes under a label", () => {
  const file = { documentId: "DOC-1", caseId: "SPR-1", fileName: "05-Nota.docx", chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "Obciążamy Wykonawcę karą umowną zgodnie z umową stron." }] } as never;
  const quote = "Powód żąda zmniejszenia kary umownej naliczonej w nocie, ponieważ pismo pozwanego i umowa wskazują na jej rażące wygórowanie";
  const mark = (label: string) => processDocumentCitationMarkers(`${label}\n> „${quote}.”\n`, [file]).text.includes(QUOTE_UNSOURCED_MARKER);
  it("is no quote from the files; a proposal ascribed to a document still is", () => {
    for (const label of ["Propozycja zapisu do pozwu:", "**Proponowany zapis do umowy:**", "Projekt klauzuli do umowy:"]) expect(mark(label), label).toBe(false);
    expect(mark("Propozycja zapisu z umowy pozwanego:")).toBe(true);
  });
});
