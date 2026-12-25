import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { docxLayoutPrompt, docxLayoutXml, modelDocxLayout, type DocxLayoutOutline } from "../src/docx-template-layout.js";
import type { LegalDocumentAst } from "../src/legal-document-ast.js";
import { LocalLegalDocumentRenderer } from "../src/legal-document-renderer.js";
import { readLetterSender, saveLetterSender } from "../src/letter-sender.js";

// The Word file laid out by the model in the firm's template (Settings). Invented data.
const TEMPLATE = fs.readFileSync(path.join(__dirname, "fixtures/wzor-kancelaria-style.docx"));
const text = (value: string) => [{ type: "text" as const, text: value }];
const ast = {
  schemaVersion: "1",
  documentType: "pleading",
  locale: "pl-PL",
  styleProfile: "lex-office-tnr-v1",
  blocks: [
    { type: "paragraph", role: "place_date", content: text("Gniezno, 24 grudnia 2026 r.") },
    { type: "paragraph", role: "addressee", content: text("Sąd Okręgowy w Poznaniu\nWydział Gospodarczy") },
    { type: "paragraph", role: "party", content: [{ type: "text", text: "Powód: " }, { type: "pii_ref", alias: "[LMPII:D01:PERSON:0001]" }] },
    { type: "heading", level: 1, content: text("Pozew o zapłatę") },
    { type: "paragraph", content: text("Wnoszę o zasądzenie kwoty 122 040 zł & odsetek.") },
    { type: "list", ordered: true, start: 3, items: [text("dowód z umowy"), text("dowód z faktury")] },
    { type: "heading", level: 2, content: text("Uzasadnienie") },
    { type: "paragraph", content: text("Kwiatkowska odebrała dzieło 15 maja 2025 r.") },
    { type: "table", headerRows: 1, rows: [[{ blocks: [{ type: "paragraph", content: text("Faktura") }] }, { blocks: [{ type: "paragraph", content: text("Kwota") }] }], [{ blocks: [{ type: "paragraph", content: text("FV 1") }] }, { blocks: [{ type: "paragraph", content: text("122 040 zł") }] }]] },
    { type: "signature", content: text("[podpis]") }
  ]
} as unknown as LegalDocumentAst;

