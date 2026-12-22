import { describe, expect, it } from "vitest";
import { processDocumentCitationMarkers, QUOTE_UNSOURCED_MARKER } from "../src/document-citations.js";

const source = "2025-06-10: 지금까지의 침묵은 선택이었습니다. Powód wysłał wiadomość.";
const read = (text: string) =>
  processDocumentCitationMarkers(text, [{ documentId: "doc_w", fileName: "czat.txt", chunks: [{ index: 0, text: source, pageStart: 1, pageEnd: 1 }] }] as never).text;

describe("a translation next to the foreign passage it quotes (replica 2026-12-22)", () => {
  it("is not a quote missing from the file", () => {
    expect(read("Powód napisał w wiadomości: „지금까지의 침묵은 선택이었습니다.” [[LEXDOC:doc_w:0]] („Dotychczasowe moje milczenie było wyborem”).")).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(read("Powód napisał w wiadomości: „지금까지의 침묵은 선택이었습니다.” [[LEXDOC:doc_w:0]] (tłum. robocze: „dotychczasowe moje milczenie było wyborem”).")).not.toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a Polish quote found nowhere is still marked", () => {
    expect(read("Powód napisał w wiadomości: „zapłacę całą kwotę do końca miesiąca”.")).toContain(QUOTE_UNSOURCED_MARKER);
  });
});

describe("the report of a step quotes the pleading itself (replica 2026-12-22)", () => {
  const entries = [{ documentId: "doc_w", fileName: "czat.txt", chunks: [{ index: 0, text: source, pageStart: 1, pageEnd: 1 }] }] as never;
  const run = (text: string, draftText?: string) => processDocumentCitationMarkers(text, entries, { draftText }).text;
  const pleading = "=== PISMO ===\nPozwany w piśmie napisał: „umowa wygasła z końcem marca”.\nzmieniam powództwo wobec pozwanej 1\n=== KONIEC PISMA ===";

  it("the pleading's words, its previous version and the draft label are no missing quotes", () => {
    const report = "Pismo mówi teraz: „zmieniam powództwo wobec pozwanej 1”. Wcześniej w piśmie: „Powód nie ma do nich dostępu”. Dokument ma oznaczenie: „DRAFT — NIEZWERYFIKOWANY — NIE SKŁADAĆ DO SĄDU”.";
    expect(run(`${report}\n\n=== PISMO ===\nzmieniam powództwo wobec pozwanej 1\n=== KONIEC PISMA ===`, "Powód nie ma do nich dostępu.")).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(run(report)).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a quote in the pleading found in no document stays marked, also when the previous version had it", () => {
    expect(run(pleading, "Pozwany w piśmie napisał: „umowa wygasła z końcem marca”.")).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a foreign passage told in Polish after \"czyli\"", () => {
    expect(run("Powód napisał w wiadomości: „지금까지의 침묵은 선택이었습니다.” [[LEXDOC:doc_w:0]], czyli „dotychczasowe moje milczenie było wyborem”.")).not.toContain(QUOTE_UNSOURCED_MARKER);
  });
});
