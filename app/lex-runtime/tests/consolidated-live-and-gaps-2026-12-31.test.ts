import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { articleWording } from "../src/core-law-footnotes.js";
import { articlesLostOnBlankPages, CoreLawIndex, gapsUnchecked } from "../src/core-law-index.js";
import { FinalizationGate, markUnverifiedReferences } from "../src/finalization-gate.js";
import { repairGapHeadings, undamagedId } from "../src/gap-headings.js";
import { articleHeadingPattern } from "../src/source-anchor.js";
import { PreparedOcr } from "../src/prepared-ocr.js";
import { claimOutside, OfficialLegalSourceVerifier } from "../src/legal-source-verifier.js";
import { pendingAmendmentLines } from "../src/sejm-pending-acts.js";
import { VerificationLedger } from "../src/verification-ledger.js";

describe("a consolidated text read live", () => {
  const html = `<html><body><p>Obwieszczenie w sprawie ogłoszenia jednolitego tekstu ustawy o próbnych rejestrach</p>
<div id="pass_3"><div>Art. 6. Obowiązki przewidziane w przepisach wprowadzonych niniejszą ustawą dotyczą zdarzeń późniejszych.</div></div>
<div>\nArt. 5. Rejestr jest jawny.</div>\n<div>\nArt. 6. Wpis do rejestru jest bezpłatny.</div>\n</body></html>`;
  it("takes the act's article, not the amending act's one quoted before it", async () => {
    const verifier = new OfficialLegalSourceVerifier(async () => new Response(html, { headers: { "content-type": "text/html" } }));
    const { record } = await verifier.verify({ claim: "art. 6", kind: "statute", url: "https://api.sejm.gov.pl/eli/acts/DU/2024/99999/text.html", expectedTitle: "o próbnych rejestrach", toolCallId: "t" });
    expect(record.status).toBe("VERIFIED");
    expect(record.evidence).toContain("bezpłatny");
    expect(record.evidence).not.toContain("Obowiązki przewidziane");
  });
  it("undecided wordings in ust. 5 do not refuse ust. 1", () => {
    const notes = { "61": "W tym brzmieniu obowiązuje do wejścia w życie zmiany, o której mowa w odnośniku 62.", "62": "W brzmieniu ustalonym przez ustawę, o której mowa w odnośniku 44." };
    const wording = articleWording("Art. 7. 1. Pierwszy.\n2. Drugi.\n5. Wyliczenie:\n1) 61 ) stare;\n1) 62 ) nowe.", notes, "2026-12-31");
    expect(wording.unresolvedIn).toEqual(["5."]);
    expect(claimOutside("art. 7 ust. 1", wording.unresolvedIn)).toBe(true);
    for (const claim of ["art. 7 ust. 5", "art. 7", "art. 7 ust. 1-5"]) expect(claimOutside(claim, wording.unresolvedIn), claim).toBe(false);
  });
});

describe("articles lost in an old PDF", () => {
  it("a damaged heading is read only as the number missing there", () => {
    expect(repairGapHeadings(["Art. 149.\nx\nArt. ISO.\ny", "Art.1S1.\nz\nArt. 152.\nw"])).toEqual(["Art. 149.\nx\nArt. 150.\ny", "Art. 151.\nz\nArt. 152.\nw"]);
    expect(repairGapHeadings(["Artykuł 4\nx\nArtyku ł 5\ny\nArtykuł 6\nz"])).toEqual(["Artykuł 4\nx\nArtykuł 5\ny\nArtykuł 6\nz"]);
    for (const text of ["Art. 1.\nx\nArt. IS.\nArt. 2.\ny", "Art. 1.\nArt. 7 stosuje się\nArt. 3.\ny", "Article 1\nArticle 2\nArtykuł 3\nx"]) expect(repairGapHeadings([text])).toEqual([text]);
  });
  it("a picture page counts where the numbering skips", () => {
    expect(articlesLostOnBlankPages(["Art. 1.\na\nArt. 2.\nb", "", "Art. 6.\nc"], [2])).toBe(true);
    expect(articlesLostOnBlankPages(["Art. 1.\na\nArt. 2.\nb", "", "Art. 3.\nc"], [2])).toBe(false);
  });
  it("only an old copy with gaps is read again", () => {
    const old = { eli: "DU/1997/1", textSource: "pdf" as const, extractionCheck: { gaps: ["5"], outOfOrder: 0, duplicates: 0, suspectArticles: [] } };
    expect(gapsUnchecked(old)).toBe(true);
    expect(gapsUnchecked({ ...old, gapsChecked: true })).toBe(false);
    expect(gapsUnchecked({ ...old, eli: "DU/2020/1" })).toBe(false);
  });
});

