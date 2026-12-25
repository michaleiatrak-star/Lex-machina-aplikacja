import { describe, expect, it } from "vitest";
import {
  LONG_DRAFT_CHARS,
  applySectionChanges,
  draftPrompt,
  pleadingContinuationPrompt,
  pleadingStepText
} from "../src/process-pleading-draft.js";

const DRAFT = [
  "Sąd Okręgowy w Krakowie",
  "POZEW O ZAPŁATĘ",
  "I. ŻĄDANIA",
  "1. zasądzenie kwoty 100 000 zł;",
  "2. zasądzenie kosztów.",
  "II. UZASADNIENIE",
  "1. Zawarcie umowy",
  "Strony zawarły umowę 3 marca 2025 r.",
  "2. Wykonanie robót",
  "Powód wykonał roboty.",
  "III. DOWODY",
  "1. umowa z 3 marca 2025 r."
].join("\n");

describe("długi projekt w potoku pisma procesowego", () => {
  it("zmiana sekcji podmienia tylko tę sekcję, z zachowaniem kolejności i reszty", () => {
    const answer = [
      "Raport CP-QUALITY: poprawiono uzasadnienie.",
      "=== ZMIANA SEKCJI: II. UZASADNIENIE ===",
      "II. UZASADNIENIE",
      "1. Zawarcie umowy",
      "Strony zawarły umowę o roboty budowlane 3 marca 2025 r. w Krakowie.",
      "2. Wykonanie robót",
      "Powód wykonał roboty w terminie.",
      "=== KONIEC ZMIANY ==="
    ].join("\n");
    const step = pleadingStepText(answer, DRAFT);
    expect(step.kind).toBe("FULL");
    const text = (step as { text: string }).text;
    expect(text).toContain("o roboty budowlane 3 marca 2025 r. w Krakowie");
    expect(text).not.toContain("Strony zawarły umowę 3 marca 2025 r.\n");
    expect(text.indexOf("I. ŻĄDANIA")).toBeLessThan(text.indexOf("II. UZASADNIENIE"));
    expect(text.indexOf("II. UZASADNIENIE")).toBeLessThan(text.indexOf("III. DOWODY"));
    expect(text.match(/II\. UZASADNIENIE/gu)).toHaveLength(1);
    expect(text).toContain("1. umowa z 3 marca 2025 r.");
  });

  it("podpunkt arabski nie kończy sekcji rzymskiej; nagłówek bez powtórzenia w treści zostaje", () => {
    const { text, problems } = applySectionChanges(DRAFT, [{ heading: "I. ŻĄDANIA", body: "1. zasądzenie kwoty 120 000 zł;\n2. zasądzenie kosztów." }]);
    expect(problems).toEqual([]);
    expect(text).toContain("I. ŻĄDANIA\n1. zasądzenie kwoty 120 000 zł;");
    expect(text).not.toContain("100 000");
    expect(text).toContain("II. UZASADNIENIE");
  });

  it("nieznana sekcja albo zmiana ucięta: problem, nie cicha stara wersja", () => {
    expect(pleadingStepText("=== ZMIANA SEKCJI: IV. WNIOSKI ===\nx\n=== KONIEC ZMIANY ===", DRAFT)).toEqual({
      kind: "PROBLEM",
      problem: "brak sekcji „IV. WNIOSKI” w projekcie: nowa wersja nie została zapisana"
    });
    expect(pleadingStepText("=== ZMIANA SEKCJI: II. UZASADNIENIE ===\nII. UZASADNIENIE\n1. Zawarcie", DRAFT).kind).toBe("PROBLEM");
    expect(pleadingStepText("=== PISMO ===\nSąd Okręgowy w Krakowie. Pozew o zapłatę kwoty 100 000 zł. Uzasadnienie", null)).toEqual({
      kind: "PROBLEM",
      problem: "tekst pisma ucięty (brak linii końca bloku): nowa wersja nie została zapisana"
    });
  });

  it("pełny blok, część z ciągiem dalszym, bez zmian, bez bloku", () => {
    expect(pleadingStepText(`=== PISMO ===\n${DRAFT}\n=== KONIEC PISMA ===`, null)).toEqual({ kind: "FULL", text: DRAFT });
    expect(pleadingStepText(`=== PISMO ===\n${DRAFT}\n=== CIĄG DALSZY ===`, null)).toEqual({ kind: "PARTIAL", text: DRAFT });
    expect(pleadingStepText("Raport.\n=== BEZ ZMIAN W TEKŚCIE ===", DRAFT)).toEqual({ kind: "UNCHANGED" });
    expect(pleadingStepText("Raport kroku.", DRAFT)).toEqual({ kind: "NONE" });
  });

  it("instrukcja kroku: długi projekt w trybie zmian, krótki z regułą ciągu dalszego", () => {
    const long = { version: 4, source: "PIPELINE" as const, stage: "W3" as const, text: DRAFT + "\n" + "Uzasadnienie. ".repeat(LONG_DRAFT_CHARS / 10), createdAt: "" };
    const prompt = draftPrompt({ checkpoint: "CP-QUALITY", draft: long });
    expect(prompt).toContain("NIE przepisuj całego pisma");
    expect(prompt).toContain("=== ZMIANA SEKCJI:");
    expect(prompt).not.toContain("Pełny, aktualny tekst pisma");
    // An ordinary letter as well: a control step gives the changed sections, the whole text only when most of it changes.
    const usual = draftPrompt({ checkpoint: "CP-PODMIOT", draft: { ...long, text: DRAFT + "\n" + "Uzasadnienie. ".repeat(500) } });
    expect(usual).toContain("podaj tylko zmienione miejsca");
    expect(usual).toContain("=== PISMO ===");
    const first = draftPrompt({ checkpoint: "CP-ATAK", draft: null });
    expect(first).toContain("=== CIĄG DALSZY ===");
    const next = pleadingContinuationPrompt(DRAFT, 1);
    expect(next).toContain("II. UZASADNIENIE");
    expect(next).toContain("WYŁĄCZNIE jego dalszy ciąg");
  });
});

