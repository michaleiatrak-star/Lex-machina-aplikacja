import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { validateLegalDocumentAst } from "../src/legal-document-ast.js";
import { LegalDocumentAstGenerator } from "../src/legal-document-ast-generator.js";
import { LocalLegalDocumentRenderer } from "../src/legal-document-renderer.js";
import { LETTER_MARKUP_CONTRACT, draftToLetterMarkup, isLetterMarkup, letterMarkupAst, markupInlines } from "../src/letter-markup.js";
import { SESSION_EXECUTION_INTERNAL, type SessionExecutor } from "../src/session-executor.js";

// A letter in the model's markup made into the document AST by the application, in the
// office's layout (fictitious parties).
const letter = [
  "@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.",
  "@STRONA: Wnioskodawca:",
  "[LMPII:D01:PERSON:0001|NOM]",
  "ul. Polna 1, 30-001 Kraków",
  "",
  "@ADRESAT:",
  "Przykład Finanse S.A.",
  "ul. Leśna 2, 00-001 Warszawa",
  "@DOTYCZY: umowy pożyczki nr 1/2025 z dnia 2 stycznia 2025 r.",
  "@TYTUL: REKLAMACJA",
  "@PODSTAWA: (art. 5 ustawy o rozpatrywaniu reklamacji)",
  "@SEKCJA: I. Żądanie",
  "1. **Żądanie główne:** zwrot kwoty 1 000,00 zł;",
  "2. **Żądanie ewentualne:** korekta harmonogramu.",
  "@SEKCJA: II. Uzasadnienie",
  "Pożyczkodawca pobrał odsetki od kwoty składki od [LMPII:D01:PERSON:0001|GEN].",
  "- pierwsza rata;",
  "- druga rata.",
  "@PODPIS:",
  "",
  "@ZALACZNIKI:",
  "1. umowa pożyczki;",
  "2. harmonogram."
].join("\n");

const options = { documentType: "letter" as const, styleProfile: "lex-office-tnr-v1" as const };

