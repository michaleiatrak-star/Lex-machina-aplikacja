import { describe, expect, it } from "vitest";
import { CompositeRecognizer } from "../src/privacy/gazetteer-ner.js";
import { LocalStanzaNamedEntityRecognizer, PartialRecognitionError, stanzaParts } from "../src/privacy/stanza-ner.js";

describe("Stanza reads a long document in parts (another user's computer: one request ran past the limit)", () => {
  it("parts of at most 4000 characters at line boundaries, covering the whole text in order", () => {
    const text = Array.from({ length: 300 }, (_, index) => `Akapit ${index} pozwu z opisem stanu faktycznego sprawy.`).join("\n");
    const parts = stanzaParts(text);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.every((part) => part.text.length <= 4_000)).toBe(true);
    expect(parts.map((part) => part.text).join("")).toBe(text);
    expect(parts.slice(1).every((part) => text[part.start - 1] === "\n")).toBe(true);
  });

  it("a short text is one part", () => {
    expect(stanzaParts("Powód Jan Kowalski")).toEqual([{ start: 0, text: "Powód Jan Kowalski" }]);
  });

  it("what the answered parts found stays protected when another part timed out", async () => {
    const partial = new PartialRecognitionError("TIMEOUT_PARTIAL: 1 z 3 części", [{ start: 0, end: 12, kind: "PERSON", value: "Jan Kowalski" }]);
    const composite = new CompositeRecognizer([{ recognize: async () => { throw partial; } }]);
    expect((await composite.recognize("Jan Kowalski pozwał spółkę.")).map((span) => span.value)).toEqual(["Jan Kowalski"]);
  });

  it("a thread that grew at the end sends Stanza only its new parts (X P 19/26, 2026-12-22)", async () => {
    const recognizer = new LocalStanzaNamedEntityRecognizer({ persistent: false });
    const asked: string[] = [];
    (recognizer as unknown as { oneShot: (text: string) => Promise<unknown[]> }).oneShot = async (text: string) => {
      asked.push(text);
      return [];
    };
    const history = Array.from({ length: 300 }, (_, index) => `Akapit ${index} raportu z opisem stanu faktycznego sprawy.`).join("\n");
    await recognizer.recognize(history);
    const first = asked.length;
    asked.length = 0;
    await recognizer.recognize(`${history}\n\nTy: tak`);
    expect(first).toBeGreaterThan(2);
    expect(asked.length).toBeLessThanOrEqual(2);
  });

  it("a paragraph revised early in the draft changes only its own part (X P 19/26, 2026-12-22)", () => {
    const draft = Array.from({ length: 200 }, (_, index) => `${index + 1}. Punkt repliki ${index} z opisem stanowiska powoda wobec twierdzeń pozwanych.`).join("\n");
    const revised = draft.replace("3. Punkt repliki 2", "3. Punkt repliki 2 po poprawie redakcyjnej, z nowym zdaniem");
    const before = new Set(stanzaParts(draft).map((part) => part.text));
    const after = stanzaParts(revised);
    expect(after.map((part) => part.text).join("")).toBe(revised);
    expect(after.filter((part) => !before.has(part.text)).length).toBeLessThanOrEqual(2);
  });

  it("an answer repeated in another place of the turn is not recognized again, and its names keep their positions (live 2026-12-24)", async () => {
    const recognizer = new LocalStanzaNamedEntityRecognizer({ persistent: false });
    const asked: string[] = [];
    (recognizer as unknown as { oneShot: (text: string) => Promise<unknown[]> }).oneShot = async (text: string) => {
      asked.push(text);
      return [...text.matchAll(/Jan Kowalski|Anna Lis/gu)].map((match) => ({ start: match.index, end: match.index + match[0].length, value: match[0] }));
    };
    const answer = Array.from({ length: 90 }, (_, index) => `Akapit ${index} o umowie stron i o terminie zapłaty ceny.${index % 30 === 0 ? " Podpisał Jan Kowalski." : ""}`).join("\n\n");
    const values = async (text: string) => (await recognizer.recognize(text)).map((span) => text.slice(span.start, span.end));
    expect(await values(`Asystent: wstęp\n\n${answer}`)).toEqual(["Jan Kowalski", "Jan Kowalski", "Jan Kowalski"]);
    expect(asked.length).toBeGreaterThan(1);
    asked.length = 0;
    expect(await values(`Ustalenia kroku, które przyjęła Anna Lis.\n\n${answer}\n\nTy: tak`)).toEqual(["Anna Lis", "Jan Kowalski", "Jan Kowalski", "Jan Kowalski"]);
    expect(asked).toEqual(["Ustalenia kroku, które przyjęła Anna Lis.\n\nTy: tak"]);
  });
});
