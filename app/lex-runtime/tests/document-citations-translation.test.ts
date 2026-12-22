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