describe("letter markup", () => {
  it("parts become blocks with their roles; labels bold; aliases typed with their case; lists grouped", () => {
    expect(isLetterMarkup(letter)).toBe(true);
    const ast = letterMarkupAst(letter, options);
    const kinds = ast.blocks.map((block) => (block.type === "paragraph" ? `p:${block.role ?? "-"}` : block.type === "heading" ? `h${block.level}` : block.type));
    expect(kinds).toEqual([
      "p:place_date", "p:party", "p:addressee", "p:subject", "h1", "p:basis",
      "h2", "list", "h2", "p:-", "list", "signature", "h2", "list"
    ]);
    const party = ast.blocks[1]!;
    expect(party.type === "paragraph" && party.content[0]).toEqual({ type: "text", text: "Wnioskodawca:", bold: true });
    const addressee = ast.blocks[2]!;
    expect(addressee.type === "paragraph" && addressee.content[0]).toEqual({ type: "text", text: "Przykład Finanse S.A.", bold: true });
    const demands = ast.blocks[7]!;
    expect(demands.type === "list" && demands.ordered && demands.items[0]![0]).toEqual({ type: "text", text: "Żądanie główne:", bold: true });
    const body = ast.blocks[9]!;
    expect(body.type === "paragraph" && body.content.find((node) => node.type === "pii_ref")).toEqual({ type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]", case: "GEN" });
    const signature = ast.blocks[11]!;
    // No signer known: a field to fill in under the signature line.
    expect(signature.type === "signature" && signature.content).toEqual([{ type: "text", text: "……………………………………\n[imię i nazwisko]" }]);
  });

  it("a letter without its title, an unknown marker: errors for the repair round", () => {
    expect(() => letterMarkupAst("@MIEJSCE_DATA: Kraków\nTreść.", options)).toThrow("LETTER_MARKUP_TITLE_MISSING");
    expect(() => letterMarkupAst("@TYTUL: PISMO\n@UWAGI: x\nTreść.", options)).toThrow("LETTER_MARKUP_UNKNOWN_MARKER:UWAGI");
    expect(() => letterMarkupAst("Szanowni Państwo", options)).toThrow("LETTER_MARKUP_MISSING");
    expect(markupInlines("a **b** c")).toEqual([{ type: "text", text: "a " }, { type: "text", text: "b", bold: true }, { type: "text", text: " c" }]);
  });

  it("the generator takes the markup: no JSON, the AST made by the application", async () => {
    let query = "";
    const answer = "@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.\n@TYTUL: WEZWANIE DO ZAPŁATY\nWzywam do zapłaty kwoty 1 000,00 zł.\n@PODPIS:\nJan Przykładowy";
    const generator = new LegalDocumentAstGenerator({
      execute: async (request: { query: string }) => {
        query = request.query;
        return {
          sessionId: "session_test",
          status: "DRAFT_PRESENTABLE",
          provider: "openai",
          model: "test",
          primarySkill: "pisma-proste-v2",
          answer,
          finalization: "PASS",
          blockedReferences: [],
          verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
          evidence: [],
          audit: { result: "PASS", eventCount: 1, closed: true },
          [SESSION_EXECUTION_INTERNAL]: { verificationRecords: [], auditEvents: [] }
        };
      }
    } as unknown as Pick<SessionExecutor, "execute">);
    const result = await generator.generate({
      query: "Wygeneruj pismo.",
      provider: "openai",
      model: "test",
      primarySkill: "pisma-proste-v2",
      mode: "PRAWNIK",
      documentType: "letter",
      styleProfile: "lex-office-tnr-v1",
      aliases: { schemaVersion: 1, entries: [] }
    } as never);
    expect(query).toContain("LETTER MARKUP");
    expect(query).not.toContain("Return ONLY one JSON object");
    expect(result.ast.blocks.map((block) => block.type)).toEqual(["paragraph", "heading", "paragraph", "signature"]);
  });
});

function unzip(data: Uint8Array, part: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-office-"));
  const file = path.join(dir, "package.zip");
  fs.writeFileSync(file, data);
  try {
    return execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode())", file, part], { encoding: "utf8" });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("office letter layout (lex-office-tnr-v1)", () => {
  const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });
  const ast = validateLegalDocumentAst(
    letterMarkupAst(letter.replace(/\[LMPII:D01:PERSON:0001\|(?:NOM|GEN)\]/gu, "Jan Przykładowy"), options),
    []
  ).ast;

  for (const format of ["docx", "odt"] as const) {
    it(`${format}: the file's text equals the render's text`, async () => {
      const rendered = await renderer.render(format, ast);
      const checked = await renderer.validate(format, rendered.data);
      expect(checked.text.replace(/\s+/g, " ").trim()).toBe(rendered.text.replace(/\s+/g, " ").trim());
    });
  }

  it("docx: Times New Roman 12, margins 2.5/2 cm, addressee from 9 cm, bold labels, points 1), centred title", async () => {
    const rendered = await renderer.render("docx", ast);
    const xml = unzip(rendered.data, "word/document.xml");
    const styles = unzip(rendered.data, "word/styles.xml");
    expect(styles).toContain('w:ascii="Times New Roman"');
    expect(styles).not.toContain("Arial");
    expect(xml).toContain('<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417"');
    const paragraphs = xml.split("<w:p>").slice(1);
    expect(paragraphs.find((item) => item.includes("Kraków, dnia"))).toContain('<w:jc w:val="right"/>');
    expect(paragraphs.find((item) => item.includes("Przykład Finanse"))).toContain('<w:ind w:left="5103"/>');
    expect(paragraphs.find((item) => item.includes("Przykład Finanse"))).toMatch(/<w:rPr><w:b\/><\/w:rPr><w:t>Przykład Finanse S\.A\.<\/w:t>/u);
    expect(paragraphs.find((item) => item.includes("Dotyczy:"))).toMatch(/<w:b\/><\/w:rPr><w:t xml:space="preserve">Dotyczy: <\/w:t>/u);
    expect(paragraphs.find((item) => item.includes("REKLAMACJA"))).toContain('<w:jc w:val="center"/>');
    // Points as a Word list (renumbered in Word on edit), numbered "1)" in the office's style.
    expect(xml).toMatch(/<w:numPr><w:ilvl w:val="0"\/><w:numId w:val="\d+"\/><\/w:numPr>/u);
    expect(xml).not.toContain(">1) </w:t>");
    expect(unzip(rendered.data, "word/numbering.xml")).toContain('<w:lvlText w:val="%1)"/>');
    expect(rendered.text).toMatch(/^1\) /mu);
    expect(paragraphs.find((item) => item.includes("(art.\u00a05 ustawy"))).toContain('<w:jc w:val="center"/>');
  });
});

