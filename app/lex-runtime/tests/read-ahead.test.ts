import { describe, expect, it } from "vitest";
import { readAhead } from "../src/privacy/read-ahead.js";
import { stanzaParagraphs } from "../src/privacy/stanza-ner.js";

describe("the answer read for names while the model writes it", () => {
  const answer = Array.from({ length: 40 }, (_, index) => `Akapit ${index}: Halina Wesoła podpisała protokół numer ${index}.`).join("\n\n");

  it("gives whole paragraphs once, the same ones the next message is divided into", () => {
    const parts: string[] = [];
    const read = readAhead(async (text) => void parts.push(text), 300);
    for (let end = 7; end < answer.length; end += 7) read(answer.slice(0, end));
    const seen = parts.flatMap((part) => stanzaParagraphs(part).map((item) => item.text));
    expect(parts.length).toBeGreaterThan(3);
    expect(new Set(seen).size).toBe(seen.length);
    expect(stanzaParagraphs(answer).map((item) => item.text).slice(0, seen.length)).toEqual(seen);
  });

  it("starts again with the text of a new turn; a failed reading stops nothing", () => {
    const parts: string[] = [];
    const read = readAhead(async (text) => { parts.push(text); throw new Error("x"); }, 10);
    read("Wstęp przed narzędziem.\n\nCiąg");
    read("");
    read("Nowa treść odpowiedzi.\n\nCiąg");
    expect(parts).toEqual(["Wstęp przed narzędziem.", "Nowa treść odpowiedzi."]);
  });
});
