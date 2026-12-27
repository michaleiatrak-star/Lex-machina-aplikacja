import { describe, expect, it } from "vitest";
import { applyPointEdits, POINT_EDITS_ROUND } from "../src/answer-corrections.js";

describe("a round that only edits by the findings", () => {
  it("has a short prompt of its own, without the skills", () => {
    expect(POINT_EDITS_ROUND.length).toBeLessThan(1_000);
    expect(POINT_EDITS_ROUND).toContain("[[LEXDOC:…]]");
  });

  it("changes only the named place", () => {
    const answer = "Termin wynosi 3 lata (art. 118 KC).\n\nKwota: 122 040 zł [[LEXDOC:1:0]].";
    const edited = applyPointEdits(answer, '{"bylo": "Termin wynosi 3 lata (art. 118 KC)", "ma_byc": "Termin wynosi dwa lata (art. 646 KC)"}');
    expect(edited.applied).toBe(1);
    expect(edited.text).toBe("Termin wynosi dwa lata (art. 646 KC).\n\nKwota: 122 040 zł [[LEXDOC:1:0]].");
  });
});

describe("point edits in a document's JSON (live 2026-12-27: two complete pleadings lost)", () => {
  const document = (text: string) =>
    `{"schemaVersion":"1","documentType":"pleading","blocks":[\n${JSON.stringify({ type: "paragraph", content: [{ type: "text", text }] })}\n]}`;
  const texts = (value: string) => (JSON.parse(value) as { blocks: Array<{ content: Array<{ text: string }> }> }).blocks.map((block) => block.content[0]!.text);
  const edit = (bylo: string, ma_byc: string) => JSON.stringify({ bylo, ma_byc });

  it("a paragraph the edit adds keeps the document readable", () => {
    const edited = applyPointEdits(document("Dzieło wydano trzy dni wcześniej."), edit("Dzieło wydano trzy dni wcześniej.", "Dzieło wydano trzy dni wcześniej.\nPozwana może podnosić zarzut."));
    expect(edited.applied).toBe(1);
    expect(texts(edited.text)).toEqual(["Dzieło wydano trzy dni wcześniej.\n\nPozwana może podnosić zarzut."]);
  });

  it("a fragment with a straight quote is found and put in", () => {
    const edited = applyPointEdits(document('Spółka "Alfa" zapłaciła część ceny.'), edit('Spółka "Alfa" zapłaciła część', 'Spółka "Alfa" zapłaciła 60 000 zł'));
    expect(texts(edited.text)).toEqual(['Spółka "Alfa" zapłaciła 60 000 zł ceny.']);
  });

  it("an edit that would break the structure is left out and the document stays", () => {
    const answer = document("Wnoszę o zasądzenie kwoty.");
    const edited = applyPointEdits(answer, edit("schemaVersion", 'schema"Version'));
    expect(() => JSON.parse(edited.text)).not.toThrow();
    expect(texts(edited.text)).toEqual(["Wnoszę o zasądzenie kwoty."]);
  });

  it("a text for the chat is edited as before", () => {
    expect(applyPointEdits("Termin minął.\n\nKwota bez zmian.", edit("Termin minął.", "Termin nie minął.\nBiegnie dalej.")).text).toBe("Termin nie minął.\nBiegnie dalej.\n\nKwota bez zmian.");
  });
});
