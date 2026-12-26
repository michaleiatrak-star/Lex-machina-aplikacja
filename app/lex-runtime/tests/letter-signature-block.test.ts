import { describe, expect, it } from "vitest";
import { draftToLetterMarkup } from "../src/letter-markup.js";

const draft = (closing: string) => `Gniezno, dnia 26 grudnia 2026 r.\n\n**Sąd Okręgowy w Poznaniu**\nIX Wydział Gospodarczy\n\n# POZEW O ZAPŁATĘ\n\n## I. ŻĄDANIA\n\nWnoszę o zapłatę 100 zł.\n\nMając powyższe na uwadze, wnoszę jak na wstępie.\n\n${closing}\n\n**Załączniki:**\n1. Umowa.\n`;
const signature = (closing: string) => {
  const markup = draftToLetterMarkup(draft(closing))!;
  return markup.slice(markup.indexOf("@PODPIS:") + 9, markup.indexOf("@ZALACZNIKI:")).trim().split("\n");
};

describe("the signature block of a stored pleading stays whole (live pleadings 2026-12-26)", () => {
  it("a company under the name, its form ending with a full stop", () => {
    expect(signature("(podpis)\nJan Nowak\nPrezes Zarządu\nMeble sp. z o.o.")).toEqual(["(podpis)", "Jan Nowak", "Prezes Zarządu", "Meble sp. z o.o."]);
    expect(signature("Jan Nowak\nPrezes Zarządu\nMeble S.A.")).toEqual(["Jan Nowak", "Prezes Zarządu", "Meble S.A."]);
  });

  it("\"(podpis)\" or the line to sign on in a paragraph of its own", () => {
    expect(signature("Jan Nowak\nPrezes Zarządu\nMeble sp. z o.o.\n\n(podpis)")).toEqual(["Jan Nowak", "Prezes Zarządu", "Meble sp. z o.o.", "(podpis)"]);
    expect(signature("(podpis)\n\nJan Nowak\nPrezes Zarządu")).toEqual(["(podpis)", "Jan Nowak", "Prezes Zarządu"]);
  });

  it("never takes the last sentence, a demand or a heading of the letter", () => {
    expect(signature("(podpis)")).toEqual(["(podpis)"]);
    expect(signature("Podpisuje prezes, który reprezentuje powódkę.\n\n(podpis)")).toEqual(["(podpis)"]);
    expect(signature("1. dowód z umowy\n2. dowód z faktury\n\n(podpis)")).toEqual(["(podpis)"]);
    expect(signature("Jan Nowak")).toEqual(["Jan Nowak"]);
    expect(signature("Pozwana spółka to Meble sp. z o.o.\n\nJan Nowak\nPrezes Zarządu")).toEqual(["Jan Nowak", "Prezes Zarządu"]);
  });
});
