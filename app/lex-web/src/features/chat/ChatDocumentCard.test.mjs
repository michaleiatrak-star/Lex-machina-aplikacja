import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./ChatDocumentCard.tsx", import.meta.url), "utf8");

describe("karta pliku w rozmowie", () => {
  it("przycisk czeka tylko na własną czynność, a podgląd czyta plik raz", () => {
    expect(source).not.toMatch(/disabled=\{busy\}/u);
    const buttons = [...source.matchAll(/disabled=\{running\.has\("(\w+)"\)\}/gu)].map((match) => match[1]);
    expect(buttons).toEqual(["download", "preview", "edited", "word", "deanonymize"]);
    expect(source).toMatch(/if \(!loadedBlocks\.current\) \{\s*const editable = await getEditableItem/u);
  });
});
