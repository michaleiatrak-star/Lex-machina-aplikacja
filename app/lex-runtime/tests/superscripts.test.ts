import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { actText, citedSuperscripts, flattenedNumber, rulingSuperscripts, withoutFootnoteMarkers, withSuperscripts } from "../src/superscripts.js";
import { normalizeArticleId } from "../src/source-anchor.js";
import { provisionIndexEntries, provisionKey, provisionPattern } from "../src/case-law-selection.js";
import { citedArticles as quickCitedArticles } from "../src/quick-legal-question.js";
import { documentText, snLinesInOrder } from "../src/official-text.js";
import { joinItemsBySpace } from "../src/pdf-text-extractor.js";
import { DOCX_MEDIA_TYPE, LocalOfficeDocumentTextExtractor } from "../src/office-document-extractor.js";
import { superscriptsAsCaret } from "../src/legal-source-verifier.js";
import { normalizedWords } from "../src/quote-source-check.js";
import { VerificationLedger } from "../src/verification-ledger.js";

describe("one way to write a superscript", () => {
  it("in the text of an act", () => {
    expect(withSuperscripts("Art. 385 [5] . § 1. w art. 385 [1] – 385 [3] , stosuje się")).toBe("Art. 385⁵. § 1. w art. 385¹ – 385³, stosuje się");
    expect(withSuperscripts("Art. 505 [29a] . § 1 [1] . x\n9b [1] ) staroście")).toBe("Art. 505²⁹a. § 1¹. x\n9b¹) staroście");
    expect(withSuperscripts("art. 477^9 § 1 i art. 98^12a")).toBe("art. 477⁹ § 1 i art. 98¹²a");
    expect(superscriptsAsCaret("art. 505²⁹a")).toBe("art. 505^29a");
  });
  it("in an answer: numbers of units only", () => {
    expect(citedSuperscripts("art. 385[1] KC, art. 385^1–385^3 KC, § 2[1], art. 22<sup>1</sup> KP i art. 385¹")).toBe("art. 385¹ KC, art. 385¹–385³ KC, § 2¹, art. 22¹ KP i art. 385¹");
    for (const same of ["Zob. źródło [1] i 10^6 zł", "tab[1]", "art. 5 [1](https://x.pl/a)", "https://x.pl/art.5^1", "art. 6(1)(f) RODO", "[[LEXDOC:doc_1:2]] art. 5"]) expect(citedSuperscripts(same)).toBe(same);
  });
  it("a footnote's marker goes, points and brackets stay", () => {
    expect(withoutFootnoteMarkers("w wysokości 144,25 zł 1 )miesięcznie", { "1": "Kwota zmieniona." })).toBe("w wysokości 144,25 zł miesięcznie");
    expect(actText("str. 1, z późn. zm. 6 ) ), zwanego")).toBe("str. 1, z późn. zm. ), zwanego");
    for (const same of ["poz. 347, 421, 846 i 901 ), zwanej", "podmioty:\n2 ) państwowe", "do:\n\n1 )\n\npokrycie"]) expect(withoutFootnoteMarkers(same, { "1": "x", "2": "x", "901": "x" })).toBe(same);
  });
  it("a quote and a claim match in every spelling", () => {
    expect(normalizedWords("zawarte w art. 385[1] kodeksu")).toBe(normalizedWords("zawarte w art. 385¹ kodeksu"));
    const ledger = new VerificationLedger();
    ledger.add({ claim: "art. 385^1 KC", kind: "statute", status: "UNVERIFIED", fetchedAt: "2026-12-29T00:00:00Z", toolCallId: "t" } as never);
    for (const claim of ["art. 385¹ KC", "art. 385[1] KC", "art. 385^1 KC"]) expect(ledger.find(claim)).toHaveLength(1);
    expect(ledger.find("art. 3851 KC")).toHaveLength(0);
  });
});

