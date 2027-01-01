import { describe, expect, it, vi } from "vitest";
import { SESSION_EXECUTION_INTERNAL } from "../src/session-executor.js";

// A layout the first reading does not know: here any.
vi.mock("../src/letter-markup.js", async (original) => ({ ...(await original<typeof import("../src/letter-markup.js")>()), draftToLetterMarkup: () => null }));
const { LegalDocumentAstGenerator } = await import("../src/legal-document-ast-generator.js");

const TEXT = `Gniezno, dnia 26 grudnia 2026 r.

**Sąd Okręgowy w Poznaniu**
IX Wydział Gospodarczy

Powód: Jan Testowy, ul. Polna 3, 62-200 Gniezno

Pozwana: Alfa sp. z o.o., ul. Długa 1, 61-001 Poznań

# POZEW O ZAPŁATĘ

Wnoszę o zasądzenie od pozwanej na rzecz powoda kwoty 100 000,00 zł na podstawie art. 627 k.c.

## Uzasadnienie

Strony zawarły 7 maja 2025 r. umowę o dzieło. Powód wydał dzieło 1 czerwca 2025 r., a pozwana nie zapłaciła wynagrodzenia.

Jan Testowy

**Załączniki:**
1. Umowa z 7 maja 2025 r.`;

async function file(text: string) {
  const answers: string[] = [];
  let modelCalls = 0;
  const sessions = {
    async execute(request: { presetAnswer?: string }) {
      if (request.presetAnswer === undefined) {
        modelCalls += 1;
        throw new Error("MODEL");
      }
      answers.push(request.presetAnswer);
      return { sessionId: "s", status: "DRAFT_PRESENTABLE", finalization: "PASS", audit: { result: "PASS" }, answer: request.presetAnswer, blockedReferences: [], [SESSION_EXECUTION_INTERNAL]: { verificationRecords: [], auditEvents: [] } };
    }
  };
  const result = await new LegalDocumentAstGenerator(sessions as never).generate({
    query: "Przygotuj plik", provider: "account", model: "account/anthropic/default", primarySkill: "pisma-procesowe-v3", mode: "PRAWNIK",
    documentType: "pleading", styleProfile: "lex-office-tnr-v1", processRenderOnly: { stage: "W2" }, acceptUnverified: true,
    sourceText: { label: "projekt", text }, aliases: { entries: [] }
  } as never).catch((error: Error) => error);
  return { result: JSON.stringify(result), modelCalls };
}

describe("a pleading whose layout the first reading does not know (live lawsuit 2027-01-01)", () => {
  it("is laid out by the second reading, with no model call and nothing lost", async () => {
    const { result, modelCalls } = await file(TEXT);
    expect(modelCalls).toBe(0);
    for (const part of ["100 000,00 zł", "1 czerwca 2025 r.", "Umowa z 7 maja 2025 r."]) expect(result).toContain(part);
  });

  it("with a symbol left in the text goes the model's way, never to an empty field", async () => {
    expect((await file(TEXT.replaceAll("Jan Testowy", "[PII:PERSON:0001]"))).modelCalls).toBe(1);
  });
});
