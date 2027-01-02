import { describe, expect, it } from "vitest";
import { LocalStanzaNamedEntityRecognizer, withoutOwnMarks } from "../src/privacy/stanza-ner.js";

const MARK = " ✅ [VER: art. 415 KC, 2027-01-02]";

describe("the application's verification marks and name recognition", () => {
  it("names keep their places in the text with marks", () => {
    const text = `Anna Lis${MARK} żąda zapłaty.${MARK} Świadek Jan Kot.`;
    const plain = withoutOwnMarks(text)!;
    expect(plain.text).toBe("Anna Lis żąda zapłaty. Świadek Jan Kot.");
    const spans = ["Anna Lis", "Jan Kot"].map((value) => ({ start: plain.text.indexOf(value), end: plain.text.indexOf(value) + value.length, value }));
    for (const span of plain.back(spans)) expect(text.slice(span.start, span.end)).toBe(span.value);
    expect(plain.back(spans).map((span) => span.value)).toEqual(["Anna Lis", "Jan Kot"]);
  });

  it("a name with a mark inside stays covered whole", () => {
    const text = `Anna${MARK} Lis`;
    const plain = withoutOwnMarks(text)!;
    expect(plain.back([{ start: 0, end: plain.text.length, value: plain.text }])[0]).toMatchObject({ start: 0, end: text.length });
  });

  it("only the application's closed marks are left out", () => {
    for (const text of ["✅ [VER: Jan Kowalski]", "✅ Jan Kowalski", "[VER: art. 415 KC, 2027-01-02]", "✅ [VER: art. 415 Jan Kowalski]"]) expect(withoutOwnMarks(text)).toBeNull();
  });

  it("a paragraph marked after it was read is not read again", async () => {
    const recognizer = new LocalStanzaNamedEntityRecognizer({ python: process.execPath, workerPath: "-" });
    const asked: string[] = [];
    (recognizer as unknown as { viaWorker(text: string): Promise<unknown[]> }).viaWorker = async (text) => { asked.push(text); return []; };
    await recognizer.recognize("Podstawą jest art. 415 KC.");
    await recognizer.recognize(`Podstawą jest art. 415 KC${MARK}.`);
    expect(asked).toHaveLength(1);
  });
});
