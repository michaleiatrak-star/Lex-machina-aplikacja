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
    expect(xml).toContain("<w:r><w:rPr><w:b/></w:rPr><w:t>[LMPII:D01:PERSON:0001|NOM]</w:t></w:r><w:r><w:t xml:space=\"preserve\"> wnosi o zwrot.</w:t>");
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
    expect(xml).toContain("<w:r><w:rPr><w:b/></w:rPr><w:t>Anna Kowalska</w:t></w:r><w:r><w:t xml:space=\"preserve\"> wnosi o zwrot.</w:t>");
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