describe("numbered points through a letter", () => {
  const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });
  const markup = [
    "@TYTUL: POZEW",
    "@SEKCJA: III. Uzasadnienie",
    "@PODSEKCJA: 1. Strony",
    "1. Powód zawarł umowę.",
    "2. Pozwany odebrał roboty.",
    "",
    "@PODSEKCJA: 2. Faktury",
    "23. Powód wystawił faktury.",
    "",
    "24. Pozwany nie zapłacił:",
    "1) faktury nr 3,",
    "2) faktury nr 4.",
    "@PODPIS: r.pr. X"
  ].join("\n");
  const ast = validateLegalDocumentAst(letterMarkupAst(markup, options), []).ast;

  it("a list keeps its first number; a number out of sequence starts a new list; 1) under a point with a colon is its sub-point", () => {
    const lists = ast.blocks.filter((block) => block.type === "list") as Array<{ start?: number; items: unknown[]; levels?: number[]; subStyle?: string }>;
    expect(lists.map((list) => [list.start ?? 1, list.items.length])).toEqual([[1, 2], [23, 1], [24, 3]]);
    expect(lists[2]).toMatchObject({ levels: [0, 1, 1], subStyle: "number" });
  });

  it("docx: several lists, each its own Word list from its own number; sub-points a level down, numbered on", async () => {
    const markup = [
      "@TYTUL: POZEW",
      "Wnoszę o:",
      "1. zasądzenie kwoty:",
      "a) 10 000 zł tytułem należności,",
      "b) odsetek ustawowych za opóźnienie:",
      "- od dnia wymagalności,",
      "- do dnia zapłaty;",
      "2. zasądzenie kosztów.",
      "@SEKCJA: I. Uzasadnienie",
      "7. Powód wykonał roboty.",
      "8. Pozwany nie zapłacił.",
      "@PODPIS: r.pr. X",
      "@ZALACZNIKI:",
      "1. odpis pozwu,",
      "2. faktura."
    ].join("\n");
    const nested = validateLegalDocumentAst(letterMarkupAst(markup, options), []).ast;
    const lists = nested.blocks.filter((block) => block.type === "list") as Array<{ start?: number; levels?: number[] }>;
    expect(lists.map((list) => [list.start ?? 1, list.levels ?? null])).toEqual([[1, [0, 1, 1, 2, 2, 0]], [7, null], [1, null]]);
    const docx = await renderer.render("docx", nested);
    const numbering = unzip(docx.data, "word/numbering.xml");
    expect((numbering.match(/<w:num w:numId=/gu) ?? []).length).toBe(3);
    expect(numbering).toContain('<w:startOverride w:val="7"/>');
    expect(numbering).toContain('<w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/>');
    const lines = docx.text.split("\n").map((line) => line.trim()).filter(Boolean);
    const after = (label: string) => lines[lines.indexOf(label) + 1];
    expect(after("1)")).toBe("zasądzenie kwoty:");
    expect(after("a)")).toBe("10 000 zł tytułem należności,");
    expect(after("b)")).toBe("odsetek ustawowych za opóźnienie:");
    expect(after("2)")).toMatch(/^(zasądzenie kosztów\.|faktura\.)$/u);
    expect(after("7)")).toBe("Powód wykonał roboty.");
    expect(lines.filter((line) => line === "\u2013").length).toBe(2);
    const checked = await renderer.validate("docx", docx.data);
    expect(checked.text.replace(/\s+/g, " ").trim()).toBe(docx.text.replace(/\s+/g, " ").trim());
    const odt = unzip((await renderer.render("odt", nested)).data, "content.xml");
    expect(odt).toMatch(/<text:p>zasądzenie kwoty:<\/text:p><text:list><text:list-item><text:p>10\u00a0000\u00a0zł/u);
  });

  it("AST: levels must match the items, start at 0 and go down one at a time", () => {
    const items = [[{ type: "text", text: "a" }], [{ type: "text", text: "b" }]];
    const list = (levels: unknown) => () => validateLegalDocumentAst({ ...ast, blocks: [{ type: "list", ordered: true, items, levels }] }, []);
    expect(list([0, 1])).not.toThrow();
    expect(list([1, 1])).toThrow("AST_LIST_INVALID");
    expect(list([0, 2])).toThrow("AST_LIST_INVALID");
    expect(list([0])).toThrow("AST_LIST_INVALID");
  });

  it("docx and odt number 23 and 24, not 1", async () => {
    const docx = await renderer.render("docx", ast);
    expect(docx.text).toMatch(/23[.)]\s+Powód wystawił faktury/u);
    expect(docx.text).toMatch(/24[.)]\s+Pozwany nie zapłacił/u);
    expect(docx.text).not.toMatch(/\b1[.)]\s+Powód wystawił faktury/u);
    const odt = await renderer.render("odt", ast);
    expect(unzip(odt.data, "content.xml")).toContain('<text:list-item text:start-value="23">');
  });

  it("AST: a start below 1 or not an integer is rejected", () => {
    const bad = (start: unknown) => () => validateLegalDocumentAst({ ...ast, blocks: [{ type: "list", ordered: true, start, items: [[{ type: "text", text: "x" }]] }] }, []);
    expect(bad(0)).toThrow("AST_LIST_INVALID");
    expect(bad(2.5)).toThrow("AST_LIST_INVALID");
    expect(bad(7)).not.toThrow();
  });
});