const RAISED = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** Every way a person, a model or a source writes the number of an article. */
function spellings(id: string): string[] {
  const [, base, letters, sup, after] = /^(\d+)([a-z]*)([⁰¹²³⁴⁵⁶⁷⁸⁹]*)([a-z]*)$/u.exec(id)!;
  const digits = [...sup!].map((digit) => RAISED.indexOf(digit)).join("");
  if (digits) return [id, ...["^@", "^{@}", "[@]", " [@]", "<sup>@</sup>"].map((form) => `${base}${letters}${form.replace("@", digits + after)}`)];
  return letters ? [id, `${base}${letters!.toUpperCase()}`, `${base}[${letters}]`, `${base}^${letters}`, ...(letters!.length === 1 ? [`${base} ${letters}`] : [])] : [id];
}

describe("one number, one article", () => {
  // The neighbours a lost letter or index would turn into each other.
  const ids = ["190", "190a", "190¹", "22", "22¹", "221", "6b", "6b⁵", "65", "477", "477⁷", "477⁷b", "4777", "505²⁹a", "505²⁹", "385", "385¹", "385³", "15zzu", "15zzu¹⁰", "15zzu¹⁰a", "18³c"];
  it("every spelling leads to its own article and no other", () => {
    const keyOf = (number: string) => {
      const ledger = new VerificationLedger();
      ledger.add({ claim: `art. ${number} KK`, kind: "statute", status: "UNVERIFIED", fetchedAt: "2026-12-29T00:00:00Z", toolCallId: "t" } as never);
      return ids.filter((other) => ledger.find(`art. ${other} KK`).length > 0);
    };
    for (const id of ids) for (const written of spellings(id)) {
      expect([written, normalizeArticleId(written)]).toEqual([written, id]);
      expect([written, citedSuperscripts(`Co grozi z art. ${written} § 1 KK?`)]).toEqual([written, `Co grozi z art. ${id} § 1 KK?`]);
      expect([written, keyOf(written)]).toEqual([written, [id]]);
      expect([written, provisionKey(`art. ${written} § 1`)]).toEqual([written, `${id} par 1 `]);
    }
  });
  it("190 and 190a stay apart, a conjunction is not a letter", () => {
    for (const same of ["art. 190 KK i art. 190a KK", "art. 190 a art. 191 KK", "art. 190 a także art. 191", "art. 5 i 6 ustawy", "art. 5 z ustawy"]) expect(citedSuperscripts(same)).toBe(same);
    expect(citedSuperscripts("art. 190 a kodeksu karnego, art. 190 A § 1 KK")).toBe("art. 190a kodeksu karnego, art. 190a § 1 KK");
    expect(quickCitedArticles("art. 190 KK, art. 190a KK, art. 385¹ KC")).toEqual(["190", "190a", "385¹"]);
  });
  it("a ruling is indexed under the article it names", () => {
    const keys = (number: string) => provisionIndexEntries(`Sąd zważył, że zgodnie z art. ${number} § 1 k.c. roszczenie jest zasadne.`).map((entry) => entry.key);
    for (const written of ["385¹", "385[1]", "385 [1]", "385(1)", "385 1", "385^1"]) expect(keys(written)).toEqual(["385¹ par 1 "]);
    expect(keys("190 a")).toEqual(["190a par 1 "]);
    expect(rulingSuperscripts("art. 6(1) TFUE i art. 101(1) TFUE")).toBe("art. 6(1) TFUE i art. 101(1) TFUE");
    expect(flattenedNumber("385¹")).toBe("3851");
    expect(flattenedNumber("22¹")).toBeNull();
    expect(provisionPattern("art. 385¹")!.test("na podstawie art. 3851 k.c.")).toBe(true);
    expect(provisionPattern("art. 385")!.test("na podstawie art. 385¹ k.c.")).toBe(false);
  });
  it("the article of another act and a measure, printed only with a space", () => {
    expect(actText("wydanych na podstawie art. 77 5 § 2\nustawy, art. 237 11a § 1, art. 67 18 , art. 300 118 , a także", undefined, {})).toBe("wydanych na podstawie art. 77⁵ § 2\nustawy, art. 237¹¹a § 1, art. 67¹⁸ , art. 300¹¹⁸ , a także");
    expect(actText("do 1000 m 3 oraz 0,5 m 3 /s; (35 m 2 ) i 15 m 2 ,", undefined, {})).toBe("do 1000 m³ oraz 0,5 m³ /s; (35 m² ) i 15 m² ,");
    for (const same of ["art. 5 3 ) x", "art. 9 1 stycznia", "20 m 40 m\n3 Droga", "art. 5, 6 i 7", "3 m 2) inne"]) expect(actText(same, undefined, {})).toBe(same);
    expect(normalizedWords("do 5 m³ na dobę")).toBe(normalizedWords("do 5 m 3 na dobę"));
  });
  it("an act's heading and references printed only with a space", () => {
    expect(actText("Art. 15g 1 .\nw art. 38 1 oraz art. 5 1", undefined, { "15g¹": "", "38¹": "" })).toBe("Art. 15g¹ .\nw art. 38¹ oraz art. 5 1");
  });
});