const p = (style: string, unit: string, extra = "", rpr = "") => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${extra}</w:pPr><w:r>${rpr}<w:t>{{${unit}}}</w:t></w:r></w:p>`;
const layout = [p("KancData", "P1"), p("KancAdresat", "P2"), p("KancStrona", "P3"), p("KancTytul", "P4", "<w:keepNext/>", "<w:rPr><w:caps/></w:rPr>"), p("KancTresc", "P5-6"), p("KancSekcja", "P7", "<w:keepNext/>"), p("KancTresc", "P8"), "<w:p><w:r><w:t>{{P9}}</w:t></w:r></w:p>", "<w:p/>", p("KancPodpis", "P10", "<w:keepLines/>")].join("");

function parts(data: Uint8Array): Record<string, string> {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lex-layout-")), "f.docx");
  fs.writeFileSync(file, data);
  const run = spawnSync("python3", ["-c", "import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n: z.read(n).decode('utf-8','replace') for n in z.namelist()}))", file]);
  return JSON.parse(run.stdout.toString("utf8"));
}

describe("plik Word składany przez model według wzoru kancelarii", () => {
  const renderer = new LocalLegalDocumentRenderer({ timeoutMs: 20_000 });

  it("treść dokumentu w stylach wzoru; model nie widzi ani jednego słowa sprawy; dane wstawia aplikacja", async () => {
    const seen: DocxLayoutOutline[] = [];
    const file = await renderer.renderComposed("docx", ast, TEMPLATE, undefined, async (outline) => {
      seen.push(outline);
      return layout;
    });
    expect(file.template).toMatchObject({ applied: true, layout: "model", headers: 1, footers: 1 });
    // What the model read: roles and shapes, the template's styles.
    const prompt = docxLayoutPrompt(seen[0]!);
    for (const word of ["Gniezno", "Poznaniu", "122", "Kwiatkowska", "LMPII", "Zenon", "Wzorcowy", "Łódź", "Testowy", "WZORCOWA"]) expect(prompt).not.toContain(word);
    expect(prompt).toContain('"id":"KancTytul"');
    expect(seen[0]!.units).toHaveLength(10);
    expect(seen[0]!.units[1]).toMatchObject({ n: 2, role: "addressee" });
    // The file: the same words as the application's own layout, in the template's styles.
    const plain = await renderer.render("docx", ast, TEMPLATE);
    const words = (value: string) => value.replace(/\s+/gu, " ").trim();
    expect(words(file.text)).toBe(words(plain.text));
    const zip = parts(file.data);
    expect(zip["word/document.xml"]).toContain('<w:pStyle w:val="KancTytul"/>');
    expect(zip["word/styles.xml"]).toContain('w:styleId="KancTresc"');
    expect(zip["word/styles.xml"]).toContain('w:styleId="FootnoteReference"');
    expect(zip["word/document.xml"]).toContain('<w:numId w:val="9001"/>');
    expect(zip["word/numbering.xml"]).toContain('<w:num w:numId="9001"><w:abstractNumId w:val="9001"/>');
    expect(zip["word/document.xml"]).not.toContain("{{P");
    expect(zip["word/document.xml"]).not.toContain("Zenon");
    const final = await renderer.deanonymize("docx", file.data, new Map([["[LMPII:D01:PERSON:0001]", "Jan Kowalski"]]));
    expect(final.text).toContain("Jan Kowalski");
    expect(parts(final.data)["word/styles.xml"]).toContain('w:styleId="KancTresc"');
  }, 60_000);

  it.each([
    ["część pominięta", layout.replace("{{P8}}", "{{P9}}"), "LAYOUT_ORDER"],
    ["brak końca", layout.slice(0, layout.indexOf("<w:p/>")), "LAYOUT_INCOMPLETE"],
    ["własny tekst", layout.replace("{{P8}}", "Dopisane {{P8}}"), "LAYOUT_TEXT_FORBIDDEN"],
    ["styl spoza wzoru", layout.replace("KancSekcja", "Heading9x"), "LAYOUT_STYLE_UNKNOWN"],
    ["odnośnik", layout.replace("<w:p/>", '<w:hyperlink w:anchor="a"/>'), "LAYOUT_ELEMENT_FORBIDDEN"],
    ["pole", layout.replace("<w:p/>", "<w:p><w:r><w:instrText>INCLUDETEXT</w:instrText></w:r></w:p>"), "LAYOUT_ELEMENT_FORBIDDEN"],
    ["zepsuty XML", layout.replace("</w:pPr>", ""), "LAYOUT_XML_INVALID"]
  ])("%s: odrzucony układ wraca raz z przyczyną, potem układ aplikacji", async (_name, bad, reason) => {
    const compose = vi.fn(async () => bad);
    const file = await renderer.renderComposed("docx", ast, TEMPLATE, undefined, compose);
    expect(compose).toHaveBeenCalledTimes(2);
    expect((compose.mock.calls as unknown as Array<[unknown, { problem: string }]>)[1]![1].problem).toContain(reason);
    expect(file.template).toMatchObject({ applied: true, layoutError: expect.stringContaining(reason) });
    expect(file.template).not.toHaveProperty("layout");
    expect(file.text).toBe((await renderer.render("docx", ast, TEMPLATE)).text);
  }, 60_000);

  it("poprawiony układ po odrzuceniu; model bez odpowiedzi: układ aplikacji; bez ustawienia modelu nikt nie pyta", async () => {
    const answers = ["<w:p/>", layout];
    const repaired = await renderer.renderComposed("docx", ast, TEMPLATE, undefined, async () => answers.shift()!);
    expect(repaired.template).toMatchObject({ layout: "model" });
    const failed = await renderer.renderComposed("docx", ast, TEMPLATE, undefined, async () => { throw new Error("ACCOUNT_LIMIT"); });
    expect(failed.template).toMatchObject({ applied: true, layoutError: "ACCOUNT_LIMIT" });
    expect((await renderer.renderComposed("docx", ast, TEMPLATE)).template).toEqual({ applied: true, headers: 1, footers: 1, images: 0 });
  }, 60_000);

  it("odpowiedź modelu bez otoczki; jedno wywołanie bez narzędzi", async () => {
    expect(docxLayoutXml("Oto układ:\n```xml\n<w:p><w:r><w:t>{{P1}}</w:t></w:r></w:p>\n```")).toBe("<w:p><w:r><w:t>{{P1}}</w:t></w:r></w:p>");
    expect(docxLayoutXml("nie mogę")).toBeNull();
    const stream = vi.fn(async () => ({ fullText: "<w:p/>" }));
    const compose = modelDocxLayout({ stream } as never, { provider: "anthropic", model: "account/anthropic/default" });
    expect(await compose({ documentType: "letter", styles: [], sample: [], units: [] })).toBe("<w:p/>");
    expect((stream.mock.calls as unknown as Array<[string, Record<string, unknown>]>)[0]![1]).not.toHaveProperty("tools");
  });

  it("ustawienie: domyślnie aplikacja, model tylko z wyboru", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lex-sender-"));
    expect(readLetterSender("u1", root).docxComposer).toBe("app");
    expect(saveLetterSender("u1", { name: "Kancelaria" }, root).docxComposer).toBe("app");
    saveLetterSender("u1", { name: "Kancelaria", docxComposer: "model" }, root);
    expect(readLetterSender("u1", root).docxComposer).toBe("model");
    expect(saveLetterSender("u1", { docxComposer: "cokolwiek" }, root).docxComposer).toBe("app");
  });
});