describe("tables in the markup", () => {
  const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });
  const markup = [
    "@TYTUL: POZEW O ZAPŁATĘ",
    "Na dochodzoną kwotę składają się:",
    "| Lp. | Tytuł | Kwota |",
    "|---|---|---:|",
    "| 1 | należność główna z faktury nr 3/2026 | 10 000,00 zł |",
    "| 2 | odsetki ustawowe za opóźnienie \\| skapitalizowane | 1 250,50 zł |",
    "Razem 11 250,50 zł.",
    "@PODPIS: r.pr. X"
  ].join("\n");
  const ast = validateLegalDocumentAst(letterMarkupAst(markup, options), []).ast;

  it("a table block with its header row; an escaped bar stays in the cell; the text around stays paragraphs", () => {
    const table = ast.blocks.find((block) => block.type === "table") as { headerRows?: number; rows: Array<Array<{ blocks: Array<{ content: Array<{ text: string }> }> }>> };
    expect(table.headerRows).toBe(1);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[2]![1]!.blocks[0]!.content.map((node) => node.text).join("")).toBe("odsetki ustawowe za opóźnienie | skapitalizowane");
    expect(ast.blocks.some((block) => block.type === "paragraph" && JSON.stringify(block).includes("Razem 11 250,50"))).toBe(true);
  });

  it("docx: header repeated on each page and shaded, widths by content summing to the table, amounts on the right; odt: header rows", async () => {
    const docx = await renderer.render("docx", ast);
    const xml = unzip(docx.data, "word/document.xml");
    expect(xml).toContain("<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>");
    expect(xml).toContain('<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>');
    const grid = [...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/gu)].map((match) => Number(match[1]));
    expect(grid).toHaveLength(3);
    expect(grid[1]!).toBeGreaterThan(grid[0]! * 2);
    expect(xml).toContain(`<w:tblW w:w="${grid.reduce((a, b) => a + b, 0)}" w:type="dxa"/>`);
    expect(xml).toMatch(/<w:jc w:val="right"\/><\/w:pPr><w:r><w:t>10\u00a0000,00\u00a0zł<\/w:t>/u);
    const checked = await renderer.validate("docx", docx.data);
    expect(checked.text.replace(/\s+/g, " ").trim()).toBe(docx.text.replace(/\s+/g, " ").trim());
    const odt = unzip((await renderer.render("odt", ast)).data, "content.xml");
    expect(odt).toMatch(/<table:table-header-rows><table:table-row>.*Lp\./u);
  });
});