describe("sentence corrections to a stored draft (live claim 2026-12-25: nine sections rewritten for single sentences)", () => {
  const LETTER = "# POZEW\n\nI. ŻĄDANIA\n1. zasądzenie 100 000 zł.\n\nII. UZASADNIENIE\n**1. Zawarcie umowy.** Strony zawarły „Umowę nr 1” 3 marca 2025 r. ✅ [VER: x]\nPowód wykonał roboty.";
  const edit = (from: string, to: string) => `=== POPRAWKA ===\nBYŁO: ${from}\nMA BYĆ: ${to}\n=== KONIEC POPRAWKI ===`;

  it("changes the quoted places only, past the marks, bold and quote shapes of the draft", () => {
    const step = pleadingStepText(`Raport.\n${edit("zasądzenie 100 000 zł", "zasądzenie 120 000 zł")}\n${edit('1. Zawarcie umowy. Strony zawarły "Umowę nr 1"', "1. Zawarcie umowy. Strony podpisały „Umowę nr 1”")}\n${edit("Powód wykonał roboty.", "")}`, LETTER);
    expect(step).toEqual({ kind: "FULL", text: "# POZEW\n\nI. ŻĄDANIA\n1. zasądzenie 120 000 zł.\n\nII. UZASADNIENIE\n**1. Zawarcie umowy.** Strony podpisały „Umowę nr 1” 3 marca 2025 r. ✅ [VER: x]" });
  });

  it("goes together with a rebuilt section, and says which correction it could not place", () => {
    const step = pleadingStepText(`=== ZMIANA SEKCJI: I. ŻĄDANIA ===\n1. zasądzenie 90 000 zł.\n=== KONIEC ZMIANY ===\n${edit("Powód wykonał roboty.", "Powód wykonał dzieło.")}\n${edit("zdanie spoza projektu", "x")}`, LETTER);
    expect(step.kind).toBe("FULL");
    expect((step as { text: string }).text).toContain("zasądzenie 90 000 zł.");
    expect((step as { text: string }).text).toContain("Powód wykonał dzieło.");
    expect((step as { missed: string[] }).missed).toHaveLength(1);
  });

  it("no correction placed, a repeated fragment or a cut block: a problem, never the old version in silence", () => {
    expect(pleadingStepText(edit("zdanie spoza projektu", "x"), LETTER).kind).toBe("PROBLEM");
    expect(pleadingStepText(edit("Powód wykonał", "x"), `${LETTER}\nPowód wykonał też projekt.`).kind).toBe("PROBLEM");
    expect(pleadingStepText("=== POPRAWKA ===\nBYŁO: Powód wykonał roboty.\nMA BYĆ: x", LETTER).kind).toBe("PROBLEM");
  });
});

