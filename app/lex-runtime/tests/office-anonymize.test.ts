import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { anonymizeOffice, OFFICE_ANONYMIZED_TYPES, officeAnonymizedKind } from "../src/docx-anonymize.js";

const PYTHON = process.env.LEX_STORAGE_PYTHON ?? "python3";
const available = spawnSync(PYTHON, ["-c", "import zipfile"]).status === 0;

// An ODT as LibreOffice writes it (mimetype first and stored, a name split between spans, an
// annotation with its author, metadata) and an XLSX (shared strings, a number cell, a comment author).
const BUILD = String.raw`
import sys, zipfile, base64
kind = sys.argv[1]
split = sys.argv[2] == "split"
out = __import__("io").BytesIO()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    if kind == "odt":
        z.writestr(zipfile.ZipInfo("mimetype"), "application/vnd.oasis.opendocument.text")
        name = '<text:span text:style-name="T1">Jan Kow</text:span>alski' if split else "Jan Kowalski"
        z.writestr("content.xml", '<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:body><office:text><text:p>Powód: ' + name + ', ul. Długa 5 &amp; s-ka</text:p><text:p><office:annotation><dc:creator>Anna Nowak</dc:creator><text:p>uwaga</text:p></office:annotation>Pozwana: Anna Nowak</text:p></office:text></office:body></office:document-content>')
        z.writestr("meta.xml", '<?xml version="1.0" encoding="UTF-8"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><meta:initial-creator>Jan Kowalski</meta:initial-creator><dc:creator>Jan Kowalski</dc:creator></office:meta></office:document-meta>')
        z.writestr("Pictures/1.png", b"png")
    else:
        z.writestr("xl/sharedStrings.xml", '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Jan Kowalski</t></si><si><t>kwota</t></si></sst>')
        z.writestr("xl/worksheets/sheet1.xml", '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>44051401359</v></c><c r="C1"><v>26000</v></c></row></sheetData></worksheet>')
        z.writestr("xl/comments1.xml", '<?xml version="1.0" encoding="UTF-8"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>Anna Nowak</author></authors></comments>')
        z.writestr("docProps/core.xml", '<?xml version="1.0" encoding="UTF-8"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Jan Kowalski</dc:creator></cp:coreProperties>')
sys.stdout.write(base64.b64encode(out.getvalue()).decode())
`;

const READ = String.raw`
import sys, zipfile, base64, io
z = zipfile.ZipFile(io.BytesIO(base64.b64decode(sys.stdin.read())))
first = z.infolist()[0]
sys.stdout.write(first.filename + "|" + str(first.compress_type) + "\n" + "\n".join(n + "\t" + z.read(n).decode("utf-8", "replace") for n in z.namelist()))
`;

const build = (kind: "odt" | "xlsx", split = false): string => spawnSync(PYTHON, ["-c", BUILD, kind, split ? "split" : "whole"], { encoding: "utf8" }).stdout;
const read = (data: Buffer): string => spawnSync(PYTHON, ["-c", READ], { input: data.toString("base64"), encoding: "utf8" }).stdout;
const VALUES: Array<[string, string]> = [
  ["Jan Kowalski", "[PII:PERSON:0001]"],
  ["Anna Nowak", "[PII:PERSON:0002]"],
  ["ul. Długa 5", "[PII:ADDRESS:0001]"],
  ["44051401359", "[PII:PESEL:0001]"]
];

describe.runIf(available)("anonymized office copies other than .docx (user 2026-12-15)", () => {
  it("knows the kind by media type or extension", () => {
    expect(officeAnonymizedKind("application/vnd.oasis.opendocument.text", "a.odt")).toBe("odt");
    expect(officeAnonymizedKind("application/octet-stream", "Umowa.XLSX")).toBe("xlsx");
    expect(officeAnonymizedKind("application/msword", "x")).toBe("doc");
    expect(officeAnonymizedKind("application/pdf", "a.pdf")).toBeNull();
  });

  it("replaces the values of an .odt in text and metadata, clears authors, keeps the mimetype first and stored", async () => {
    const result = await anonymizeOffice(OFFICE_ANONYMIZED_TYPES.odt, { data: build("odt"), values: VALUES });
    const parts = read(result.data);
    expect(parts.split("\n")[0]).toBe("mimetype|0");
    expect(parts).toContain("Powód: [PII:PERSON:0001], [PII:ADDRESS:0001] &amp; s-ka");
    expect(parts).toContain("Pozwana: [PII:PERSON:0002]");
    expect(parts).not.toMatch(/Kowalski|Nowak|Długa/u);
    expect(result.warnings).toEqual(["MEDIA_NOT_ANONYMIZED:1"]);
  });

  it("refuses an .odt whose value is split between formatting runs, rather than leaving it", async () => {
    await expect(anonymizeOffice(OFFICE_ANONYMIZED_TYPES.odt, { data: build("odt", true), values: VALUES })).rejects.toThrow(/OFFICE_ANONYMIZED_LEAK:content\.xml/u);
  });

  it("replaces the values of an .xlsx: shared strings, a number cell as a text cell, comment authors, properties", async () => {
    const result = await anonymizeOffice(OFFICE_ANONYMIZED_TYPES.xlsx, { data: build("xlsx"), values: VALUES });
    const parts = read(result.data);
    expect(parts).toContain("<si><t>[PII:PERSON:0001]</t></si>");
    expect(parts).toContain('<c r="B1" t="inlineStr"><is><t xml:space="preserve">[PII:PESEL:0001]</t></is></c>');
    expect(parts).toContain('<c r="C1"><v>26000</v></c>');
    expect(parts).toContain("<author>Autor</author>");
    expect(parts).not.toMatch(/Kowalski|Nowak|44051401359/u);
  });

  it("saves a .doc as a .docx of the anonymized text, a paragraph per line", async () => {
    const result = await anonymizeOffice(OFFICE_ANONYMIZED_TYPES.doc, { expected: "Powód: [PII:PERSON:0001]\n\nkwota <26 000 zł> & odsetki" });
    const parts = read(result.data);
    expect(parts).toContain('<w:t xml:space="preserve">Powód: [PII:PERSON:0001]</w:t></w:r></w:p><w:p/><w:p>');
    expect(parts).toContain("kwota &lt;26 000 zł&gt; &amp; odsetki");
    expect(result.warnings).toEqual(["DOC_AS_DOCX"]);
  });
});