describe("list of attachments: its own numbering from 1", () => {
  const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });
  const ast = (tail: string) =>
    validateLegalDocumentAst(letterMarkupAst(["@TYTUL: POZEW", "@SEKCJA: III. Uzasadnienie", "71. Powód wezwał pozwanego.", "72. Pozwany nie zapłacił.", tail, ...(tail.includes("@PODPIS") ? [] : ["@PODPIS: r.pr. X"])].join("\n"), options), []).ast;
  const lists = (value: ReturnType<typeof ast>) => value.blocks.filter((block) => block.type === "list") as Array<{ start?: number; items: unknown[] }>;

  it("@ZALACZNIKI with the points' numbers continued and blank lines: one list from 1", async () => {
    const value = ast("@PODPIS: r.pr. X\n@ZALACZNIKI:\n73. Umowa\n\n74. Faktura\n75. Wezwanie");
    expect(lists(value).map((list) => [list.start ?? 1, list.items.length])).toEqual([[71, 2], [1, 3]]);
    const text = (await renderer.render("docx", value)).text;
    expect(text).toMatch(/1[.)]\s+Umowa/u);
    expect(text).toMatch(/3[.)]\s+Wezwanie/u);
    expect(text).not.toMatch(/73[.)]\s+Umowa/u);
  });

  it("a section heading „IV. Załączniki” and a plain line „Załączniki:” open the list too", () => {
    expect(lists(ast("@SEKCJA: IV. Załączniki\n5. Umowa\n6. Faktura")).at(-1)).toMatchObject({ items: [expect.anything(), expect.anything()] });
    expect(lists(ast("@SEKCJA: IV. Załączniki\n5. Umowa\n6. Faktura")).at(-1)?.start).toBeUndefined();
    expect(lists(ast("Załączniki:\n4. Umowa")).at(-1)?.start).toBeUndefined();
  });

  it("a sentence about attachments is not the list; points after another section keep their numbers", () => {
    expect(lists(ast("Załączniki do umowy stanowią jej integralną część.\n73. Pozwany milczał.")).at(-1)?.start).toBe(73);
    expect(lists(ast("@SEKCJA: IV. Załączniki\n1. Umowa\n@SEKCJA: V. Wnioski\n73. Wniosek")).at(-1)?.start).toBe(73);
  });
});

// A stored draft (fictitious parties) as the chat and the pipeline write it.
const draft = [
  "Kraków, dnia 3 marca 2026 r.",
  "",
  "Jan Przykładowy",
  "ul. Polna 1, 30-001 Kraków",
  "",
  "Sąd Rejonowy dla Krakowa-Śródmieścia",
  "ul. Przy Rondzie 7, 31-547 Kraków",
  "",
  "Powód: Jan Przykładowy",
  "Pozwany: Przykład Finanse S.A.",
  "",
  "Sygn. akt I C 100/26",
  "",
  "# WNIOSEK DOWODOWY",
  "",
  "(art. 235 § 1 k.p.c.)",
  "",
  "## I. Wnioski",
  "1. dopuszczenie dowodu z dokumentu: umowy;",
  "2. dopuszczenie dowodu z zeznań świadka.",
  "",
  "## II. Uzasadnienie",
  "Dowody wykażą treść ustaleń stron.",
  "* pierwsza okoliczność;",
  "* druga okoliczność.",
  "",
  "Jan Przykładowy",
  "",
  "Załączniki:",
  "1. umowa;",
  "2. odpis pisma.",
  "",
  "## CZĘŚĆ ROBOCZA",
  "Uwagi dla prawnika: nie do pisma."
].join("\n");

