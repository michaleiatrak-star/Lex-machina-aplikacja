import { describe, expect, it } from "vitest";
import {
  QUOTE_MISMATCH_MARKER,
  QUOTE_UNSOURCED_MARKER,
  normalizeCitationMarkers,
  processDocumentCitationMarkers
} from "./document-citations.js";

const attachments = [
  {
    caseId: "case_" + "a".repeat(32),
    documentId: "document_" + "b".repeat(32),
    sourceScope: "MANUAL" as const,
    chunks: [
      {
        index: 1,
        pageStart: 3,
        pageEnd: 3,
        text: "[STRONA 3 · DIGITAL]\nPozwany zobowiązał się zapłacić kwotę 10 000 zł do dnia 15 maja 2026 r. Pozostała część dokumentu."
      }
    ]
  }
];

describe("local document citations", () => {
  it("a document pasted into the chat (message:<hash>) gets a link, never a raw marker", () => {
    const pasted = [{ ...attachments[0]!, documentId: "message:0fbb347f23465686", chunks: [{ ...attachments[0]!.chunks[0]!, index: 0 }] }];
    const result = processDocumentCitationMarkers("Termin upływa 15 maja 2026 r. Kwota 10 000 zł.", pasted);
    expect(result.text).not.toContain("[[LEXDOC:");
    expect(result.citations.length).toBeGreaterThan(0);
  });

  it("creates an in-chat reference and exact highlight only for a real attached chunk", () => {
    const result = processDocumentCitationMarkers(
      `Z dokumentu wynika: „Pozwany zobowiązał się zapłacić kwotę 10 000 zł do dnia 15 maja 2026 r.”[[LEXDOC:${attachments[0]!.documentId}:1]]`,
      attachments
    );

    expect(result.rejectedMarkers).toBe(0);
    expect(result.text).toContain("[[LEXDOCREF:docref_1]]");
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]?.pageStart).toBe(3);
    expect(result.citations[0]?.highlightStart).toBeGreaterThanOrEqual(0);
    expect(result.citations[0]?.contextText.slice(
      result.citations[0]?.highlightStart,
      result.citations[0]?.highlightEnd
    )).toContain("Pozwany zobowiązał się zapłacić");
  });

  it("a signature from the case's documents links to the passage that names it", () => {
    const docs = [{ ...attachments[0]!, chunks: [{ index: 2, pageStart: 1, pageEnd: 1, text: "SENTENCJA\nSygn. akt II W 101/25\nWyrok w imieniu Rzeczypospolitej Polskiej" }] }];
    const result = processDocumentCitationMarkers(
      "Sąd uniewinnił skarżącego (sygn. akt II W 101/25 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy]). Inna sprawa I C 1/26 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy].",
      docs
    );
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({ pageStart: 1, chunkIndex: 2 });
    expect(result.citations[0]?.contextText.slice(result.citations[0]?.highlightStart, result.citations[0]?.highlightEnd)).toBe("II W 101/25");
    expect(result.text).toContain("z materiałów sprawy] [[LEXDOCREF:docref_1]])");
    // Not in any document: the marker stays without a link.
    expect(result.text).toContain("I C 1/26 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy].");
  });

  it("a quote with editorial endings in brackets is found; a changed word is not", () => {
    const docs = [{ ...attachments[0]!, chunks: [{ index: 4, pageStart: 2, pageEnd: 2, text: "Moi Mocodawcy oraz Wspólnicy, Członkowie Zarządu oraz kadra pracownicza Spółek nie życzą sobie kontaktu, także pocztą tradycyjną." }] }];
    const found = processDocumentCitationMarkers("Pismo obejmuje „Wspólnik[ów], Członk[ów] Zarządu oraz kadr[ę] pracownicz[ą] Spółek” oraz „poczt[ę] tradycyjn[ą]” i inne drogi.", docs);
    expect(found.text).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(found.citations.length).toBeGreaterThanOrEqual(1);
    const changed = processDocumentCitationMarkers("Pismo obejmuje „Wspólnik[ów], Członk[ów] Rady oraz kadr[ę] pracownicz[ą] Spółek”.", docs);
    expect(changed.text).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("drops an invented marker instead of exposing a fake deep link", () => {
    const result = processDocumentCitationMarkers(
      "Rzekomy cytat. [[LEXDOC:document_ffffffffffffffffffffffffffffffff:99]]",
      attachments
    );

    expect(result.rejectedMarkers).toBe(1);
    expect(result.citations).toEqual([]);
    expect(result.text).not.toContain("LEXDOC");
  });

  it("links a real chunk without claiming a highlight when the wording is not verbatim", () => {
    const result = processDocumentCitationMarkers(
      `Dokument wskazuje termin zapłaty.[[LEXDOC:${attachments[0]!.documentId}:1]]`,
      attachments
    );

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]?.highlightStart).toBeUndefined();
    expect(result.citations[0]?.highlightEnd).toBeUndefined();
  });

  const pleading = {
    caseId: "case_" + "a".repeat(32),
    documentId: "document_" + "c".repeat(32),
    sourceScope: "CASE_KNOWLEDGE" as const,
    chunks: [
      { index: 0, pageStart: 1, pageEnd: 1, text: "ODPOWIEDŹ NA POZEW\nPozwany wnosi o oddalenie powództwa w całości." },
      {
        index: 1,
        pageStart: 2,
        pageEnd: 2,
        text: "Pozwany podnosi, że towar został dostarczony z opóźnieniem nieprzekraczają-\ncym trzech dni, a powód nie zgłosił reklamacji w terminie umownym."
      }
    ]
  };
  const pleadingRef = (chunk: number) => `[[LEXDOC:${pleading.documentId}:${chunk}]]`;

  it("marks a linked quote whose wording is not in the document", () => {
    const result = processDocumentCitationMarkers(
      `Pozwany twierdzi: „towar dostarczono bez żadnego opóźnienia”${pleadingRef(1)}.`,
      [pleading]
    );

    expect(result.citations[0]?.quoteFidelity).toBe("NOT_FOUND");
    expect(result.text).toContain(`[[LEXDOCREF:docref_1]] ${QUOTE_MISMATCH_MARKER}`);
    expect(result.quoteFindings.mismatched).toBe(1);
  });

  it("accepts a faithful quote across line-break hyphenation, case, typography and [...] elisions", () => {
    const result = processDocumentCitationMarkers(
      `W odpowiedzi na pozew: „towar został dostarczony z opóźnieniem nieprzekraczającym trzech dni [...] powód nie zgłosił reklamacji”${pleadingRef(1)}.`,
      [pleading]
    );

    const citation = result.citations[0]!;
    expect(citation.quoteFidelity).toBe("EXACT");
    expect(result.text).not.toContain(QUOTE_MISMATCH_MARKER);
    expect(citation.contextText.slice(citation.highlightStart, citation.highlightEnd))
      .toMatch(/^towar .* powód nie zgłosił reklamacji$/s);
  });

  it("re-anchors a quote cited with the wrong chunk to the passage that holds it", () => {
    const result = processDocumentCitationMarkers(
      `„powód nie zgłosił reklamacji w terminie umownym”${pleadingRef(0)}`,
      [pleading]
    );

    expect(result.citations[0]).toMatchObject({ chunkIndex: 1, pageStart: 2, quoteFidelity: "EXACT" });
  });

  it("links an unmarked quote found verbatim in a case document", () => {
    const result = processDocumentCitationMarkers(
      "Strona przeciwna pisze, że „pozwany wnosi o oddalenie powództwa w całości”.",
      [pleading]
    );

    expect(result.quoteFindings.autoLinked).toBe(1);
    expect(result.citations[0]).toMatchObject({ chunkIndex: 0, quoteFidelity: "EXACT" });
    expect(result.text).toContain("”[[LEXDOCREF:docref_1]].");
  });

  it("flags an unmarked quote attributed to a pleading that no document contains", () => {
    const result = processDocumentCitationMarkers(
      "Pozwany w odpowiedzi na pozew przyznał: „dług istnieje i zostanie spłacony w całości”.",
      [pleading]
    );

    expect(result.quoteFindings.unsourced).toBe(1);
    expect(result.text).toContain(`spłacony w całości” ${QUOTE_UNSOURCED_MARKER}.`);
  });

  it("a quote inside a question to the user is not flagged (live C12-027)", () => {
    const result = processDocumentCitationMarkers(
      "Bez tego nie da się dobrze napisać części pisma o spóźnieniu. Ile decyzji Pani dostała? Jedną czy dwie (także decyzję, że „nie podlega Pani ubezpieczeniom”)?",
      [pleading]
    );

    expect(result.quoteFindings.unsourced).toBe(0);
    expect(result.text).not.toContain(QUOTE_UNSOURCED_MARKER);

    const asserted = processDocumentCitationMarkers(
      "Pozwany w odpowiedzi na pozew napisał: „dług istnieje i zostanie spłacony w całości”, czy to nie jest uznanie długu?",
      [pleading]
    );
    expect(asserted.quoteFindings.unsourced).toBe(1);
  });

  it("a statute's passage put into the sentence's case is that statute's text, not the case files' (live C13-039)", () => {
    const statute = "Art. 19. 2. Czwartą część opłaty pobiera się od pozwu: 1) spełniającego przesłanki do rozpoznania w postępowaniu nakazowym;";
    const text = "Pozew w tym trybie też kosztuje jedną czwartą opłaty. Przepis mówi tylko o pozwie „spełniającym przesłanki do rozpoznania w postępowaniu nakazowym”.";

    expect(processDocumentCitationMarkers(text, [pleading], { otherTexts: [statute] }).quoteFindings.unsourced).toBe(0);
    // Other words with the same opening are not that text.
    expect(
      processDocumentCitationMarkers("Pozwany w odpowiedzi na pozew napisał: „spełniającym warunki do zapłaty całej kwoty”.", [pleading], { otherTexts: [statute] }).quoteFindings.unsourced
    ).toBe(1);
  });

  it("leaves statute wording, the user's own words and short terms alone", () => {
    const text = [
      "Pozwany powołuje art. 6 k.c., który stanowi: „ciężar udowodnienia faktu spoczywa na osobie, która z faktu tego wywodzi skutki prawne”.",
      "Powód w wiadomości napisał: „chcę odzyskać całą zapłaconą kwotę za towar”.",
      "Umowa używa pojęcia „siła wyższa”."
    ].join("\n\n");
    const result = processDocumentCitationMarkers(text, [pleading], {
      otherTexts: ["Użytkownik: chcę odzyskać całą zapłaconą kwotę za towar"]
    });

    expect(result.text).toBe(text);
    expect(result.quoteFindings).toEqual({ autoLinked: 0, mismatched: 0, unsourced: 0 });
  });

  it("does not claim a mismatch when only a digest of the passage was available", () => {
    const digest = {
      ...pleading,
      chunks: [{ ...pleading.chunks[1]!, representation: "EXTRACTIVE_DIGEST" as const, text: "Pozwany podnosi opóźnienie dostawy." }]
    };
    const result = processDocumentCitationMarkers(
      `„towar został dostarczony z opóźnieniem trzech dni”${pleadingRef(1)}`,
      [digest]
    );

    expect(result.citations[0]?.quoteFidelity).toBe("DIGEST_UNCHECKED");
    expect(result.text).not.toContain(QUOTE_MISMATCH_MARKER);
  });

  it("binds a marker set after italics to its quote, without a second link (C12-018)", () => {
    const result = processDocumentCitationMarkers(
      `Pozew: *„Pozwany wnosi o oddalenie powództwa w całości.”* ${pleadingRef(0)}`,
      [pleading]
    );

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]?.quoteFidelity).toBe("EXACT");
    expect(result.quoteFindings.autoLinked).toBe(0);
  });

  it("leaves statute wording read in this turn alone, even when called a document's text (C12-011)", () => {
    const text = "Tekst dokumentu: „W transakcjach handlowych - z wyłączeniem transakcji, w których dłużnikiem jest podmiot publiczny - wierzycielowi przysługują odsetki”.";
    const result = processDocumentCitationMarkers(text, [pleading], {
      otherTexts: ["Art. 7.\n\n1.\n\nW transakcjach handlowych - z wyłączeniem transakcji, w których dłużnikiem jest podmiot\npubliczny - wierzycielowi przysługują odsetki"]
    });

    expect(result.text).toBe(text);
  });

  it("does not ask for the source of the relief the answer proposes", () => {
    const relief = "„o zasądzenie od pozwanego kwoty 12 000 zł wraz z odsetkami ustawowymi za opóźnienie od dnia 11 marca 2025 r.”";
    const own = `**Żądanie w pozwie**\n> ${relief}\n\nTak sformułowane żądanie obejmuje odsetki.`;
    expect(processDocumentCitationMarkers(own, [], {}).quoteFindings.unsourced).toBe(0);
    expect(processDocumentCitationMarkers(`**Wzór żądania:**\n${relief}`, [pleading], {}).quoteFindings.unsourced).toBe(0);
    // With case documents the bare label may head the opponent's claim: still checked.
    expect(processDocumentCitationMarkers(own, [pleading], {}).quoteFindings.unsourced).toBe(1);
    expect(processDocumentCitationMarkers(`Pozwany w piśmie napisał: ${relief}`, [], {}).quoteFindings.unsourced).toBe(1);
  });

  it("leaves the application's own note about a checked ruling alone", () => {
    const note = "⚠️ Kontrola aplikacji: III CSK 17/21 dotyczy pytania. Według pozwu i pisma pozwanego. Tekst dokumentu: „Przepis ten stanowi normę dyspozytywną, a zatem strony mogą oznaczyć inny termin.”";
    expect(processDocumentCitationMarkers(`Odpowiedź.\n\n${note}`, [pleading], {}).quoteFindings.unsourced).toBe(0);
    expect(processDocumentCitationMarkers(note.replace("Kontrola aplikacji", "Uwaga").replace("Tekst dokumentu", "Pozwany w piśmie napisał"), [pleading], {}).quoteFindings.unsourced).toBe(1);
  });

  it("prepares a long source once, not for every quote", () => {
    // A live CP-PEER (2026-12-22): dozens of quotes against the acts read in the turn, minutes at 100% CPU.
    const source = Array.from({ length: 60_000 }, (_, index) => `słowo${index} przepisu`).join(" ");
    const quotes = Array.from({ length: 40 }, (_, index) => `Pozwany w piśmie napisał: „zupełnie inne zdanie numer ${index} strony”.`).join("\n");
    const started = performance.now();
    const result = processDocumentCitationMarkers(quotes, [pleading], { otherTexts: [source] });
    expect(result.quoteFindings.unsourced).toBe(40);
    expect(performance.now() - started).toBeLessThan(8_000);
  });
});

describe("ChatGPT's own citation marks", () => {
  it("become the application's marker, or go when they name no fragment", () => {
    const id = `doc_${"a1".repeat(12)}`;
    expect(normalizeCitationMarkers(`Kara 2%. \ue200cite\ue202${id}\ue202chunk=1\ue201\nKoniec. \ue200cite\ue202${id}\ue201`)).toBe(`Kara 2%. [[LEXDOC:${id}:1]]\nKoniec.`);
    expect(normalizeCitationMarkers("Bez pliku\ue200cite\ue202turn0search1\ue201.")).toBe("Bez pliku.");
  });
});
