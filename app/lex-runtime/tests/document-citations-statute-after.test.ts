import { describe, expect, it } from "vitest";
import { processDocumentCitationMarkers, QUOTE_UNSOURCED_MARKER } from "../src/document-citations.js";

const contract = {
  documentId: "doc_umowa",
  displayName: "umowa.pdf",
  chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text: "§ 6. 1. Wykonawca przenosi na wszystkich znanych polach eksploatacji autorskie prawa majątkowe." }]
};

describe("a quote followed by its statute is not a case-document quote (contract test 2026-11-08)", () => {
  it("statute wording after a mention of the contract gets no CYTAT NIEODNALEZIONY", () => {
    const text = "Umowa obejmuje tylko pola eksploatacji „wyraźnie w niej wymienione przez strony”, art. 41 ust. 2 pr. aut.";
    expect(processDocumentCitationMarkers(text, [contract as never]).text).not.toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a quote attributed to the contract and not found in it is still marked", () => {
    const text = "Umowa przewiduje, że „Wykonawca przenosi prawa także do utworów przyszłych bez ograniczeń”.";
    expect(processDocumentCitationMarkers(text, [contract as never]).text).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a table's column of expected attacks or the defence's own lines holds no quotes from the files", () => {
    const row = (header: string) => `Protokół podpisała powódka.\n| Nr | ${header} | Ocena |\n|---|---|---|\n| B3 | „to tylko deklaracja z pozwu, nie wiadomo, czy wypłata nastąpiła” | słaby |\n| B4 | wezwanie powódki: „nie wiadomo wcale, czy wypłata z polisy nastąpiła” | słaby |`;
    for (const header of ["Najmocniejszy atak", "Ścieżka", "Nasz kontratak"]) expect(processDocumentCitationMarkers(row(header), [contract as never]).text, header).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(processDocumentCitationMarkers(row("Twierdzenie powódki"), [contract as never]).text).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("the answer foreseen to an attacked fragment is no quote; an answer in another table is checked", () => {
    const table = (first: string) => `Umowę podpisała pozwana.\n| ${first} | Odpowiedź przeciwnika | Obrona |\n|---|---|---|\n| II.4 umowy | „To grzecznościowy list, a nie uznanie długu” | Brak dowodu |`;
    expect(processDocumentCitationMarkers(table("Atakowany fragment"), [contract as never]).text).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(processDocumentCitationMarkers(table("Pismo"), [contract as never]).text).toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("wording proposed for the pleading is no quote from the files", () => {
    for (const text of [
      "Oświadczenie pozwanego utrwalone w protokole, który powódka podpisała. W piśmie: „jak odnotowano w protokole oględzin”",
      "- Do tezy dowodowej z zeznań świadka na protokół: dopisać „okoliczności sporządzenia protokołu nr 17/2026 i umocowanie do jego podpisania”"
    ]) expect(processDocumentCitationMarkers(text, [contract as never]).text, text).not.toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("a hypothesis and an attack with its riposte are no quotes from the files", () => {
    for (const text of [
      "Protokół podpisała powódka. Hipoteza „złącze na odejściu służącym wyłącznie lokalowi nr 12” nie jest wykluczona.",
      "Protokół podpisała powódka.\n- **ŁA-4 na T1:** pozew: „wszystko pochodzi z jednego dokumentu Spółdzielni”. Riposta: dokument zaprzecza interesowi autora."
    ]) expect(processDocumentCitationMarkers(text, [contract as never]).text, text).not.toContain(QUOTE_UNSOURCED_MARKER);
  });

  it("an answer or a defence foreseen by the analysis is no quote from the files (own runs 2026-12-31)", () => {
    for (const text of [
      "Oparcie: protokół pkt 1 i 2. Siła: mocna.\nZagrożenie: „Nie byłam upoważniona do odbioru tych prac”.",
      "Powód ma protokół. Najbardziej prawdopodobna obrona: „zawinił bank, a nie wykonawca prac”."
    ]) expect(processDocumentCitationMarkers(text, [contract as never]).text, text).not.toContain(QUOTE_UNSOURCED_MARKER);
    expect(processDocumentCitationMarkers("Zagrożenie: pozwany napisał w e-mailu: „nie zapłacę ani złotówki za te prace”.", [contract as never]).text).toContain(QUOTE_UNSOURCED_MARKER);
  });
});
