import { describe, expect, it } from "vitest";
import { answerDocumentMarkup } from "../src/answer-document.js";

// The frame of pisma-proste-v2/M9 around a demand (invented parties, run of 2026-12-26).
const answer = (end: string) => `Wezwanie jest gotowe.

════════ TREŚĆ PISMA ════════

Leszno, dnia 28 grudnia 2026 r.

**Wierzyciel:**
Trakt Leszczyna sp. z o.o.
ul. Spedycyjna 8, 64-100 Leszno

**WEZWANIE DO ZAPŁATY**

Wzywamy do zapłaty kwoty 9 840,00 zł w terminie 7 dni od dnia doręczenia wezwania.

Irena Sokół
Prezes Zarządu

Załączniki:
1. Kopia faktury.

${end}

## Relacje między postanowieniami

Notatka tylko dla prawnika.`;

describe("the letter inside the skill's frame", () => {
  it.each(["════════ KONIEC PISMA ════════", "=== KONIEC PISMA ===\n\n## CZĘŚĆ ROBOCZA (nie wysyłać)"])("the file ends at %s", (end) => {
    const file = answerDocumentMarkup(answer(end))!;
    expect(file.letter).toBe(true);
    expect(file.markup).toContain("WEZWANIE DO ZAPŁATY");
    expect(file.markup).toContain("Kopia faktury");
    expect(file.markup).not.toMatch(/TREŚĆ PISMA|KONIEC PISMA|═|Notatka/u);
  });
});

describe("the contract an answer holds", () => {
  const contract = "§ 1. Przedmiot umowy\n\nWykonawca stworzy system zamówień dla 24 sklepów Zamawiającego, zgodnie ze specyfikacją stanowiącą załącznik nr 1 do umowy.\n\n## Weryfikacja\n\nZamawiający sprawdza każdy etap w terminie 10 dni roboczych od dnia przekazania i podpisuje protokół odbioru.";
  it.each([
    ["between the marked lines", `Poprawiłem umowę.\n\n=== TEKST UMOWY ===\n# UMOWA WDROŻENIOWA NR 8/2026\n\n## ${contract}\n=== KONIEC TEKSTU UMOWY ===\n\n## Zmiany\n\nNotatka dla Zamawiającego.`],
    ["from its title to the next heading of the same rank", `# UMOWA WDROŻENIOWA NR 8/2026\n\n## ${contract}\n\n# Uwagi do projektu\n\nNotatka dla Zamawiającego.`]
  ])("%s", (_name, text) => {
    const file = answerDocumentMarkup(text)!;
    expect(file.contract).toBe(true);
    expect(file.markup).toContain("@TYTUL: UMOWA WDROŻENIOWA NR 8/2026");
    // A section of the contract with a working note's name stays in it.
    expect(file.markup).toContain("protokół odbioru");
    expect(file.markup).not.toMatch(/Notatka|TEKST|Poprawiłem/u);
  });

  it("an analysis that names a contract is no contract", () => {
    expect(answerDocumentMarkup("# Analiza umowy nr 8/2026\n\nUmowa zawiera dwie sprzeczności, które trzeba usunąć przed podpisaniem. ".padEnd(320, "Ryzyko dotyczy terminu. "))?.contract).toBeUndefined();
  });
});