describe("the stored draft without the model", () => {
  it("the draft becomes the markup, its working part cut off", () => {
    const markup = draftToLetterMarkup(draft)!;
    expect(markup).toContain("@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.");
    expect(markup).toContain("@TYTUL: WNIOSEK DOWODOWY");
    expect(markup).toContain("@PODSTAWA: (art. 235 § 1 k.p.c.)");
    expect(markup).toContain("@SEKCJA: I. Wnioski");
    expect(markup).toContain("@ZALACZNIKI:");
    expect(markup).not.toContain("CZĘŚĆ ROBOCZA");
    expect(markup).not.toContain("Uwagi dla prawnika");
    const ast = letterMarkupAst(markup, options);
    const roles = ast.blocks.filter((block) => block.type === "paragraph").map((block) => (block.type === "paragraph" ? block.role : undefined));
    expect(roles).toEqual(expect.arrayContaining(["place_date", "addressee", "party", "subject", "basis"]));
    expect(ast.blocks.some((block) => block.type === "signature")).toBe(true);
    expect(draftToLetterMarkup("Szanowni Państwo, piszę w sprawie.")).toBeNull();
    // The case number stands without "Dotyczy:"; the value in dispute is one line.
    expect(ast.blocks.find((block) => block.type === "paragraph" && block.role === "subject")).toMatchObject({ content: [{ text: "Sygn. akt I C 100/26", bold: true }] });
    expect(draftToLetterMarkup(draft.replace("Sygn. akt I C 100/26", "Wartość przedmiotu sporu: 18 400 zł"))).toContain("@STRONA:\nWartość przedmiotu sporu: 18 400 zł");
    // Section titles written as plain lines, long ones too; a demand numbered with a Roman numeral is none.
    const titles = draftToLetterMarkup(draft.replace("Dowody wykażą treść ustaleń stron.", "Dowody wykażą treść ustaleń stron.\n\nUZASADNIENIE\n\nIV. Odpowiedzialność za wylanie z pomieszczenia jest wyłączona\n\nTreść.\n\nI. oddalenie powództwa w całości;\n\nV. Zdanie zakończone kropką."))!;
    expect(titles).toContain("@SEKCJA: UZASADNIENIE");
    expect(titles).toContain("@SEKCJA: IV. Odpowiedzialność za wylanie z pomieszczenia jest wyłączona");
    expect(titles).not.toContain("@SEKCJA: I. oddalenie");
    expect(titles).not.toContain("@SEKCJA: V. Zdanie");
    // A body line that starts like a working-part heading is text of the letter, not a cut.
    const objection = draftToLetterMarkup(draft.replace("Dowody wykażą treść ustaleń stron.", "Uwagi strony pozwanej są chybione.\nCo dalej wynika z umowy, wykażą dowody."))!;
    expect(objection).toContain("Uwagi strony pozwanej są chybione.");
    expect(objection).toContain("@ZALACZNIKI:");
    expect(draftToLetterMarkup(draft.replace("## CZĘŚĆ ROBOCZA", "**UWAGI DLA PRAWNIKA**"))).not.toContain("nie do pisma");
  });

  it("the generator hands the markup to the session as its answer; a session that does not pass goes to the model", async () => {
    const requests: Array<{ presetAnswer?: string }> = [];
    const session = (answer: string, ok: boolean) => ({
      sessionId: "session_test",
      status: ok ? "DRAFT_PRESENTABLE" : "BLOCKED",
      provider: "openai",
      model: "test",
      primarySkill: "pisma-procesowe-v3",
      answer,
      finalization: ok ? "PASS" : "BLOCK",
      blockedReferences: [],
      verification: { records: 0, verified: 0, supported: 0, unverified: 0 },
      evidence: [],
      audit: { result: ok ? "PASS" : "BLOCK", eventCount: 1, closed: true },
      [SESSION_EXECUTION_INTERNAL]: { verificationRecords: [], auditEvents: [] }
    });
    const request = {
      query: "Wygeneruj pismo.",
      provider: "openai",
      model: "test",
      primarySkill: "pisma-procesowe-v3",
      mode: "PRAWNIK",
      documentType: "pleading",
      styleProfile: "lex-office-tnr-v1",
      aliases: { schemaVersion: 1, entries: [] },
      sourceText: { label: "projekt pisma", text: draft }
    } as never;
    const presetOnly = new LegalDocumentAstGenerator({
      execute: async (r: { presetAnswer?: string }) => {
        requests.push(r);
        return session(r.presetAnswer ?? "", true);
      }
    } as unknown as Pick<SessionExecutor, "execute">);
    const result = await presetOnly.generate(request);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.presetAnswer).toContain("@TYTUL: WNIOSEK DOWODOWY");
    expect(result.ast.blocks.some((block) => block.type === "signature")).toBe(true);

    requests.length = 0;
    const modelAnswer = "@MIEJSCE_DATA: Kraków, dnia 3 marca 2026 r.\n@TYTUL: WNIOSEK DOWODOWY\nTreść.\n@PODPIS:\nJan Przykładowy";
    const fallback = new LegalDocumentAstGenerator({
      execute: async (r: { presetAnswer?: string }) => {
        requests.push(r);
        return r.presetAnswer ? session(r.presetAnswer, false) : session(modelAnswer, true);
      }
    } as unknown as Pick<SessionExecutor, "execute">);
    const second = await fallback.generate(request);
    expect(requests.map((r) => Boolean(r.presetAnswer))).toEqual([true, false]);
    expect(second.ast.blocks.map((block) => block.type)).toEqual(["paragraph", "heading", "paragraph", "signature"]);

    // The pipeline's pleading (render-only) too: no model retelling of the stored text (X P 19/26).
    requests.length = 0;
    const renderOnly = await presetOnly.generate({ ...(request as object), processRenderOnly: { stage: "FINAL" } } as never);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.presetAnswer).toContain("@TYTUL: WNIOSEK DOWODOWY");
    expect(renderOnly.ast.blocks.some((block) => block.type === "signature")).toBe(true);

    // The thread's earlier answers stay out of the file's session (their provisions were checked again); the user's words stay.
    requests.length = 0;
    await presetOnly.generate({ ...(request as object), query: "Użytkownik: Sprawa o zapłatę.\n\nAsystent: Raport: art. 217 KPC.\n\nUżytkownik: Wygeneruj pismo." } as never);
    const query = (requests[0] as { query?: string }).query!;
    expect(query).toContain("Sprawa o zapłatę.");
    expect(query).toContain("Wygeneruj pismo.");
    expect(query).not.toContain("art. 217 KPC");
  });
});

