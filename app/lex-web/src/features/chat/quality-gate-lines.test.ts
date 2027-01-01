import { describe, expect, it } from "vitest";
import { plainStepLabel, visibleContent, withoutQualityGateLines } from "../settings/developer-mode.js";

// Test 500: bloki bramek (CN/WYJ/REM) i "TRYB ZDEGRADOWANY" trafiały do odpowiedzi dla laika.
const answer = [
  "**Krótko:** termin minął, ale możesz złożyć wniosek o przywrócenie terminu.",
  "",
  "- CN-1 czasowy: TAK — art. 70c potwierdzony na stan 2024-06-01.",
  "- **S1 (sąsiedztwo):** art. 299¹ i art. 299² KSH, bez wpływu na obronę.",
  "- **S2 – krawędzie jednostki:** dotyczą reguł wymiaru kary.",
  "- S3 akty powiązane: brak.",
  "WYJ-GATE: art. 1100 KC (Dz.U. 2026 poz. 795)",
  "REM-0 próby: 1 powołanie",
  "- → WYNIK: stosuje się warunkowo.",
  "TRYB ZDEGRADOWANY: brak modułu.",
  "",
  "Sąd Najwyższy (S1/2020) nie dotyczy sprawy. Krok 1: złóż wniosek."
].join("\n");