describe("an old act whose text layer lost articles", () => {
  const words = (number: number) => `Art. ${number}.\nPrzepis numer ${number} o zagospodarowaniu gruntów i budynków państwowych.`;
  const layer = [`${words(1)}\n${words(2)}`, `${words(5)}\n${words(6)}`];
  async function read(kept: string[] | null, eli = "DU/1946/279") {
    const store = fs.mkdtempSync(path.join(os.tmpdir(), "lex-gaps-"));
    try {
      const pdf = "%PDF-old";
      const pages = path.join(store, "pages");
      fs.mkdirSync(pages);
      if (kept) fs.writeFileSync(path.join(pages, `${createHash("sha256").update(pdf).digest("hex")}.json`), JSON.stringify({ pages: Object.fromEntries(kept.map((text, index) => [index + 1, text.split("\n").map((line) => [line])])) }));
      const index = new CoreLawIndex(
        store,
        async (url) => (/\/references$/u.test(url) ? Response.json({}) : /text\.pdf$/u.test(url) ? new Response(pdf) : Response.json({ title: "Dekret o próbie", type: "Dekret", status: "obowiązujący", textPDF: true, textHTML: false })),
        { extract: async () => ({ text: "", pages: 2, bytes: 8, pageTexts: layer }) } as never,
        () => Date.parse("2026-12-31T12:00:00Z"),
        0,
        new PreparedOcr(pages)
      );
      return await (index as unknown as { fetchAct(eli: string): Promise<{ articleOrder: string[]; textSource: string }> }).fetchAct(eli);
    } finally {
      fs.rmSync(store, { recursive: true, force: true });
    }
  }
  it("is read from the kept images of its pages when they give the missing articles", async () => {
    expect(await read([`${words(1)}\n${words(2)}\n${words(3)}`, `${words(4)}\n${words(5)}\n${words(6)}`])).toMatchObject({ articleOrder: ["1", "2", "3", "4", "5", "6"], textSource: "ocr" });
  });
  it("keeps its layer without the pages, when the images lose an article, and in a newer act", async () => {
    const kept = { articleOrder: ["1", "2", "5", "6"], textSource: "pdf" };
    expect(await read(null)).toMatchObject(kept);
    expect(await read([`${words(1)}\n${words(3)}`, `${words(4)}\n${words(5)}\n${words(6)}`])).toMatchObject(kept);
    expect(await read([layer[0]!])).toMatchObject(kept);
    expect(await read([`${words(1)}\n${words(2)}\n${words(3)}`, `${words(4)}\n${words(5)}\n${words(6)}`], "DU/2020/279")).toMatchObject(kept);
  });
});

it("one warning, after the act's abbreviation", () => {
  const marked = (text: string) => markUnverifiedReferences(text, new FinalizationGate().evaluate(text, new VerificationLedger()));
  expect(marked("Odpowiedzialność (art. 44 ARSIWA ⚠️).")).toBe("Odpowiedzialność (art. 44 ARSIWA ⚠️ [NIEWERYFIKOWANE]).");
  expect(marked("Odpowiedzialność (art. 44 ARSIWA).")).toBe("Odpowiedzialność (art. 44 ARSIWA ⚠️ [NIEWERYFIKOWANE]).");
});

it("bills to one act make one note", () => {
  const bill = (number: string, act = "kodeks próbny") => ({ act, name: "Kodeks próbny", number, term: 10, stage: "I czytanie", stageDate: "2026-12-01" });
  const lines = pendingAmendmentLines([bill("1"), bill("2"), bill("3", "inny")] as never, Date.parse("2026-12-31"));
  expect(lines).toHaveLength(2);
  expect(lines[0]!.line).toMatch(/druk nr 1.*druk nr 2/u);
});

describe("headings of a scanned convention", () => {
  const fixed = (lines: string) => repairGapHeadings([lines])[0]!.split("\n").filter((line) => /^Art/u.test(line));
  it("without the full stop, with the digits set apart, with a dash", () => {
    expect(fixed("Art. 9.\nx\nArt. 10 (1) Po wejściu\ny\nArt. 11.\nz")).toEqual(["Art. 9.", "Art. 10. (1) Po wejściu", "Art. 11."]);
    expect(fixed("Art. 3.\nx\nArt. 4 § 1.Kto\ny\nArt. 5.\nz")[1]).toMatch(/^Art\. 4\. +§ 1\.Kto$/u);
    expect(fixed("Artykuł 10\nx\nArtykuł l l\ny\nArtykuł 12\nz")).toEqual(["Artykuł 10", "Artykuł 11", "Artykuł 12"]);
  });
  it("a reference in a sentence stays one", () => {
    const text = "Art. 9.\nx\nArt. 10 stosuje się\nArt. 11.\nz";
    expect(repairGapHeadings([text])).toEqual([text]);
  });
  it("signs read for digits at the end of a number", () => {
    expect([undamagedId("1t"), undamagedId("23i"), undamagedId("5a"), undamagedId("12")]).toEqual(["11", "231", "5a", "12"]);
  });
  it("a dash after the number of an article alone on its line", () => {
    const match = articleHeadingPattern().exec("\nArtykuł 23-\nKażde państwo\n");
    expect(match?.groups?.treaty).toBe("23");
    expect(articleHeadingPattern().exec("\nArtykuł 23-24 konwencji\n")).toBeNull();
  });
});
