import { describe, expect, it } from "vitest";
import { draftToLetterMarkup, letterMarkupAst } from "../src/letter-markup.js";

const blocks = (afterTitle: string) => {
  const draft = `Gniezno, dnia 26 grudnia 2026 r.\n\n**Sąd Rejonowy w Poznaniu**\nWydział Gospodarczy\n\n${afterTitle}\n\nJan Nowak\n\n**Załączniki:**\n1. Umowa.`;
  return letterMarkupAst(draftToLetterMarkup(draft)!, { documentType: "pleading", styleProfile: "lex-office-tnr-v1", sourceText: { text: draft } }).blocks as Array<{ type: string; role?: string; content?: Array<{ text: string; bold?: boolean }>; items?: unknown[] }>;
};
const text = (block: { content?: Array<{ text: string }> }) => (block.content ?? []).map((node) => node.text).join("");
const centred = (afterTitle: string) => blocks(afterTitle).filter((block) => block.role === "basis").map(text);

describe("the look of a stored pleading laid out by the application (live pleadings 2026-12-26)", () => {
  it("the subtitle under the title is centred, bold as written", () => {
    expect(centred("# POZEW O ZAPŁATĘ\n**z wnioskiem o wydanie nakazu zapłaty w postępowaniu nakazowym**\n**(sprawa gospodarcza)**\n\nWnoszę o zapłatę.")).toEqual([
      "z wnioskiem o wydanie nakazu zapłaty w postępowaniu nakazowym", "(sprawa gospodarcza)"
    ]);
    expect(blocks("# POZEW O ZAPŁATĘ\n**z wnioskiem o nakaz**\n\nWnoszę o zapłatę.").find((block) => block.role === "basis")!.content![0]!.bold).toBe(true);
    expect(centred("# POZEW O ZAPŁATĘ\n## w postępowaniu nakazowym (sprawa gospodarcza)\n\nWnoszę o zapłatę.")).toEqual(["w postępowaniu nakazowym (sprawa gospodarcza)"]);
    expect(centred("# POZEW O ZAPŁATĘ\n\n(sprawa gospodarcza)\n\nWnoszę o zapłatę.")).toEqual(["(sprawa gospodarcza)"]);
  });

  it("a sentence, a demand, a list or a section under the title is no subtitle", () => {
    for (const next of ["Wnoszę o zapłatę.", "wnoszę o zapłatę 100 zł.", "w imieniu powódki wnoszę o:\n1. zapłatę;", "1. zapłatę 100 zł;", "## I. ŻĄDANIA\n\nWnoszę o zapłatę.", "– zapłatę 100 zł"]) {
      expect(centred(`# POZEW O ZAPŁATĘ\n${next}`)).toEqual([]);
    }
  });

  it("one line opening with a dash after a numbered list keeps its dash; a list of dashes stays a list", () => {
    const lone = blocks("# POZEW O ZAPŁATĘ\n\nNakaz, aby pozwana zapłaciła:\n\n1. kwotę 100 zł;\n2. koszty\n\n– albo wniosła zarzuty.\n\nWnoszę jak wyżej.");
    expect(lone.filter((block) => block.type === "paragraph").map(text)).toContain("– albo wniosła zarzuty.");
    const list = blocks("# POZEW O ZAPŁATĘ\n\nWnoszę o:\n– zapłatę;\n– koszty.\n\nDowód:\n– umowa.");
    expect(list.filter((block) => block.type === "list").map((block) => block.items!.length)).toEqual([2, 1, 1]);
  });
});