describe("quality gate lines in the lawyer's view", () => {
  it("hides the modules' control lines and keeps the legal text", () => {
    const plain = withoutQualityGateLines(answer);
    expect(plain).toContain("**Krótko:** termin minął");
    expect(plain).toContain("Krok 1: złóż wniosek.");
    expect(plain).not.toMatch(/CN-1|S1 \(|S2 –|S3 akty|WYJ-GATE|REM-0|WYNIK:|ZDEGRADOWANY/u);
    expect(plain).toContain("**Sprawdzone źródła:** 1 powołanie");
    expect(plain).not.toContain("Kontrola jakości");
  });

  it("shows no HTML space as six characters", () => {
    expect(withoutQualityGateLines("Z poważaniem\n&nbsp;\nJan&nbsp;K.")).toBe("Z poważaniem\n\nJan\u00a0K.");
  });

  it("shows everything in developer mode and leaves an answer without gates untouched", () => {
    expect(visibleContent({ role: "assistant", content: answer }, true)).toBe(answer);
    expect(withoutQualityGateLines("Zwykła odpowiedź.\n- punkt")).toBe("Zwykła odpowiedź.\n- punkt");
  });
});

// Test 500, C12 na żywo: sekcje kontrolne modelu w odpowiedzi dla laika (forma 0 w 3 z 3 przypadków).
describe("control sections written by the model", () => {
  const body = [
    "**Ślad routingu (KROK 3A)**",
    "```",
    "TRYB: LAIK (ustalony przez aplikację)",
    "PRIMARY: analizator-umow-v1",
    "```",
    "",
    "**Krótko:** możesz kwestionować zapłatę, bo nie było odbioru.",
    "",
    "**OŚ-GATE.** Doręczenie 5.10.2026, termin mija 26.10.2026.",
    "**CN-GATE (czy przepis dotyczy tej sytuacji):**",
    "- art. 30 § 4 KP: przyczyna musi być konkretna.",
    "",
    "**Czego nie wiem:** czy faktura dotyczy jednej umowy.",
    "1. Odpowiedz na wezwanie w 7 dni.",
    "",
    "**Kontrole przy tej odpowiedzi**",
    "",
    "- **Czy przepis pasuje do sprawy.** Oś sporu to rekompensata.",
    "- Czas: przepis obowiązuje.",
    "**Ścieżka:** tryb LAIK. Skill wiodący to analizator-umow-v1.",
    "",
    "⚖️ Ważna informacja: analiza ma charakter informacyjny."
  ].join("\n");

  it("removes the routing trace, gate blocks and the checks section with their content", () => {
    const plain = withoutQualityGateLines(body);
    expect(plain).not.toMatch(/Ślad routingu|PRIMARY|OŚ-GATE|CN-GATE|art\. 30 § 4|Kontrole przy|Oś sporu|Czas: przepis|Ścieżka/u);
    expect(plain).toContain("**Krótko:** możesz kwestionować zapłatę");
    expect(plain).toContain("**Czego nie wiem:** czy faktura");
    expect(plain).toContain("1. Odpowiedz na wezwanie w 7 dni.");
    expect(plain).toContain("⚖️ Ważna informacja");
  });

  it("keeps a list of the answer after a blank line that follows a gate block", () => {
    const plain = withoutQualityGateLines("**WYJ-GATE.** Brak wyjątków.\n\n1. Złóż odwołanie do sądu pracy.\n2. Zachowaj dowód nadania.");
    expect(plain).toContain("1. Złóż odwołanie do sądu pracy.");
    expect(plain).toContain("2. Zachowaj dowód nadania.");
    expect(plain).not.toContain("WYJ-GATE");
  });
});

describe("ślad routingu jako sam blok kodu (test 500, C12-008)", () => {
  it("usuwa blok z kluczami routera, zostawia zwykły blok kodu", () => {
    const text = "# Pozew z nakazem zapłaty\n\n```\nTRYB: LAIK\nPRIMARY: analiza-sadowa-v6 — ROUTER-WCZYTANY: TAK\nODRZUCONE: dr-12\nWERSJA ROUTERA: 3.73\n```\n\n**Co przeczytałem:** 1 dokument.\n\n```\nSĄD REJONOWY\nSprzeciw od nakazu zapłaty\n```";
    const plain = withoutQualityGateLines(text);
    expect(plain).not.toMatch(/PRIMARY|WERSJA ROUTERA|TRYB: LAIK/u);
    expect(plain).toContain("**Co przeczytałem:** 1 dokument.");
    expect(plain).toContain("Sprzeciw od nakazu zapłaty");
  });
});

describe("ślad w zwiniętym bloku „Dane techniczne” (C12-008 na żywo)", () => {
  it("usuwa blok poza trybem deweloperskim, zostawia go deweloperowi", () => {
    const content = [
      "Ostatni dzień na sprzeciw to 26.10.2026.",
      "",
      "<details><summary>Dane techniczne (dla prawnika)</summary>",
      "",
      "PRIMARY: pisma-proste-v2, schemat SPA. LAIK. CN-GATE: art. 480² § 2 pkt 1 TAK/TAK/TAK.",
      "</details>",
      "",
      "⚖️ Ważna informacja: analiza ma charakter informacyjny."
    ].join("\n");
    const plain = visibleContent({ role: "assistant", content }, false);
    expect(plain).not.toMatch(/Dane techniczne|PRIMARY|CN-GATE|<\/details>/u);
    expect(plain).toContain("Ostatni dzień na sprzeciw to 26.10.2026.");
    expect(plain).toContain("⚖️ Ważna informacja");
    expect(visibleContent({ role: "assistant", content }, true)).toContain("PRIMARY");
  });

  it("usuwa też „Ślad routingu” z <summary> w osobnej linii (C13-013 na żywo)", () => {
    const content = [
      "Warto zapytać w niemieckiej Agentur für Arbeit.",
      "",
      "<details>",
      "<summary>Ślad routingu (techniczny)</summary>",
      "",
      "TRYB: LAIK",
      "PRIMARY: dr-04-prawo-pracy-zus-swiadczenia",
      "</details>",
      "",
      "<details><summary>Pełny tekst umowy</summary>Treść dla użytkownika.</details>"
    ].join("\n");
    const plain = visibleContent({ role: "assistant", content }, false);
    expect(plain).not.toMatch(/Ślad routingu|PRIMARY|TRYB: LAIK/u);
    expect(plain).toContain("Agentur für Arbeit");
    expect(plain).toContain("Pełny tekst umowy");
  });
});

describe("the model's work trace is not part of the answer (live test 2026-11-15)", () => {
  it("drops lines naming skill files or several tool names, keeps the answer", async () => {
    const { withoutQualityGateLines, isWorkTraceLine } = await import("../settings/developer-mode");
    const text = [
      "Nie mogę potwierdzić treści tego orzeczenia.",
      "",
      "Wykonane: V-SYG-0, verify_case_reference → OUT_OF_SCOPE (captcha sn.pl), search_case_law (SAOS, SN, BAZA) → brak trafienia, web_search → trop R2B.",
      "Status wg prawny-router-v3/references/HARD-GATES-ORZECZNICTWO.md: ⚠️ NIEPOTWIERDZONE.",
      "Aplikacja skierowała tę sprawę do `orzeczenia-sadowe-v2`; dociągnąłem `dr-04-prawo-pracy-zus-swiadczenia/SKILL.md`.",
      "Art. 484 § 2 KC pozwala zmniejszyć karę umowną."
    ].join("\n");
    const out = withoutQualityGateLines(text);
    expect(out).toContain("Nie mogę potwierdzić");
    expect(out).toContain("Art. 484 § 2 KC");
    expect(out).not.toMatch(/verify_case_reference|HARD-GATES|dr-04-prawo/u);
    expect(isWorkTraceLine("Sąd pracy (art. 476 § 1 KPC) jest właściwy; DR-04 to dziedzina.")).toBe(false);
  });
  it("ślad pracy z testu SDI 8/12: linia „Ślad: PRIMARY …”, „Faza 1-Z”, „Oś sporu”, nazwy narzędzi w tabeli", () => {
    const answer = [
      "Nie mogę teraz powiedzieć, o czym jest orzeczenie SN o sygn. SDI 8/12.",
      "",
      "| Źródło | Wynik |",
      "|---|---|",
      "| sn.pl (`verify_case_reference`) | HTTP 403 |",
      "| SAOS (`search_case_law`, courtType=SUPREME) | brak odpowiedzi |",
      "",
      "2. Porównam brzmienie (`verify_legal_reference` z datą z 2012 r.) z dzisiejszym.",
      "Faza 1-Z: brak trafienia, nic nie dopasowywałem na siłę.",
      "CN-GATE",
      "Oś sporu 1: brak → norma centralna: brak",
      "Ślad: PRIMARY orzeczenia-sadowe-v2, Faza 1-0 A (sygnatura znana).",
      "Aplikacja skierowała tę sprawę do `orzeczenia-sadowe-v2`."
    ].join("\n");
    const plain = withoutQualityGateLines(answer);
    expect(plain).toContain("| sn.pl (sprawdzenie sygnatury) | HTTP 403 |");
    expect(plain).toContain("| SAOS (wyszukiwarka orzeczeń, courtType=SUPREME) | brak odpowiedzi |");
    expect(plain).toContain("Porównam brzmienie (sprawdzenie przepisu w ELI z datą z 2012 r.) z dzisiejszym.");
    expect(plain).not.toMatch(/verify_|search_|orzeczenia-sadowe-v2|Faza 1|Oś sporu|CN-GATE|PRIMARY/u);
    expect(plain).toContain("Nie mogę teraz powiedzieć");
  });
  it("REM-GATE: braki i pokrycie widoczne pod polskimi etykietami, „⬛ BLOKADA” to luka (SDI 8/12, 2026-11-15)", () => {
    const answer = [
      "Albo wklej lub wgraj tekst orzeczenia.",
      "",
      "REM-GATE",
      "REM-0 próby: 1 powołanie ⚠️. Odzyskano 0.",
      "  - sn.pl (`verify_case_reference`, konektor `sn`): HTTP 403",
      "  → ⚠️ [NIEWERYFIKOWANE], status OUT_OF_SCOPE",
      "REM-1 oddalenia: 0 oddalonych roszczeń, więc parowanie alternatyw nie dotyczy.",
      "REM-2 braki: 1 pozycja ⬛ (treść orzeczenia).",
      "  → ⬛ BLOKADA. Dokument zamykający lukę to tekst urzędowy z sn.pl.",
      "REM-3 soft law: brak obszarów opartych na instrumentach miękkich.",
      "REM-4 pokrycie:",
      "  - identyfikacja repertorium: CIENKA. Wynika z routingu.",
      "  - ślad prób i ścieżki odblokowania: PEŁNA",
      "",
      "---",
      "⚖️ **Zastrzeżenie:** Niniejsza analiza ma charakter informacyjny."
    ].join("\n");
    const plain = withoutQualityGateLines(answer);
    expect(plain).not.toMatch(/REM-|BLOKADA|CIENKA|PEŁNA|verify_/u);
    expect(plain).toContain("**Braki i pokrycie źródłami**");
    expect(plain).toContain("**Sprawdzone źródła:** 1 powołanie ⚠️. Odzyskano 0.");
    expect(plain).toContain("  - sn.pl (sprawdzenie sygnatury, konektor `sn`): HTTP 403");
    expect(plain).toContain("**Braki:** 1 pozycja ⬛ (treść orzeczenia).");
    expect(plain).toContain("  → ⬛ LUKA. Dokument zamykający lukę to tekst urzędowy z sn.pl.");
    expect(plain).toContain("**Pokrycie źródłami:**");
    expect(plain).toContain("  - identyfikacja repertorium: słabe. Wynika z routingu.");
    expect(plain).toContain("  - ślad prób i ścieżki odblokowania: pełne");
    expect(plain).not.toMatch(/Oddalone|Akty niewiążące/u);
    expect(plain).toContain("Albo wklej lub wgraj tekst orzeczenia.");
    expect(plain).toContain("⚖️ **Zastrzeżenie:**");
  });
  it("goła etykieta „CN-GATE” z pustym wierszem przed listą: lista znika (art. 245 KK, 2026-11-15)", () => {
    const answer = [
      "Chroniona osoba może być m.in. świadkiem.",
      "CN-GATE",
      "",
      "* czasowy: TAK — wskazane brzmienie obowiązuje;",
      "* podmiotowy: TAK — przepis obejmuje uczestników;",
      "",
      "WYJ-GATE",
      "",
      "* S1 sąsiedztwo przepisu: nie wskazano dodatkowych jednostek;",
      "* S4 przepisy przejściowe: nie dotyczą.",
      "",
      "To ogólne wyjaśnienie przepisu."
    ].join("\n");
    const plain = withoutQualityGateLines(answer);
    expect(plain).not.toMatch(/czasowy: TAK|podmiotowy|S1 sąsiedztwo|S4 przepisy|CN-GATE|WYJ-GATE/u);
    expect(plain).toContain("Chroniona osoba może być m.in. świadkiem.");
    expect(plain).toContain("To ogólne wyjaśnienie przepisu.");
  });

  it("keeps one bold around a REM label the model already put in bold (X P 19/26, 2026-12-22)", () => {
    const plain = withoutQualityGateLines(["REM-GATE:", "- **REM-0:** sn.pl HTTP 403.", "- **REM-2 Braki:** stan sprawy karnej."].join("\n"));
    expect(plain).toContain("- **Sprawdzone źródła:** sn.pl HTTP 403.");
    expect(plain).toContain("- **Braki:** stan sprawy karnej.");
    expect(plain).not.toContain("****");
  });

  it("REM-1 i zamknięte REM-2 nie trafiają do odpowiedzi, otwarta luka zostaje (LawBenchmark, 2026-12-31)", () => {
    const closed = [
      "Tak, potrzebna jest zgoda.",
      "",
      "REM-GATE",
      "REM-1: zamiast klauzuli „bez ograniczeń” odrębny pozew przeciwko małżonkowi.",
      "REM-2: brak informacji o zgodzie rozstrzygnięty wariantowo (pkt 1 i 2).",
      "REM-4: zgoda – PEŁNA; termin — CIENKA."
    ].join("\n");
    const plain = withoutQualityGateLines(closed);
    expect(plain).not.toMatch(/Oddalone|odrębny pozew|wariantowo|PEŁNA|CIENKA|REM-/u);
    expect(plain).toContain("zgoda – pełne; termin — słabe.");
    for (const gap of ["data doręczenia nieznana.", "⬛ treść aneksu; reszta rozstrzygnięta wariantowo.", "termin 21 dni jest blokadą dopuszczalności."])
      expect(withoutQualityGateLines(`Odpowiedź.\n\nREM-GATE\nREM-2: ${gap}`)).toContain(gap.slice(-20));
  });
  it("blok złożony z samych zamkniętych wierszy nie zostawia nagłówka", () => {
    const plain = withoutQualityGateLines("Odpowiedź.\n\nREM-GATE\nREM-1: 2 oddalone, alternatywy wskazane.\nREM-2: nie dotyczy.");
    expect(plain).not.toMatch(/Braki i pokrycie|alternatywy|nie dotyczy/u);
  });
  it("tabela bramki CN z własnym nagłówkiem znika, tabela merytoryczna zostaje", () => {
    const plain = withoutQualityGateLines(
      [
        "## Wnioski", "", "| Roszczenie | Podstawa |", "|---|---|", "| zapłata | umowa |", "",
        "## Aneks: kontrola podstaw", "", "| Oś | CN-1 czas | CN-2 podmiot |", "|---|---|---|", "| zapłata | TAK | TAK |", "",
        "## Kontrola normy, wyjątków i środków", "", "**CN-GATE**", "", "| Oś | CN-1 czas |", "|---|---|", "| Media | TAK |", "",
        "## Kontrola sądowa decyzji", "", "Skargę wnosi się do sądu."
      ].join("\n")
    );
    expect(plain).not.toMatch(/CN-|Aneks|Kontrola normy/u);
    expect(plain).toContain("| zapłata | umowa |");
    expect(plain).toContain("## Kontrola sądowa decyzji");
  });
  it("zdanie robocze modelu znika, zdanie o czynnościach klienta zostaje", () => {
    const plain = withoutQualityGateLines("Sprawdziłem przepisy i rozporządzenia w ELI, podsumowuję wynik.\n\nSprawdziłem umowę i nie ma w niej terminu.");
    expect(plain).not.toContain("podsumowuję");
    expect(plain).toContain("nie ma w niej terminu");
  });
});

describe("zdanie o bramkach, które nie mają zastosowania", () => {
  const shown = (content: string) => visibleContent({ role: "assistant", content }, false).trim();
  it("znika, a powód przed nim zostaje", () => {
    expect(shown("Nie rozstrzygam kwestii prawnych, dlatego bloki CN-GATE, WYJ-GATE i REM-GATE nie mają tu zastosowania.")).toBe("Nie rozstrzygam kwestii prawnych.");
    expect(shown("Nie powołuję przepisów. Z tego powodu bloki CN-GATE, WYJ-GATE i REM-GATE nie mają tu zastosowania.")).toBe("Nie powołuję przepisów.");
    expect(shown("Art. 5 KC nie ma tu zastosowania.")).toBe("Art. 5 KC nie ma tu zastosowania.");
  });
});

describe("kody kroków i trybów oceny dowodów", () => {
  it("krok z małą literą w kodzie ma samą nazwę", () => {
    expect(plainStepLabel("AD-KROK0a-MODE — Wybór trybu analizy", false)).toBe("Wybór trybu analizy");
    expect(plainStepLabel("krok PRE-W1a.4-Lista załączników", false)).toBe("krok Lista załączników");
    expect(plainStepLabel("AU-F0 — Intake: tryb (INTAKE-GAP)", false)).toBe("Intake: tryb");
    expect(plainStepLabel("AD-KROK0a-MODE — Wybór trybu analizy", true)).toBe("AD-KROK0a-MODE — Wybór trybu analizy");
  });
  it("tryb i kontrola kompletności są nazwane słowami", () => {
    const shown = (content: string) => visibleContent({ role: "assistant", content }, false).trim();
    expect(shown("MODE=B+C (dwustronny + przygotowanie). Tryb dominujący: B.")).toBe("dwustronny + przygotowanie. Tryb dominujący: B.");
    expect(shown("Nie uruchamia to trybu MODE=A.")).toBe("Nie uruchamia to trybu „analiza jednej strony”.");
    expect(shown("Wynik SD-VER: skan zamknięty z brakami.")).toBe("Wynik kontroli kompletności: skan zamknięty z brakami.");
  });

  it("tabela wewnętrznych kroków i nagłówek bez treści nie są pokazywane", () => {
    const table = "Tekst.\n\n| Punkt | Status |\n|---|---|\n| AU-F0 | ✅ tryb |\n| AU-GAP | ✅ braki |\n| AU-STRIP | ✅ czysto |\n\nKoniec.";
    expect(withoutQualityGateLines(table)).toBe("Tekst.\n\nKoniec.");
    for (const heading of ["## Ślad kroków", "**Ślad kroków**"]) expect(withoutQualityGateLines(table.replace("Tekst.", `Tekst.\n\n${heading}`))).toBe("Tekst.\n\nKoniec.");
    expect(withoutQualityGateLines(table.replace("✅ braki", "⛔ brak danych"))).toContain("brak danych");
    expect(withoutQualityGateLines("## 7. Relacje\nTreść.\n\n## 8. Bramki\n**CN-GATE:** czasowy – tak\n\n## 9. Założenia\nZ-1.")).not.toContain("Bramki");
    expect(withoutQualityGateLines("## 7. Relacje\n### Umowa\nTreść.\n**CN-GATE:** tak")).toContain("## 7. Relacje\n### Umowa");
  });

  it("leaves out the list of a REM line that is left out, and keeps the next one", () => {
    const shown = withoutQualityGateLines("**REM-GATE**\n- **REM-0:** przepisy odczytane u źródła\n- **REM-1:** roszczenia i warianty:\n  - Sąd uzna karę → żądanie zmniejszenia\n- **REM-4:** kara: PEŁNA");
    expect(shown).not.toContain("Sąd uzna karę");
    expect(shown).toContain("Pokrycie źródłami");
  });
});