describe("zapisany projekt pisma procesowego bez rundy modelu (X P 19/26)", async () => {
  const { answerDocumentMarkup } = await import("../src/answer-document.js");
  const draft = [
    "⬛ [UZUPEŁNIJ: miejscowość], 22 grudnia 2026 r.",
    "",
    "**Sąd Okręgowy w Krakowie**",
    "**I Wydział Cywilny**",
    "",
    "**Sygn. akt: I C 1/26**",
    "",
    "**Powód:**",
    "Jan Kowalski",
    "",
    "**Pozwani:**",
    "1. Alfa sp. z o.o. w Krakowie",
    "2. Beta S.A. w Warszawie",
    "",
    "Pozwani reprezentowani przez r.pr. Adama Nowaka",
    "",
    "# PISMO PRZYGOTOWAWCZE POWODA",
    "",
    "Podtrzymuję powództwo w całości.",
    "",
    "Wnoszę jak na wstępie.",
    "",
    ".....................................",
    "Jan Kowalski",
    "(podpis)",
    "",
    "**Załączniki:**",
    "1. Odpis z KRS",
    "2. Odpisy pisma i załączników — 2 komplety"
  ].join("\n");

  it("notatka pod stronami i linia do podpisu: znaczniki bez modelu, podpis w bloku podpisu", () => {
    const markup = draftToLetterMarkup(draft);
    expect(markup).not.toBeNull();
    expect(markup).toMatch(/@STRONA: Pozwani:\n1\. Alfa[^\n]*\n2\. Beta[^\n]*\nPozwani reprezentowani przez r\.pr\. Adama Nowaka/u);
    expect(markup).toMatch(/@PODPIS:\nJan Kowalski\n\(podpis\)/u);
    const ast = letterMarkupAst(markup!, { documentType: "pleading", styleProfile: "lex-office-tnr-v1", sourceText: { text: draft } });
    expect(ast.blocks.some((block) => block.type === "signature")).toBe(true);
  });

  it("plik z odpowiedzi w czacie: linia kropek nie odbiera podpisu", () => {
    expect(answerDocumentMarkup(draft)?.markup).toMatch(/@PODPIS:\nJan Kowalski\n\(podpis\)/u);
  });
});

