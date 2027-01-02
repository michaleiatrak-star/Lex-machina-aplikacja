import { describe, expect, it } from "vitest";
import { answerDocumentMarkup } from "../src/answer-document.js";
import { letterMarkupAst } from "../src/letter-markup.js";
import { stripAstVerificationMarkers } from "../src/verification-markers.js";

const link = (rest: string) => `[[LEXDOC:message:0123456789abcdef:${rest}]]`;
const DRAFT = `Gniezno, dnia 26 grudnia 2026 r.

**Sąd Okręgowy w Poznaniu**
IX Wydział Gospodarczy

Powód: Jan Testowy, ul. Polna 3, 62-200 Gniezno

Pozwana: Alfa sp. z o.o., ul. Długa 1, 61-001 Poznań

# POZEW O ZAPŁATĘ

Wnoszę o zasądzenie od pozwanej na rzecz powoda kwoty 100 000,00 zł ${link("4")} na podstawie art. 627 k.c.

## Uzasadnienie

Strony zawarły 7 maja 2025 r. umowę o dzieło.${link("2:a1")} Powód wydał dzieło 1 czerwca 2025 r. [[LEXDOCREF:docref_2]]

| Data | Kwota |
|---|---|
| 1.06.2025 | 100 000 zł ${link("3")} |

Jan Testowy

**Załączniki:**
1. Umowa z 7 maja 2025 r. ${link("0")}`;

describe("links to passages of a document pasted into the chat (test of 0.2.126: 119 in one file)", () => {
  it("do not reach a file laid out from the stored draft", () => {
    const markup = answerDocumentMarkup(DRAFT)!.markup;
    const ast = JSON.stringify(letterMarkupAst(markup, { documentType: "pleading", styleProfile: "lex-office-tnr-v1", sourceText: { text: DRAFT } }));
    expect(ast).not.toContain("LEXDOC");
    for (const kept of ["100 000,00 zł", "umowę o dzieło.", "1 czerwca 2025 r.", "Umowa z 7 maja 2025 r."]) expect(ast).toContain(kept);
  });

  it("are taken from any document at the last step, also with digits of the link masked", () => {
    const text = `Kwota 5 000 zł ${link("4")} i 7 maja [[LEXDOC:message:f[PII:REGON:0001]e9ea8e:4:u2]], a dalej.`;
    const { ast } = stripAstVerificationMarkers({ blocks: [{ type: "paragraph", content: [{ type: "text", text }] }] } as never);
    expect((ast.blocks[0] as { content: { text: string }[] }).content[0]!.text).toBe("Kwota 5 000 zł i 7 maja, a dalej.");
  });
});
