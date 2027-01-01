import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateLegalDocumentAst, type LegalDocumentAst } from "../src/legal-document-ast.js";
import { LocalLegalDocumentRenderer } from "../src/legal-document-renderer.js";
import { emphasisRuns, letterMarkupAst, markupInlines } from "../src/letter-markup.js";

// Formatting of the generated DOCX/ODT (audit 2026-12-20): emphasis, Markdown left in the body,
// a person's reference in a bold name, XML order, tables within the page, deanonymization.
const options = { documentType: "letter" as const, styleProfile: "lex-office-tnr-v1" as const };
const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });
const aliases = [{ alias: "[LMPII:D01:PERSON:0001]", documentId: "doc_0123456789abcdef01234567", sourceToken: "[PII:PERSON:0001]", kind: "PERSON" }];

function unzip(data: Uint8Array, part: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-fmt-"));
  const file = path.join(dir, "package.zip");
  fs.writeFileSync(file, data);
  try {
    return execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())", file, part], { encoding: "utf8" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const letter = (body: string[]) =>
  ["@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.", "@STRONA: Wnioskodawca:", "[LMPII:D01:PERSON:0001|NOM]", "", "@TYTUL: WNIOSEK", ...body, "@PODPIS:", "Jan Nowak"].join("\n");

describe("emphasis in the text", () => {
  it("reads ***both***, **bold**, *italic*, _italic_ and a backslash; keeps arithmetic and identifiers", () => {
    expect(emphasisRuns("a ***b*** **c** *d* _e_ \\*f g")).toEqual([
      { text: "a " }, { text: "b", bold: true, italic: true }, { text: " " }, { text: "c", bold: true }, { text: " " },
      { text: "d", italic: true }, { text: " " }, { text: "e", italic: true }, { text: " *f g" }
    ]);
    expect(emphasisRuns("5 * 3, art_1_a, Data: ______")).toEqual([{ text: "5 * 3, art_1_a, Data: ______" }]);
    expect(emphasisRuns("**Uwaga: *ważne* zdanie**")).toEqual([
      { text: "Uwaga: ", bold: true }, { text: "ważne", bold: true, italic: true }, { text: " zdanie", bold: true }
    ]);
    // A stray mark the model left is not text.
    expect(emphasisRuns("**Żądanie: zwrot")).toEqual([{ text: "Żądanie: zwrot" }]);
  });

  it("a person's reference in a bold or italic span keeps the emphasis", () => {
    expect(markupInlines("**Pozwany: [LMPII:D01:PERSON:0002|NOM]**")).toEqual([
      { type: "text", text: "Pozwany: ", bold: true },
      { type: "pii_ref", alias: "[LMPII:D01:PERSON:0002]", case: "NOM", bold: true }
    ]);
    expect(markupInlines("wobec *[LMPII:D01:BANK_ACCOUNT:0001]*")).toEqual([
      { type: "text", text: "wobec " },
      { type: "pii_ref", alias: "[LMPII:D01:BANK_ACCOUNT:0001]", italic: true }
    ]);
  });
});

describe("Markdown in the letter's body", () => {
  it("a quotation is a quote block, a heading a section, a rule is dropped, indented items are sub-points", () => {
    const ast = letterMarkupAst(letter([
      "Sąd Najwyższy wskazał:",
      "> *Umowa* jest nieważna.",
      "---",
      "## II. Uzasadnienie",
      "- pierwszy",
      "  - pod pierwszym",
      "- drugi"
    ]), options);
    const types = ast.blocks.map((block) => block.type + (block.type === "heading" ? block.level : ""));
    expect(types).toEqual(["paragraph", "paragraph", "heading1", "paragraph", "quote", "heading2", "list", "signature"]);
    expect(ast.blocks[4]).toEqual({ type: "quote", content: [{ type: "text", text: "Umowa", italic: true }, { type: "text", text: " jest nieważna." }] });
    expect(ast.blocks[6]).toMatchObject({ type: "list", ordered: false, levels: [0, 1, 0] });
    // The name of the party (first line) is bold, also as a reference.
    expect(ast.blocks[1]).toMatchObject({ role: "party", content: expect.arrayContaining([{ type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]", case: "NOM" }]) });
  });

  it("an indented list as a whole is not a list of sub-points", () => {
    const ast = letterMarkupAst(letter(["  1. pierwszy", "  2. drugi"]), options);
    expect(ast.blocks.find((block) => block.type === "list")).toEqual({ type: "list", ordered: true, items: [[{ type: "text", text: "pierwszy" }], [{ type: "text", text: "drugi" }]] });
  });

  it("a table longer than 300 rows continues under its header, no row is lost", () => {
    const rows = Array.from({ length: 650 }, (_, index) => `| ${index + 1} | ${index * 10} zł |`);
    const ast = letterMarkupAst(letter(["| Lp. | Kwota |", "|---|---|", ...rows]), options);
    const tables = ast.blocks.filter((block) => block.type === "table");
    expect(tables).toHaveLength(3);
    const data = tables.flatMap((table) => (table.type === "table" ? table.rows.slice(1) : []));
    expect(data).toHaveLength(650);
    for (const table of tables) expect(table).toMatchObject({ headerRows: 1 });
    expect(() => validateLegalDocumentAst(ast, aliases)).not.toThrow();
  });

  it("columns past the 30th join the last cell", () => {
    const wide = "| " + Array.from({ length: 32 }, (_, index) => `k${index + 1}`).join(" | ") + " |";
    const ast = letterMarkupAst(letter([wide]), options);
    const table = ast.blocks.find((block) => block.type === "table");
    expect(table?.type === "table" && table.rows[0]!.length).toBe(30);
    expect(JSON.stringify(table)).toContain("k30 | k31 | k32");
  });
});

describe("DOCX and ODT", () => {
  const ast: LegalDocumentAst = validateLegalDocumentAst(
    letterMarkupAst(letter([
      "Powód *in fine* oraz ***ważne*** i\tkolumna.",
      "**Wnioskodawca [LMPII:D01:PERSON:0001|NOM]** wnosi o zwrot.",
      "| Pozycja | Kwota |",
      "|---|---|",
      "| Należność | 100 zł |"
    ]), options),
    aliases
  ).ast;

  it("docx: italic and bold-italic runs, a bold person's reference, a tab, table properties in schema order", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    expect(xml).toContain("<w:r><w:rPr><w:i/></w:rPr><w:t>in fine</w:t></w:r>");
    expect(xml).toContain("<w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>ważne</w:t></w:r>");
    expect(xml).toContain("<w:r><w:rPr><w:b/></w:rPr><w:t>[LMPII:D01:PERSON:0001|NOM]</w:t></w:r><w:r><w:t xml:space=\"preserve\"> wnosi o\u00a0zwrot.</w:t>");
    expect(xml).toContain("<w:tab/>");
    expect(xml).not.toContain("\t");
    expect(xml).toMatch(/<w:tblPr><w:tblW [^>]*\/><w:tblBorders>.*?<\/w:tblBorders><w:tblLayout [^>]*\/><w:tblCellMar>/u);
    // The table within this profile's margins (A4 11906 minus 1417 and 1134).
    expect(xml).toContain('<w:tblW w:w="9355" w:type="dxa"/>');
    const settings = unzip(rendered.data, "word/settings.xml");
    expect(settings).toContain('w:name="compatibilityMode"');
    const checked = await renderer.validate("docx", rendered.data);
    expect(checked.text.replace(/\s+/g, " ")).toContain("Powód in fine oraz ważne i kolumna.");
  });

  it("docx passes the OOXML schema check when the validator is installed", async () => {
    const validator = "/mnt/skills/public/docx/scripts/office/validate.py";
    if (!fs.existsSync(validator)) return;
    const rendered = await renderer.render("docx", ast);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-xsd-"));
    try {
      const file = path.join(dir, "letter.docx");
      fs.writeFileSync(file, rendered.data);
      const output = execFileSync("python3", [validator, file], { encoding: "utf8", cwd: path.dirname(validator) });
      expect(output).toMatch(/passed|PASS|valid/iu);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("odt: italic and bold-italic spans, a tab as text:tab", async () => {
    const rendered = await renderer.render("odt", ast);
    const xml = unzip(rendered.data, "content.xml");
    expect(xml).toContain('<text:span text:style-name="T_italic">in fine</text:span>');
    expect(xml).toContain('<text:span text:style-name="T_bold_italic">ważne</text:span>');
    expect(xml).toContain("<text:tab/>");
    expect(xml).toContain('style:name="T_italic"');
  });

  it("deanonymization keeps the w: prefixes and the emphasis, and fills the header too", async () => {
    const rendered = await renderer.render("docx", ast);
    const restored = await renderer.deanonymize("docx", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Anna Kowalska"], ["[LMPII:D01:PERSON:0001|NOM]", "Anna Kowalska"]]));
    const xml = unzip(restored.data, "word/document.xml");
    expect(xml).not.toContain("ns0:");
    expect(xml).toContain("<w:r><w:rPr><w:b/></w:rPr><w:t>Anna Kowalska</w:t></w:r><w:r><w:t xml:space=\"preserve\"> wnosi o\u00a0zwrot.</w:t>");
    expect(xml).not.toContain("LMPII");
  });
});

describe("an analysis answer as a file", () => {
  it("keeps a table, a quotation and a sub-point", async () => {
    const { answerReportMarkup } = await import("../src/answer-document.js");
    const answer = [
      "# Analiza roszczenia",
      "",
      "Roszczenie o zapłatę jest zasadne w świetle orzecznictwa i umowy stron, co wynika z poniższego zestawienia kwot oraz stanowiska Sądu Najwyższego.",
      "",
      "| Pozycja | Kwota |",
      "|:--|--:|",
      "| Należność | 1 000 zł |",
      "",
      "> Umowa wiąże strony od dnia jej zawarcia.",
      "",
      "- przesłanki:",
      "  - wymagalność",
      "- termin"
    ].join("\n");
    const markup = answerReportMarkup(answer)!;
    expect(markup).toContain("| Pozycja | Kwota |\n|---|---|\n| Należność | 1 000 zł |");
    expect(markup).toContain("> Umowa wiąże strony od dnia jej zawarcia.");
    const ast = letterMarkupAst(markup, { documentType: "memo" as never, styleProfile: "lex-classic-clean-v1" });
    expect(ast.blocks.some((block) => block.type === "table" && block.headerRows === 1)).toBe(true);
    expect(ast.blocks.some((block) => block.type === "quote")).toBe(true);
    expect(ast.blocks.find((block) => block.type === "list")).toMatchObject({ levels: [0, 1, 0] });
  });
});

describe("footnotes and Polish typesetting", () => {
  const markup = letter([
    "Pogląd ten podziela Sąd Najwyższy[^1], a także doktryna[^2].",
    "Zasądzenie kwoty 1 000 000,00 zł na podstawie art. 5 ust. 2 k.c. w dniu 13 października 2026 r.",
    "[^1]: Wyrok SN z 1 marca 2024 r., *II CSK 1/24*.",
    "[^2]: Por. stanowisko [LMPII:D01:PERSON:0001|GEN]."
  ]);
  const ast = validateLegalDocumentAst(letterMarkupAst(markup, options), aliases).ast;

  it("the markup's [^n] is a footnote node with its content; the definition lines are no paragraphs", () => {
    const paragraph = ast.blocks.find((block) => block.type === "paragraph" && JSON.stringify(block).includes("Pogląd"));
    expect(paragraph).toEqual({
      type: "paragraph",
      content: [
        { type: "text", text: "Pogląd ten podziela Sąd Najwyższy" },
        { type: "footnote", content: [{ type: "text", text: "Wyrok SN z 1 marca 2024 r., " }, { type: "text", text: "II CSK 1/24", italic: true }, { type: "text", text: "." }] },
        { type: "text", text: ", a także doktryna" },
        { type: "footnote", content: [{ type: "text", text: "Por. stanowisko " }, { type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]", case: "GEN" }, { type: "text", text: "." }] },
        { type: "text", text: "." }
      ]
    });
    expect(JSON.stringify(ast)).not.toContain("[^1]");
  });

  it("a footnote inside a footnote is refused", () => {
    expect(() => validateLegalDocumentAst({ ...ast, blocks: [{ type: "paragraph", content: [{ type: "footnote", content: [{ type: "footnote", content: [{ type: "text", text: "x" }] }] }] }] }, aliases)).toThrow("AST_FOOTNOTE_INVALID");
  });

  it("docx: footnotes part, references, separators; non-breaking spaces in the file, ordinary ones in its text", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    expect(xml).toContain('<w:footnoteReference w:id="1"/>');
    expect(xml).toContain('<w:footnoteReference w:id="2"/>');
    const notes = unzip(rendered.data, "word/footnotes.xml");
    expect(notes).toContain('w:type="separator" w:id="-1"');
    expect(notes).toContain("<w:rPr><w:i/></w:rPr><w:t>II CSK 1/24</w:t>");
    expect(unzip(rendered.data, "[Content_Types].xml")).toContain("/word/footnotes.xml");
    expect(unzip(rendered.data, "word/_rels/document.xml.rels")).toContain('Target="footnotes.xml"');
    expect(unzip(rendered.data, "word/settings.xml")).toContain("<w:footnotePr>");
    expect(xml).toContain("1\u00a0000\u00a0000,00\u00a0zł");
    expect(xml).toContain("art.\u00a05 ust.\u00a02");
    expect(xml).toContain("13\u00a0października 2026\u00a0r.");
    const checked = await renderer.validate("docx", rendered.data);
    expect(checked.text).not.toContain("\u00a0");
    expect(checked.text).toContain("1 000 000,00 zł");
    expect(checked.text).toMatch(/\n1 Wyrok SN z 1 marca 2024 r., II CSK 1\/24\.\n2 Por\. stanowisko \[LMPII:D01:PERSON:0001\|GEN\]\./u);
    expect(checked.text.replace(/\s+/g, " ")).toBe(rendered.text.replace(/\s+/g, " "));
  });

  it("docx with footnotes passes the OOXML schema check when the validator is installed", async () => {
    const validator = "/mnt/skills/public/docx/scripts/office/validate.py";
    if (!fs.existsSync(validator)) return;
    const rendered = await renderer.render("docx", ast);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-xsd-"));
    try {
      const file = path.join(dir, "notes.docx");
      fs.writeFileSync(file, rendered.data);
      expect(execFileSync("python3", [validator, file], { encoding: "utf8", cwd: path.dirname(validator) })).toMatch(/PASSED/u);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("docx deanonymization fills a person's reference inside a footnote", async () => {
    const rendered = await renderer.render("docx", ast);
    const restored = await renderer.deanonymize("docx", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Anny Kowalskiej"], ["[LMPII:D01:PERSON:0001|GEN]", "Anny Kowalskiej"], ["[LMPII:D01:PERSON:0001|NOM]", "Anna Kowalska"]]));
    expect(unzip(restored.data, "word/footnotes.xml")).toContain("Anny Kowalskiej");
    expect(restored.text).not.toContain("LMPII");
  });

  it("odt: footnotes as text:note, the same text as the docx", async () => {
    const rendered = await renderer.render("odt", ast);
    const xml = unzip(rendered.data, "content.xml");
    expect(xml).toContain('<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation>');
    expect(xml).toContain('<text:note text:id="ftn2"');
    const checked = await renderer.validate("odt", rendered.data);
    expect(checked.text).toMatch(/\n1 Wyrok SN z 1 marca 2024 r., II CSK 1\/24\.\n2 Por\. stanowisko/u);
    expect(checked.text).not.toContain("\u00a0");
  });

  it("the plain text has the footnotes after the document (the checks read citations there too)", async () => {
    const { legalDocumentPlainText } = await import("../src/legal-document-ast.js");
    const text = legalDocumentPlainText(ast);
    expect(text).toContain("Pogląd ten podziela Sąd Najwyższy1, a także doktryna2.");
    expect(text).toMatch(/\n1 Wyrok SN z 1 marca 2024 r\., II CSK 1\/24\.\n2 Por\. stanowisko \[LMPII:D01:PERSON:0001\|GEN\]\.$/u);
  });
});

describe("table of contents", () => {
  const ast = validateLegalDocumentAst(
    letterMarkupAst(["@TYTUL: OPINIA PRAWNA", "@SPIS_TRESCI", "@SEKCJA: I. Stan faktyczny", "Treść pierwsza.", "@PODSEKCJA: 1. Umowa", "Treść druga.", "@SEKCJA: II. Wnioski", "Treść trzecia."].join("\n"), options),
    []
  ).ast;

  it("@SPIS_TRESCI is a toc block", () => {
    expect(ast.blocks[1]).toEqual({ type: "toc" });
  });

  it("docx: a TOC field over levels 2-3 with the sections as its result", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    expect(xml).toContain('<w:fldChar w:fldCharType="begin" w:dirty="true"/>');
    expect(xml).toContain('TOC \\o "2-3" \\h \\z \\u');
    expect(xml).toMatch(/<w:pStyle w:val="TOC2"\/><\/w:pPr><w:r><w:fldChar[^]*?<w:t>I\.\u00a0Stan faktyczny<\/w:t>/u);
    expect(xml).toMatch(/<w:pStyle w:val="TOC3"\/><\/w:pPr><w:r><w:t>1\. Umowa<\/w:t><\/w:r><\/w:p>/u);
    expect(xml).toMatch(/<w:t>II\. Wnioski<\/w:t><\/w:r><w:r><w:fldChar w:fldCharType="end"\/>/u);
    expect(unzip(rendered.data, "word/styles.xml")).toContain('w:styleId="TOC2"');
    const validator = "/mnt/skills/public/docx/scripts/office/validate.py";
    if (fs.existsSync(validator)) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-xsd-"));
      try {
        const file = path.join(dir, "toc.docx");
        fs.writeFileSync(file, rendered.data);
        expect(execFileSync("python3", [validator, file], { encoding: "utf8", cwd: path.dirname(validator) })).toMatch(/PASSED/u);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("odt: a table of contents index with the sections", async () => {
    const rendered = await renderer.render("odt", ast);
    const xml = unzip(rendered.data, "content.xml");
    expect(xml).toContain('<text:table-of-content text:name="Spis treści">');
    expect(xml).toContain('<text:p text:style-name="Contents_20_3">1. Umowa</text:p>');
    const checked = await renderer.validate("odt", rendered.data);
    expect(checked.text.replace(/\s+/g, " ")).toBe(rendered.text.replace(/\s+/g, " "));
  });
});

describe("fields to fill in", () => {
  const ast = validateLegalDocumentAst(
    letterMarkupAst(letter([
      "Wnoszę o zapłatę kwoty [Kwota] zł na rachunek [Numer rachunku] do dnia [data].",
      "Pozwany pisał: „nie zapłacę [...] w terminie [sic]” [UZUPEŁNIJ: data pisma].",
      "Art. 5 k.c. [VER: https://eli.gov.pl/, 2026-09-15] stosuje się [NIEWERYFIKOWANE].",
      "| Faktura | Kwota |", "|---|---|", "| [Numer faktury] | 1 000 zł |"
    ]).replace("Kraków, dnia 3 marca 2026 r.", "[Miejscowość], dnia [data]"), options),
    aliases
  ).ast;
  const fields = ["[Miejscowość]", "[data]", "[Kwota]", "[Numer rachunku]", "[UZUPEŁNIJ: data pisma]", "[Numer faktury]"];

  it("docx: each field highlighted in yellow in its own run; the text, aliases and editorial marks unchanged", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    const highlighted = [...xml.matchAll(/<w:r><w:rPr>(?:(?!<\/w:rPr>).)*<w:highlight w:val="yellow"\/>(?:(?!<\/w:rPr>).)*<\/w:rPr><w:t[^>]*>([^<]*)<\/w:t><\/w:r>/gu)].map((m) => m[1]!.replace(/\u00a0/gu, " "));
    expect(new Set(highlighted)).toEqual(new Set(fields));
    expect(highlighted.filter((field) => field === "[data]")).toHaveLength(2);
    expect(xml).not.toMatch(/<w:highlight[^>]*\/>(?:(?!<\/w:r>).)*(?:\[\.\.\.\]|\[sic\]|LMPII|\[VER|\[NIEWER)/u);
    expect(rendered.text.replace(/\s+/gu, " ")).toContain("kwoty [Kwota] zł");
    const checked = await renderer.validate("docx", rendered.data);
    expect(checked.text.replace(/\s+/g, " ").trim()).toBe(rendered.text.replace(/\s+/g, " ").trim());
  });

  it("docx: the highlight keeps the schema order of run properties", async () => {
    const xml = unzip((await renderer.render("docx", validateLegalDocumentAst(letterMarkupAst(letter(["**Kwota: [Kwota]** oraz *[data]*"]), options), aliases).ast)).data, "word/document.xml");
    expect(xml).toMatch(/<w:rPr><w:b\/><w:highlight w:val="yellow"\/><\/w:rPr><w:t>\[Kwota\]<\/w:t>/u);
    expect(xml).toMatch(/<w:rPr><w:i\/><w:highlight w:val="yellow"\/><\/w:rPr><w:t>\[data\]<\/w:t>/u);
  });

  it("odt: each field in a span with a yellow background", async () => {
    const rendered = await renderer.render("odt", ast);
    const xml = unzip(rendered.data, "content.xml");
    expect(xml).toContain('<style:style style:name="T_fill" style:family="text"><style:text-properties fo:background-color="#ffff00"/>');
    const spans = [...xml.matchAll(/<text:span text:style-name="T_fill">([^<]*)<\/text:span>/gu)].map((m) => m[1]!.replace(/\u00a0/gu, " "));
    expect(new Set(spans)).toEqual(new Set(fields));
    expect(rendered.text).toContain("kwoty [Kwota] zł");
  });

  it("the completeness warning lists the same fields, not editorial marks", async () => {
    const { documentCompletenessWarnings } = await import("../src/document-completeness.js");
    const warning = documentCompletenessWarnings(ast, (await renderer.render("docx", ast)).text).find((item) => item.startsWith("pola do uzupełnienia"))!;
    for (const field of fields) expect(warning).toContain(field);
    expect(warning).not.toContain("[...]");
    expect(warning).not.toContain("[sic]");
    expect(warning).not.toMatch(/\[(?:VER|NIEWERYFIKOWANE)/u);
  });
});

describe("tracked changes and comments", () => {
  const body = [
    "Kara umowna wynosi {~~10%~>5%~~} wynagrodzenia{++ netto++}.",
    "Strony wyłączają {--odpowiedzialność za utracone korzyści oraz--} odsetki.",
    "{==Wykonawca [LMPII:D01:PERSON:0001|NOM]==}{>>Sprawdzić *pełnomocnictwo* i KRS.<<} podpisze aneks.{>>Uzgodnić termin.<<}"
  ];
  const ast = validateLegalDocumentAst(letterMarkupAst(letter(body), options), aliases).ast;

  it("the markup gives revision and comment nodes; the plain text reads as accepted, then deletions and comments", async () => {
    const { legalDocumentPlainText } = await import("../src/legal-document-ast.js");
    const text = legalDocumentPlainText(ast);
    expect(text).toContain("Kara umowna wynosi 5% wynagrodzenia netto.");
    expect(text).toContain("Strony wyłączają  odsetki.");
    expect(text).toMatch(/\nUsunięto: 10%\nUsunięto: odpowiedzialność za utracone korzyści oraz\nKomentarz: Sprawdzić pełnomocnictwo i KRS\.\nKomentarz: Uzgodnić termin\.$/u);
    const { acceptCriticMarkup } = await import("../src/letter-markup.js");
    expect(acceptCriticMarkup(body[0]!)).toBe("Kara umowna wynosi 5% wynagrodzenia netto.");
  });

  it("docx: w:ins and w:del with author and date, comments in word/comments.xml, valid package", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    expect(xml).toMatch(/<w:del w:id="1000" w:author="Lex Machina" w:date="\d{4}-\d\d-\d\dT00:00:00Z"><w:r><w:delText>10%<\/w:delText><\/w:r><\/w:del><w:ins w:id="1001" [^>]*><w:r><w:t>5%<\/w:t><\/w:r><\/w:ins>/u);
    expect(xml).toMatch(/<w:ins w:id="1002" [^>]*><w:r><w:t xml:space="preserve"> netto<\/w:t><\/w:r><\/w:ins>/u);
    expect(xml).toMatch(/<w:commentRangeStart w:id="0"\/>.*?\[LMPII:D01:PERSON:0001\|NOM\].*?<w:commentRangeEnd w:id="0"\/><w:r><w:rPr><w:rStyle w:val="CommentReference"\/><\/w:rPr><w:commentReference w:id="0"\/><\/w:r>/u);
    const comments = unzip(rendered.data, "word/comments.xml");
    expect(comments).toMatch(/<w:comment w:id="0" w:author="Lex Machina" w:date="[^"]+" w:initials="LM">.*<w:annotationRef\/>.*Sprawdzić.*<w:i\/>.*pełnomocnictwo/u);
    expect(comments).toContain('<w:comment w:id="1"');
    expect(unzip(rendered.data, "[Content_Types].xml")).toContain('PartName="/word/comments.xml"');
    expect(unzip(rendered.data, "word/_rels/document.xml.rels")).toContain('Target="comments.xml"');
    const checked = await renderer.validate("docx", rendered.data);
    expect(checked.text.replace(/\s+/g, " ").trim()).toBe(rendered.text.replace(/\s+/g, " ").trim());
    expect(checked.text).toMatch(/Usunięto: 10%\nUsunięto: odpowiedzialność za utracone korzyści oraz\nKomentarz: Sprawdzić pełnomocnictwo i KRS\.\nKomentarz: Uzgodnić termin\.$/u);
  });

  it("docx: aliases are restored in deleted text and in comments", async () => {
    const withAlias = validateLegalDocumentAst(letterMarkupAst(letter(["Pełnomocnik {--[LMPII:D01:PERSON:0001|NOM]--} wnosi.{>>Czy [LMPII:D01:PERSON:0001|NOM] podpisał?<<}"]), options), aliases).ast;
    const rendered = await renderer.render("docx", withAlias);
    const final = await renderer.deanonymize("docx", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Jan Testowy"]]));
    expect(unzip(final.data, "word/document.xml")).toMatch(/<w:delText>Jan Testowy<\/w:delText>/u);
    expect(unzip(final.data, "word/comments.xml")).toContain("Jan Testowy");
    expect(final.text).not.toContain("LMPII");
  });

  it("odt: tracked changes and annotations; the text the same as the docx's", async () => {
    const rendered = await renderer.render("odt", ast);
    const xml = unzip(rendered.data, "content.xml");
    expect(xml).toMatch(/<text:tracked-changes text:track-changes="false"><text:changed-region xml:id="ct1" text:id="ct1"><text:deletion><office:change-info><dc:creator>Lex Machina<\/dc:creator><dc:date>[^<]+<\/dc:date><\/office:change-info><text:p>10%<\/text:p><\/text:deletion><\/text:changed-region>/u);
    expect(xml).toContain('<text:change text:change-id="ct1"/><text:change-start text:change-id="ct2"/><text:span>5%</text:span><text:change-end text:change-id="ct2"/>');
    expect(xml).toMatch(/<office:annotation office:name="an1"><dc:creator>Lex Machina<\/dc:creator>.*?<\/office:annotation>.*?<office:annotation-end office:name="an1"\/>/u);
    const docx = await renderer.render("docx", ast);
    // The DOCX text joins runs with line breaks; the words are the same.
    const flat = (value: string) => value.replace(/\s+/g, "");
    expect(flat(rendered.text)).toBe(flat(docx.text));
    const final = await renderer.deanonymize("odt", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Jan Testowy"]]));
    expect(final.text).toContain("Jan Testowy");
  });

  it("docx: a whole new or struck paragraph has its paragraph mark tracked too", async () => {
    const whole = validateLegalDocumentAst(letterMarkupAst(letter(["Pierwszy ustęp.", "{++2. Nowy ustęp dodany w całości.++}", "{--3. Ustęp do skreślenia.--}"]), options), aliases).ast;
    const xml = unzip((await renderer.render("docx", whole)).data, "word/document.xml");
    expect(xml).toMatch(/<w:pPr>(?:(?!<\/w:pPr>).)*<w:rPr><w:ins w:id="\d+" w:author="Lex Machina" w:date="[^"]+"\/><\/w:rPr><\/w:pPr><w:ins /u);
    expect(xml).toMatch(/<w:pPr>(?:(?!<\/w:pPr>).)*<w:rPr><w:del w:id="\d+" w:author="Lex Machina" w:date="[^"]+"\/><\/w:rPr><\/w:pPr><w:del /u);
    expect(xml).not.toMatch(/<w:pPr>(?:(?!<\/w:pPr>).)*<w:rPr><w:(?:ins|del) [^>]*\/><\/w:rPr><\/w:pPr><w:r><w:t>Pierwszy/u);
  });

  it("the file check reads the draft's edits as accepted", async () => {
    const { astLines, compareFileWithDraft, draftLines } = await import("../src/file-consistency.js");
    const draft = letter(["Kwota {~~10 000 zł~>12 000 zł~~} płatna do 31 marca 2026 r.{>>Termin z aneksu z 1 lutego 2026 r.<<}"]);
    const fileAst = validateLegalDocumentAst(letterMarkupAst(draft, options), aliases).ast;
    expect(compareFileWithDraft(draftLines(draft), astLines(fileAst))).toEqual([]);
  });
});

describe("graphic signature or stamp", () => {
  // A 4x1 PNG: the picture keeps its proportions within 6 x 1.8 cm.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAYAAAD5PA/NAAAADklEQVR4nGNgYGD4j4wBG/UD/YCh7aAAAAAASUVORK5CYII=", "base64");
  const signatureImage = { data: png, type: "png" as const };
  const make = (documentType: "letter" | "pleading") =>
    validateLegalDocumentAst(letterMarkupAst(letter(["Treść pisma."]), { ...options, documentType }), aliases).ast;

  it("docx: a letter shows the image above the signature line; the package is valid", async () => {
    const rendered = await renderer.render("docx", make("letter"), undefined, { signatureImage });
    const xml = unzip(rendered.data, "word/document.xml");
    expect(xml).toMatch(/<wp:extent cx="2160000" cy="540000"\/><wp:docPr id="901" name="Podpis"\/>.*<a:blip r:embed="rIdSignature"\/>.*<\/w:drawing><\/w:r><\/w:p><w:p><w:pPr><w:keepLines\/><w:spacing w:before="0"\/><w:jc w:val="right"\/><\/w:pPr>/u);
    expect(unzip(rendered.data, "word/_rels/document.xml.rels")).toContain('Id="rIdSignature" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/lex_t998.png"');
    expect(unzip(rendered.data, "[Content_Types].xml")).toContain('<Default Extension="png" ContentType="image/png"/>');
    const checked = await renderer.validate("docx", rendered.data);
    expect(checked.text).toContain("Jan Nowak");
    const final = await renderer.deanonymize("docx", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Jan Testowy"]]));
    expect(final.text).toContain("Jan Testowy");
  });

  it("a pleading keeps the signature line only (signed by hand or electronically)", async () => {
    const rendered = await renderer.render("docx", make("pleading"), undefined, { signatureImage });
    expect(unzip(rendered.data, "word/document.xml")).not.toContain("rIdSignature");
    const odt = await renderer.render("odt", make("pleading"), undefined, { signatureImage });
    expect(unzip(odt.data, "content.xml")).not.toContain("draw:frame");
  });

  it("odt: a letter shows the image in a frame; the picture is in the package and its manifest", async () => {
    const rendered = await renderer.render("odt", make("letter"), undefined, { signatureImage });
    expect(unzip(rendered.data, "content.xml")).toContain('<draw:frame draw:name="Podpis" text:anchor-type="as-char" svg:width="6.00cm" svg:height="1.50cm"><draw:image xlink:href="Pictures/lex_signature.png"');
    expect(unzip(rendered.data, "META-INF/manifest.xml")).toContain('manifest:full-path="Pictures/lex_signature.png" manifest:media-type="image/png"');
    const final = await renderer.deanonymize("odt", rendered.data, new Map([["[LMPII:D01:PERSON:0001]", "Jan Testowy"]]));
    expect(final.text).toContain("Jan Testowy");
  });
});

describe("nesting the file cannot show", () => {
  it("an edit or a comment inside a footnote reads as accepted text; the file is made", async () => {
    const ast = validateLegalDocumentAst(
      letterMarkupAst(letter(["Teza[^1] pisma.", "[^1]: Wyrok SN {--z 2023 r.--}{++z 2024 r.++}{>>sprawdzić<<}."]), options),
      aliases
    ).ast;
    const { legalDocumentPlainText } = await import("../src/legal-document-ast.js");
    expect(legalDocumentPlainText(ast)).toMatch(/\n1 Wyrok SN z 2024 r\.\.?$/u);
    const rendered = await renderer.render("docx", ast);
    expect(unzip(rendered.data, "word/footnotes.xml")).toMatch(/z\u00a02024\u00a0r\./u);
    expect(unzip(rendered.data, "word/footnotes.xml")).not.toContain("2023");
  });
});

describe("the signatures of a contract", () => {
  it("stay together and on the page of the last point they sign", async () => {
    const contract = validateLegalDocumentAst(letterMarkupAst(["@TYTUL: UMOWA", "", "## § 1. Przedmiot", "1. Pierwszy.", "2. Ostatni ustęp.", "", "Zamawiający: ………………………………", "", "Wykonawca: ………………………………"].join("\n"), { documentType: "contract", styleProfile: "lex-classic-clean-v1" }), []).ast;
    const xml = unzip((await renderer.render("docx", contract)).data, "word/document.xml");
    const kept = (text: string) => xml.split("<w:p>").find((paragraph) => paragraph.includes(text))!.includes("<w:keepNext/>");
    expect(["Pierwszy.", "Ostatni ustęp.", "Zamawiający:", "Wykonawca:"].map(kept)).toEqual([false, true, true, false]);
    expect(xml).toMatch(/<w:pPr>(?:<w:pStyle [^>]*\/>)?<w:keepNext\/><w:numPr>/u);
  });
});

describe("a sentence that ends a point after its sub-points", () => {
  const made = (lines: string[]) =>
    validateLegalDocumentAst(letterMarkupAst(["@TYTUL: UMOWA", "", "## § 6. Prawa", ...lines].join("\n"), { documentType: "contract", styleProfile: "lex-classic-clean-v1" }), []).ast;

  it("stands under the point's text when the numbers go on after it, in Word and ODT", async () => {
    const contract = made(["1. Wykonawca wydaje:", "   1) kod;", "   2) dokumentację.", "", "Zdanie końcowe ustępu.", "", "2. Kolejny ustęp."]);
    const xml = unzip((await renderer.render("docx", contract)).data, "word/document.xml");
    expect(xml.split("<w:p>").find((paragraph) => paragraph.includes("Zdanie końcowe"))).toContain('<w:ind w:left="720"/>');
    const odt = unzip((await renderer.render("odt", contract)).data, "content.xml");
    expect(odt).toContain('<text:p text:style-name="P_point">Zdanie końcowe');
  });

  it("stays at the margin when no number follows or the point has no sub-points", async () => {
    for (const lines of [["1. Wykonawca wydaje:", "   1) kod;", "   2) dokumentację.", "", "Zdanie osobne."], ["1. Ustęp.", "", "Zdanie osobne.", "", "2. Kolejny ustęp."]]) {
      const xml = unzip((await renderer.render("docx", made(lines))).data, "word/document.xml");
      expect(xml.split("<w:p>").find((paragraph) => paragraph.includes("Zdanie osobne"))).not.toContain("<w:ind");
    }
  });
});