describe("myślnik wcięty pod punktem numerowanym (X P 19/26)", () => {
  it("osobna lista punktowana zamiast przeskoku poziomu 0 → 2; plik przechodzi walidację", () => {
    const markup = [
      "@TYTUL: PISMO PRZYGOTOWAWCZE",
      "7. Swoboda wypowiedzi zawodowej ma ustawowe granice:",
      "   - adwokat korzysta z niej w granicach prawa,",
      "   - radca prawny korzysta z niej w granicach rzeczowej potrzeby.",
      "",
      "8. Następny punkt.",
      "@PODPIS:",
      "Jan Przykładowy"
    ].join("\n");
    const ast = letterMarkupAst(markup, { documentType: "pleading", styleProfile: "lex-office-tnr-v1" });
    expect(() => validateLegalDocumentAst(ast as never, [])).not.toThrow();
    const lists = ast.blocks.filter((block) => block.type === "list") as Array<{ ordered: boolean; start?: number; items: unknown[] }>;
    expect(lists.map((list) => [list.ordered, list.items.length])).toEqual([[true, 1], [false, 2], [true, 1]]);
    expect(lists[2]!.start).toBe(8);
  });

  it("keeps the bold thesis that opens each argument as a bold run of its paragraph", () => {
    const ast = letterMarkupAst(
      ["@TYTUL: ODPOWIEDŹ NA POZEW", "@SEKCJA: III. Brak winy pozwanego", "**1. Szczelna instalacja.** Protokół nie stwierdza wady.", "**2. Zgłoszenie wilgoci.** Pozwany zgłosił ją 2 lutego.", "@PODPIS:", "Jan Przykładowy"].join("\n"),
      { documentType: "pleading", styleProfile: "lex-office-tnr-v1" }
    );
    const text = JSON.stringify(ast.blocks);
    expect(text).toMatch(/"text":"1\. Szczelna instalacja\.","bold":true/u);
    expect(text).toMatch(/"text":"2\. Zgłoszenie wilgoci\.","bold":true/u);
    expect(text).toMatch(/"text":" Pozwany zgłosił ją 2 lutego\."\}/u);
  });
});

describe("PESEL in the sender's lines", () => {
  // A lawyer's remark (2026-12-29): an ordinary letter to an environmental fund asked for a PESEL (art. 63 § 2 KPA: person, address, demand).
  it("is asked for only when a provision or an official form requires it", () => {
    expect(LETTER_MARKUP_CONTRACT).not.toMatch(/PESEL\/NIP/u);
    expect(LETTER_MARKUP_CONTRACT).toMatch(/PESEL only when a provision or an official form requires it/u);
  });
});