describe("a superscript of a read document", () => {
  it("HTML of a ruling, the SN's placed lines, a PDF's raised number", () => {
    expect(documentText("<p>art. 385<sup>1</sup> § 1 k.c. oraz przypis<sup>2)</sup></p>")).toContain("art. 385¹ § 1 k.c.");
    const line = (left: number, top: number, text: string) => `<div class="txt" style="position:absolute; left:${left}px; top:${top}px;">${text}</div>`;
    expect(documentText(snLinesInOrder(`<div class="pg">${line(10, 100, "na podstawie art. 385")}${line(90, 97, "1")}${line(95, 100, "k.c.")}</div>`))).toContain("art. 385¹ k.c.");
    const item = (str: string, x: number, y: number, size: number) => ({ str, width: str.length * size * 0.5, transform: [size, 0, 0, size, x, y], hasEOL: false });
    expect(joinItemsBySpace([item("zgodnie z art. 385", 10, 100, 12), item("1", 130, 104, 7), item("k.c.", 140, 100, 12)])).toBe("zgodnie z art. 385¹ k.c.");
    // A footnote's marker and a number on the line stay what they are.
    expect(joinItemsBySpace([item("ustawy", 10, 100, 12), item("1", 60, 104, 7), item("z dnia", 70, 100, 12)])).toBe("ustawy 1 z dnia");
    expect(joinItemsBySpace([item("art. 385", 10, 100, 12), item("1", 60, 104, 7), item(")", 66, 104, 7)])).toBe("art. 385 1 )");
    expect(joinItemsBySpace([item("art. 385", 10, 100, 12), item("2", 60, 100, 12)])).toBe("art. 385 2");
  });
  it("Word: a superscript run", async () => {
    const run = (text: string, up = false) => `<w:r>${up ? '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>' : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${run("art. 385")}${run("1", true)}${run(" k.c., art. 190a k.k.")}${run("1)", true)}</w:p></w:body></w:document>`;
    const python = `import io,sys,zipfile\nb=io.BytesIO()\nz=zipfile.ZipFile(b,"w")\nz.writestr("word/document.xml",sys.stdin.buffer.read())\nz.close()\nsys.stdout.buffer.write(b.getvalue())`;
    const docx = spawnSync(process.env.LEX_STORAGE_PYTHON ?? "python3", ["-c", python], { input: Buffer.from(xml, "utf8") }).stdout;
    await expect(new LocalOfficeDocumentTextExtractor({ timeoutMs: 10_000 }).extract(docx, DOCX_MEDIA_TYPE)).resolves.toBe("art. 385¹ k.c., art. 190a k.k.1)");
  });
});
