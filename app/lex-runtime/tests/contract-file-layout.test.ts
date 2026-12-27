import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { answerDocumentMarkup } from "../src/answer-document.js";
import { documentCompletenessWarnings } from "../src/document-completeness.js";
import { validateLegalDocumentAst } from "../src/legal-document-ast.js";
import { LocalLegalDocumentRenderer } from "../src/legal-document-renderer.js";
import { letterMarkupAst } from "../src/letter-markup.js";

// Invented parties; the live contract of 2026-12-27 lost its signature lines and was numbered "1)" while it said "ust. 1".
const contract = `Umowa jest gotowa.

=== TEKST UMOWY ===

# UMOWA NAJMU

zawarta w Toruniu dnia 4 stycznia 2027 r. pomiędzy Kamienica sp. z o.o., zwaną „Wynajmującym”, a Janem Przykładowym, zwanym „Najemcą”.

## § 1. Przedmiot

1. Wynajmujący oddaje Najemcy lokal nr 3 do używania na czas określony, na zasadach z § 2 ust. 1.
2. Najemca zobowiązuje się:
   1) płacić czynsz,
   2) używać lokalu zgodnie z przeznaczeniem.

Wynajmujący: ______________________________

Najemca: ______________________________

=== KONIEC TEKSTU UMOWY ===

# WYKAZ ZMIAN
Tylko dla klienta.`;

describe("the contract's file", () => {
  it("has its parties' signature lines and paragraphs numbered 1.", async () => {
    const file = answerDocumentMarkup(contract)!;
    expect(file.contract).toBe(true);
    const ast = validateLegalDocumentAst(letterMarkupAst(file.markup, { documentType: "contract", locale: "pl-PL", styleProfile: "lex-office-tnr-v1" } as never), []).ast;
    const rendered = await new LocalLegalDocumentRenderer({ timeoutMs: 20_000 }).render("docx", ast);
    expect(rendered.text).toMatch(/Wynajmujący:\s*…{10,}/u);
    expect(rendered.text).toMatch(/Najemca:\s*…{10,}/u);
    expect(rendered.text).not.toContain("WYKAZ ZMIAN");
    expect(documentCompletenessWarnings(ast, rendered.text)).toEqual([]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lex-contract-"));
    try {
      fs.writeFileSync(path.join(dir, "u.docx"), rendered.data);
      const numbering = execFileSync("python3", ["-I", "-c", "import sys,zipfile;sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read('word/numbering.xml').decode())", path.join(dir, "u.docx")], { encoding: "utf8" });
      expect(numbering).toContain('<w:lvlText w:val="%1."/>');
      expect(numbering).not.toContain('<w:lvlText w:val="%1)"/>');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
