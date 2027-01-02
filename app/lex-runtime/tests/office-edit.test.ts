import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalOfficeEditor, editableMediaType, type EditableDocument, type EditableSheets } from "../src/office-edit.js";

const editor = new LocalOfficeEditor();

const document: EditableDocument = {
  kind: "document",
  blocks: [
    { type: "heading", level: 1, runs: [{ text: "POZEW O ZAPŁATĘ", b: false, i: false, u: false }] },
    {
      type: "paragraph",
      runs: [
        { text: "Powód ", b: false, i: false, u: false },
        { text: "wnosi", b: true, i: false, u: false },
        { text: " o zasądzenie", b: false, i: true, u: true }
      ]
    },
    { type: "list", ordered: true, items: [[{ text: "pierwszy", b: false, i: false, u: false }]] },
    { type: "list", ordered: false, items: [[{ text: "punkt", b: false, i: false, u: false }]] },
    { type: "table", rows: [["Kwota", "1000,00 zł"], ["Odsetki", "ustawowe"]] }
  ]
};

describe("office editor worker", () => {
  it.each(["docx", "odt"] as const)("round-trips a document through %s", async (format) => {
    const bytes = await editor.write(format, document);
    const mediaType = editableMediaType("", `pismo.${format}`)!;
    expect(await editor.read(bytes, mediaType)).toEqual(document);
  });

  it("round-trips sheets through xlsx keeping formulas and identifiers as text", async () => {
    const model: EditableSheets = {
      kind: "sheet",
      truncated: false,
      sheets: [
        { name: "Roszczenia", rows: [["Pozycja", "Kwota"], ["Czynsz", "1200.5"], ["Suma", "=SUM(B2:B2)"]] },
        { name: "Strony", rows: [["PESEL", "00000000000"], ["NIP", "0123456789"]] }
      ]
    };
    const bytes = await editor.write("xlsx", model);
    const read = await editor.read(bytes, editableMediaType("application/octet-stream", "a.xlsx")!);
    expect(read).toMatchObject({ kind: "sheet", truncated: false, sheets: model.sheets });
  });

  it("writes CSV with the requested delimiter and reads it back", async () => {
    const model: EditableSheets = {
      kind: "sheet",
      truncated: false,
      sheets: [{ name: "Arkusz1", rows: [["Imię", "Kwota"], ["Zażółć; gęślą", "10"]] }]
    };
    const bytes = await editor.write("csv", model, ";");
    const read = (await editor.read(bytes, "text/csv")) as EditableSheets;
    expect(read.sheets[0]!.rows).toEqual(model.sheets[0]!.rows);
  });

  it("rejects files that are not what they claim", async () => {
    await expect(editor.read(Buffer.from("not a zip"), editableMediaType("", "a.docx")!)).rejects.toThrow(
      /OFFICE_EDIT_|SPREADSHEET_/
    );
    await expect(editor.read(Buffer.from("x"), "application/msword")).rejects.toThrow(
      "OFFICE_EDIT_MEDIA_TYPE_UNSUPPORTED"
    );
  });

  it("DOCX ze śledzonymi zmianami: autor i data na każdej zmianie, odczyt daje tekst po zmianach", async () => {
    const edited: EditableDocument = {
      kind: "document",
      blocks: [
        { type: "heading", level: 1, runs: [{ text: "POZEW O ZAPŁATĘ", b: false, i: false, u: false }] },
        {
          type: "paragraph",
          runs: [
            { text: "Powód ", b: false, i: false, u: false },
            { text: "wnosi", b: true, i: false, u: false },
            { text: " o zasądzenie 2000 zł", b: false, i: true, u: true }
          ]
        },
        { type: "paragraph", runs: [{ text: "Nowy akapit o kosztach.", b: false, i: false, u: false }] },
        { type: "list", ordered: true, items: [[{ text: "pierwszy", b: false, i: false, u: false }]] },
        { type: "list", ordered: false, items: [[{ text: "punkt", b: false, i: false, u: false }]] },
        { type: "table", rows: [["Kwota", "2000,00 zł"], ["Odsetki", "ustawowe"]] }
      ]
    };
    const bytes = await editor.write("docx", edited, undefined, { baseline: document, author: "Anna <Nowak>", date: "2026-11-03T10:00:00Z" });
    const { inflateRawSync } = await import("node:zlib");
    // word/document.xml from the ZIP (local header: name length at 26, extra at 28, data after).
    const name = Buffer.from("word/document.xml");
    const at = bytes.indexOf(name) - 30;
    const size = bytes.readUInt32LE(at + 18);
    const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    const raw = bytes.subarray(start, start + size);
    const xml = (bytes.readUInt16LE(at + 8) === 8 ? inflateRawSync(raw) : raw).toString("utf8");
    expect(xml).toContain('w:author="Anna &lt;Nowak&gt;" w:date="2026-11-03T10:00:00Z"');
    expect(xml).toContain('<w:t xml:space="preserve">POZEW O ZAPŁATĘ</w:t>');
    expect(xml).toMatch(/<w:ins [^>]*><w:r><w:rPr><w:i\/><w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve"> 2000 zł<\/w:t>/u);
    expect(xml).toMatch(/<w:pPr><w:rPr><w:ins [^>]*\/><\/w:rPr><\/w:pPr>/u);
    expect(xml).toContain("<w:delText xml:space=\"preserve\">1000,00</w:delText>");
    expect(xml).toMatch(/<w:ins [^>]*><w:r><w:t xml:space="preserve">Nowy akapit o kosztach.<\/w:t>/u);
    expect(xml).toContain("<w:tblGrid>");
    // Read back: the text with the changes accepted.
    expect(await editor.read(bytes, editableMediaType("", "a.docx")!)).toEqual(edited);
  });

  it("PDF z modelu dokumentu: polskie litery, wiele stron; arkusz odrzucony", async () => {
    const long: EditableDocument = {
      kind: "document",
      blocks: [
        ...document.blocks,
        ...Array.from({ length: 80 }, (_, i) => ({ type: "paragraph" as const, runs: [{ text: `Akapit ${i + 1}: zażółć gęślą jaźń.`, b: false, i: false, u: false }] }))
      ]
    };
    const python = process.env.LEX_STORAGE_PYTHON ?? "python3";
    const { spawnSync } = await import("node:child_process");
    if (spawnSync(python, ["-c", "import pymupdf"]).status !== 0) return;
    const bytes = await editor.write("pdf", long);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const text = spawnSync(python, ["-c", "import sys, pymupdf; d = pymupdf.open(stream=sys.stdin.buffer.read(), filetype='pdf'); print(d.page_count); print(d[0].get_text())"], { input: bytes }).stdout.toString("utf8");
    expect(Number(text.split("\n")[0])).toBeGreaterThan(1);
    expect(text).toContain("POZEW O ZAPŁATĘ");
    expect(text).toContain("1000,00 zł");
    await expect(editor.write("pdf", { kind: "sheet", truncated: false, sheets: [] })).rejects.toThrow("OFFICE_EDIT_FORMAT_UNSUPPORTED");
  });

  it("resolves editable media types from type or extension", () => {
    expect(editableMediaType("text/csv; charset=utf-8", "a.txt")).toBe("text/csv");
    expect(editableMediaType("application/octet-stream", "Umowa.ODT")).toBe("application/vnd.oasis.opendocument.text");
    expect(editableMediaType("application/pdf", "a.pdf")).toBeNull();
  });
});

describe("an edit in the original DOCX", () => {
  const docx = editableMediaType("", "a.docx")!;
  const fixture = (name: string) => fs.readFileSync(path.join(import.meta.dirname, "fixtures", name));
  const parts = (data: Uint8Array): Record<string, string> =>
    JSON.parse(
      spawnSync(process.env.LEX_STORAGE_PYTHON ?? "python3", ["-X", "utf8", "-c", "import sys,io,zipfile,json; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); print(json.dumps({n: z.read(n).decode('latin-1') for n in z.namelist()}))"], { input: data, maxBuffer: 1 << 26 }).stdout.toString("utf8")
    ) as Record<string, string>;
  const xmlOf = (data: Uint8Array) => Buffer.from(parts(data)["word/document.xml"]!, "latin1").toString("utf8");
  const plain = (text: string) => ({ text, b: false, i: false, u: false });
  const track = (baseline: EditableDocument) => ({ baseline, author: "Anna Testowa", date: "2027-01-02T10:00:00Z" });

  it("keeps every other part of the file: letterhead, footer, styles, pictures", async () => {
    const source = fixture("wzor-kancelaria-wezwanie.docx");
    const model = (await editor.read(source, docx)) as EditableDocument;
    const edited = structuredClone(model);
    edited.blocks.push({ type: "paragraph", runs: [plain("Załącznik: pełnomocnictwo.")] });
    for (const options of [{ source }, { source, track: track(model) }]) {
      const { data, layout } = await editor.render("docx", edited, options);
      expect(layout).toEqual({ kept: true, notes: [] });
      const [before, after] = [parts(source), parts(data)];
      expect(Object.keys(after)).toEqual(Object.keys(before));
      for (const name of Object.keys(before)) if (name !== "word/document.xml") expect(after[name] === before[name], name).toBe(true);
      expect(await editor.read(data, docx)).toEqual(edited);
    }
  });

  it("changes words only: a footnote, a link, another author's changes, a picture and a hidden control stay", async () => {
    const source = fixture("umowa-pola-przypisy-cudze-zmiany.docx");
    const model = (await editor.read(source, docx)) as EditableDocument;
    const edited = structuredClone(model);
    const replaced = (from: string, to: string) => {
      for (const block of edited.blocks)
        if (block.type === "paragraph" || block.type === "heading") for (const run of block.runs) run.text = run.text.replace(from, to);
        else if (block.type === "table") block.rows = block.rows.map((row) => row.map((cell) => cell.replace(from, to)));
    };
    replaced("nie wiąże", "wiąże strony");
    replaced("innego", "drugą stronę");
    replaced("100,00", "250,00");
    replaced("drugi", "drugi poprawiony");
    const { data, layout } = await editor.render("docx", edited, { source, track: track(model) });
    expect(layout).toEqual({ kept: true, notes: [] });
    const xml = xmlOf(data);
    for (const kept of ['<w:footnoteReference w:id="2"/>', '<w:hyperlink r:id="rId9">', "spis niewidoczny", '<w:delText>dawny</w:delText>', 'w:author="Inny"', "<w:tblHeader/>", 'mc:Ignorable="w14"', '<w:headerReference w:type="default" r:id="rId8"/>']) expect(xml).toContain(kept);
    expect(xml.match(/w:author="Anna Testowa"/gu)!.length).toBe(7);
    expect(xml).toContain('<w:delText xml:space="preserve">100,00</w:delText>');
    expect(await editor.read(data, docx)).toEqual(edited);
  });

  it("the index of a provision raised by formatting stays raised; a deleted paragraph leaves its picture", async () => {
    const source = fixture("umowa-pola-przypisy-cudze-zmiany.docx");
    const model = (await editor.read(source, docx)) as EditableDocument;
    const edited = structuredClone(model);
    const text = (block: EditableDocument["blocks"][number]) => (block.type === "paragraph" ? block.runs.map((run) => run.text).join("") : "");
    const provision = edited.blocks.find((block) => text(block).startsWith("Art. 385¹"))!;
    if (provision.type === "paragraph") provision.runs.at(-1)!.text += " oraz umowy";
    edited.blocks = edited.blocks.filter((block) => !text(block).startsWith("Na stronie"));
    const { data, layout } = await editor.render("docx", edited, { source });
    expect(layout!.kept).toBe(true);
    const xml = xmlOf(data);
    expect(xml).toContain('<w:vertAlign w:val="superscript"/></w:rPr><w:t xml:space="preserve">1</w:t>');
    expect(xml).not.toContain("jest opis");
    expect(xml.match(/<w:drawing>/gu)).toHaveLength(1);
  });

  it("warns of a change in a Word field, adds a list the file has no numbering for", async () => {
    const source = fixture("umowa-pola-przypisy-cudze-zmiany.docx");
    const model = (await editor.read(source, docx)) as EditableDocument;
    const edited = structuredClone(model);
    for (const block of edited.blocks) if (block.type === "paragraph") for (const run of block.runs) run.text = run.text.replace("stronie 12", "stronie 15");
    expect((await editor.render("docx", edited, { source, track: track(model) })).layout).toEqual({ kept: true, notes: ["FIELD"] });
    const list: EditableDocument = { kind: "document", blocks: [...model.blocks, { type: "list", ordered: true, items: [[plain("punkt")]] }] };
    const { data, layout } = await editor.render("docx", list, { source });
    expect(layout!.kept).toBe(true);
    expect(await editor.read(data, docx)).toEqual(list);
  });

  it("says when only the simplified file could be written", async () => {
    const written = await editor.write("docx", document);
    const broken = spawnSync(process.env.LEX_STORAGE_PYTHON ?? "python3", ["-c", "import sys,io,zipfile; a=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); o=io.BytesIO(); b=zipfile.ZipFile(o,'w'); [b.writestr(n, a.read(n).replace(b'w:', b'word:').replace(b':w=', b':word=') if n=='word/document.xml' else a.read(n)) for n in a.namelist()]; b.close(); sys.stdout.buffer.write(o.getvalue())"], { input: written }).stdout;
    const { data, layout } = await editor.render("docx", document, { source: broken });
    expect(layout).toEqual({ kept: false, notes: ["SIMPLIFIED:NAMESPACE"] });
    expect(await editor.read(data, docx)).toEqual(document);
  });
});