describe("changes to the parts of a finished letter (live pleading 2026-12-22)", () => {
  const LETTER = ["**Sąd Rejonowy**", "", "# ODPOWIEDŹ NA POZEW", "", "Wnoszę o:", "1. oddalenie powództwa;", "2. koszty.", "", "UZASADNIENIE", "", "## IV. Wyłączenie odpowiedzialności", "", "Dawna treść.", "", "## V. Wysokość szkody", "", "Kwota."].join("\n");

  it("changes the part under the title up to the next title", () => {
    const { text, problems } = applySectionChanges(LETTER, [{ heading: "ODPOWIEDŹ NA POZEW", body: "ODPOWIEDŹ NA POZEW\n\nWnoszę o:\n1. oddalenie powództwa w całości." }]);
    expect(problems).toEqual([]);
    expect(text).toContain("# ODPOWIEDŹ NA POZEW\n\nWnoszę o:\n1. oddalenie powództwa w całości.\n\nUZASADNIENIE");
    expect(text).not.toContain("2. koszty.");
    expect(text).toContain("Dawna treść.");
  });

  it("renames a section by the first line of its new text instead of leaving both headings", () => {
    const { text, problems } = applySectionChanges(LETTER, [
      { heading: "IV. Wyłączenie odpowiedzialności", body: "IV. Art. 433 k.c. nie ma zastosowania ✅ [VER: x]\n\n**1. Uchwała.** Tekst.\n\nV. Ewentualnie: wyłączenie odpowiedzialności\n\nDawna treść." },
      { heading: "V. Wysokość szkody ✅ [VER: y]", body: "VI. Wysokość szkody\n\nKwota." }
    ]);
    expect(problems).toEqual([]);
    expect(text).not.toContain("## IV. Wyłączenie odpowiedzialności");
    expect(text).not.toContain("V. Wysokość szkody\n\nVI.");
    expect(text).toContain("## IV. Art. 433 k.c. nie ma zastosowania");
    expect(text).toContain("## VI. Wysokość szkody\n\nKwota.");
  });

  it("a new last section leaves the list of attachments, or replaces it with its own", () => {
    const letter = "## VII. Fakty\n\nTekst.\n\n## VIII. Wnioski dowodowe\n\nStare.\n\n(podpis)\n\n## ZAŁĄCZNIKI\n\n1. Umowa.\n2. Faktura.";
    const kept = applySectionChanges(letter, [{ heading: "VIII. Wnioski dowodowe", body: "Nowe.\n\n(podpis)" }]);
    expect(kept.text).toBe("## VII. Fakty\n\nTekst.\n\n## VIII. Wnioski dowodowe\nNowe.\n\n(podpis)\n\n## ZAŁĄCZNIKI\n\n1. Umowa.\n2. Faktura.");
    const own = applySectionChanges(letter, [{ heading: "VIII. Wnioski dowodowe", body: "Nowe.\n\nZAŁĄCZNIKI\n1. Umowa." }]);
    expect(own.text).not.toContain("Faktura");
    expect(own.text.match(/ZAŁĄCZNIKI/gu)).toHaveLength(1);
  });

  it("keeps a numbered point that opens the new text as content", () => {
    expect(applySectionChanges(LETTER, [{ heading: "V. Wysokość szkody", body: "**1. Meble.** Nie uszkodzone." }]).text).toContain("## V. Wysokość szkody\n**1. Meble.** Nie uszkodzone.");
  });

  it("reads a change whose first line got a verification mark, and reports one it cannot read", () => {
    const step = pleadingStepText("=== ZMIANA SEKCJI: V. Wysokość szkody === ✅ [VER: https://api.sejm.gov.pl/x, 2026-12-22]\nV. Wysokość szkody\n\nNowa kwota.\n=== KONIEC ZMIANY ===", LETTER);
    expect(step.kind).toBe("FULL");
    expect((step as { text: string }).text).toContain("## V. Wysokość szkody\n\nNowa kwota.");
    expect(pleadingStepText("=== ZMIANA SEKCJI: V. Wysokość szkody\nNowa kwota.\n=== KONIEC ZMIANY ===", LETTER).kind).toBe("PROBLEM");
  });
});

describe("projekt i atak na projekt w jednej odpowiedzi (CP-ATAK)", () => {
  const written = `=== PISMO ===\n${DRAFT}\n=== KONIEC PISMA ===\n\n## RAPORT D\nD2: „Powód wykonał roboty.” — brak daty odbioru.\n`;
  const edit = (from: string, to: string) => `=== POPRAWKA ===\nBYŁO: ${from}\nMA BYĆ: ${to}\n=== KONIEC POPRAWKI ===\n`;

  it("poprawki po ataku wchodzą do napisanego pisma", () => {
    const step = pleadingStepText(`${written}${edit("Powód wykonał roboty.", "Powód wykonał roboty, odebrane 2 maja 2025 r.")}`, null);
    expect(step).toEqual({ kind: "FULL", text: DRAFT.replace("Powód wykonał roboty.", "Powód wykonał roboty, odebrane 2 maja 2025 r.") });
  });

  it("bez poprawek zostaje pismo; poprawka nie do naniesienia jest nazwana, pismo zapisane", () => {
    expect(pleadingStepText(written, null)).toEqual({ kind: "FULL", text: DRAFT });
    const step = pleadingStepText(`${written}${edit("Zdanie, którego nie ma.", "x")}`, null);
    expect(step).toMatchObject({ kind: "FULL", text: DRAFT });
    expect(step.kind === "FULL" && step.missed?.length).toBe(1);
  });

  it("polecenie każe najpierw napisać pismo, potem je zaatakować", () => {
    const prompt = draftPrompt({ checkpoint: "CP-ATAK", draft: null });
    expect(prompt).toContain("atak wymaga gotowego tekstu");
    expect(draftPrompt({ checkpoint: "CP-PEER", draft: null })).not.toContain("atak wymaga gotowego tekstu");
  });
});
