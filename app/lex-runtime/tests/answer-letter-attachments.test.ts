import { describe, expect, it } from "vitest";
import { answerDocumentMarkup } from "../src/answer-document.js";
import { letterMarkupAst } from "../src/letter-markup.js";

const letter = (end: string) =>
  ["Sąd Okręgowy w Katowicach", "", "Powód: Jan Testowy", "", "PISMO POWODA", "", "Wnoszę o dopuszczenie dowodu z dokumentu.", "", "Mając to na uwadze, wnoszę jak na wstępie.", "", end].join("\n");
const types = (text: string) =>
  (letterMarkupAst(answerDocumentMarkup(text)!.markup, { documentType: "pleading", styleProfile: "lex-classic-tnr-v1" } as Parameters<typeof letterMarkupAst>[1]) as { blocks: Array<{ type: string }> }).blocks.map((block) => block.type);

describe("the signature above the attachments (replica 2026-12-22)", () => {
  it("is a signature block and the attachments follow it", () => {
    for (const end of ["(podpis)\nJan Testowy\n\nZałączniki:\n1. odpis pisma dla pozwanych;\n2. odpis pisma dla pozwanej.", "(podpis)\nJan Testowy\nZałączniki:\n1. odpis pisma dla pozwanych;"])
      expect(types(letter(end)).slice(-3)).toEqual(["signature", "heading", "list"]);
  });
  it("text after the heading that is no list stays as written", () => {
    expect(answerDocumentMarkup(letter("Jan Testowy\n\nZałączniki:\nZostaną złożone na rozprawie."))!.markup).not.toContain("@ZALACZNIKI");
  });
});
