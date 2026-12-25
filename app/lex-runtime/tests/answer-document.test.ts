import { describe, expect, it } from "vitest";
import { answerDocumentMarkup, answerLetterMarkup } from "../src/answer-document.js";
import { letterMarkupAst } from "../src/letter-markup.js";
import { legalDocumentPlainText, validateLegalDocumentAst } from "../src/legal-document-ast.js";

// The shape of a pisma-proste answer after "przygotuj dokument": the answer's sentence, the
// title, the parties under it, a heading, the body with a provision's link and its marker, the
// demands, the signer, the skill's report and the disclaimer.
const ANSWER = [
  "Przygotowałem wersję dokumentu na podstawie poprzedniego wyniku, bez dodawania nowych wątków.",
  "",
  "**ODPOWIEDŹ NA WEZWANIE DO ZAPŁATY**",
  "",
  "Jan Kowalski  ",
  "ul. Polna 1, 00-001 Warszawa",
  "",
  "Do:  ",
  "Kancelaria Przykładowa  ",
  "ul. Leśna 2, 00-002 Warszawa",
  "",
  "### Odpowiedź",
  "",
  "W odpowiedzi na pismo z 3 grudnia 2024 r. kwestionuję roszczenie co do zasady i wysokości.",
  "",
  "Kara umowna może zabezpieczać wykonanie zobowiązania niepieniężnego — [art. 483 § 1 KC.](https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=50) ✅ [VER: [art. 483 § 1 KC](https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf#page=50), 2026-10-18]",
  "",
  "Wzywam zatem do:",
  "",
  "1. wycofania żądania zapłaty 60 000 zł;",
  "2. przedstawienia wyliczenia kwoty 60 000 zł.",
  "",
  "Jan Kowalski",
  "",
  "### Status dokumentu",
  "",
  "- Podstawowe przepisy zostały zweryfikowane.",
  "",
  "⚖️ Ważna informacja: Niniejsza analiza ma charakter wyłącznie informacyjny."
].join("\n");

describe("a letter of a chat answer as a file, without a model turn", () => {
  it("keeps the letter's wording: title, parties, heading, body, demands and signer; drops the answer's sentence, the report and the disclaimer", () => {
    const markup = answerLetterMarkup(ANSWER)!;
    expect(markup).toContain("@TYTUL: ODPOWIEDŹ NA WEZWANIE DO ZAPŁATY");
    expect(markup).toContain("@NADAWCA:\nJan Kowalski\nul. Polna 1, 00-001 Warszawa");
    expect(markup).toContain("@ADRESAT:\nKancelaria Przykładowa\nul. Leśna 2, 00-002 Warszawa");
    expect(markup).toContain("@SEKCJA: Odpowiedź");
    expect(markup).toContain("@PODPIS:\nJan Kowalski");
    expect(markup).not.toMatch(/Przygotowałem|Status dokumentu|zweryfikowane|Ważna informacja|https:/u);

    const ast = letterMarkupAst(markup, { documentType: "letter", styleProfile: "lex-office-tnr-v1" });
    const validated = validateLegalDocumentAst(ast, []);
    expect(validated.aliasesUsed).toEqual([]);
    const text = legalDocumentPlainText(validated.ast);
    expect(text).toContain("niepieniężnego — art. 483 § 1 KC. ✅ [VER: art. 483 § 1 KC, 2026-10-18]");
    expect(text).toContain("wycofania żądania zapłaty 60 000 zł;");
    expect(validated.ast.blocks.find((block) => block.type === "list")).toMatchObject({ ordered: true });
    expect(validated.ast.blocks.at(-1)).toMatchObject({ type: "signature" });
  });

  it("the skills' control blocks after the letter are not sent to the addressee (live test 2026-12-23)", () => {
    const letter = "Można przygotować wezwanie.\n\n### Projekt wezwania\n\n**OSTATECZNE WEZWANIE DO ZAPŁATY**\n\nWzywam Panią do zapłaty **10 000 zł** w terminie 14 dni.\n\n**Jan Testowy**\n\n";
    for (const tail of ["### CN-GATE\n\n- **CN-1 czasowy:** TAK — daty.\n\n### REM-GATE\n\n- **REM-0:** brak.", "**Ślad routingu:** tryb PRAWNIK; wersja routera 3.89.", "To informacja prawna, nie porada ani opinia prawna.", "---"]) {
      const markup = answerDocumentMarkup(letter + tail)!;
      expect(markup.letter).toBe(true);
      expect(markup.markup).not.toMatch(/GATE|CN-1|REM-0|routing|informacja prawna|Projekt wezwania|---/u);
      expect(markup.markup).toContain("@PODPIS:\nJan Testowy");
    }
    expect(answerDocumentMarkup("**WEZWANIE DO ZAPŁATY**\n\nInformacja o długu stanowi załącznik.\n\nNiniejsze wezwanie ma charakter ostateczny.\n\nJan Testowy")!.markup).toContain("Niniejsze wezwanie ma charakter ostateczny.");
  });

  it("a section label of the skill's contract (## TREŚĆ PISMA) is neither the title nor a line of the letter", () => {
    const markup = answerLetterMarkup(
      "## TREŚĆ PISMA\n\nKraków, dnia 21 października 2026 r.\n\n**Wierzyciel:**\nTeodor Wiśniowiecki\nul. Jaworzyńska 5, 30-001 Kraków\n\n**Dłużnik:**\nKazimierz Pietrzykowski\nul. Sobiesławska 12, 31-147 Kraków\n\n**WEZWANIE DO ZAPŁATY**\n\nWzywam do zapłaty kwoty 40 000 zł w terminie 7 dni.\n\nZ poważaniem\n\nTeodor Wiśniowiecki\n\n## UWAGI PRAKTYCZNE\n- Wyślij listem poleconym."
    )!;
    expect(markup).toContain("WEZWANIE DO ZAPŁATY");
    expect(markup).not.toContain("TREŚĆ PISMA");
    expect(markup.indexOf("Kraków, dnia")).toBeLessThan(markup.indexOf("WEZWANIE DO ZAPŁATY"));
  });

  it("a long section title written as a plain line is a section, a numbered demand is not", () => {
    const markup = answerLetterMarkup(
      "Kraków, dnia 21 października 2026 r.\n\nPowód: Teodor Wiśniowiecki\n\nODPOWIEDŹ NA POZEW\n\nWnoszę o:\n\nI. oddalenie powództwa w całości;\n\nIV. Odpowiedzialność za wylanie z pomieszczenia jest wyłączona w tej sprawie\n\nSzkoda nastąpiła z winy osoby trzeciej."
    )!;
    expect(markup).toContain("@SEKCJA: IV. Odpowiedzialność za wylanie");
    expect(markup).not.toContain("@SEKCJA: I. oddalenie");
  });

  it("finds no letter in an answer without a title in capitals", () => {
    expect(answerLetterMarkup("Kara umowna może zabezpieczać wyłącznie zobowiązanie niepieniężne.\n\nCzy mam przygotować pismo?")).toBeNull();
  });

  it("takes a signer of a company (\"(podpis)\", the name, \"Prezes Zarządu … sp. z o.o.\") as the signature", () => {
    const markup = answerDocumentMarkup("Sąd Okręgowy w Poznaniu\n\nPowód: Lumen sp. z o.o.\n\nPozwany: Sowa sp. z o.o.\n\nPOZEW O ZAPŁATĘ\n\nWnoszę o zapłatę 100 zł.\n\nMając na uwadze powyższe, wnoszę jak na wstępie.\n\n(podpis)\nHalina Wesoła\nPrezes Zarządu Lumen sp. z o.o.\n\nZałączniki:\n1. Umowa")!.markup;
    expect(markup).toContain("@PODPIS:\nHalina Wesoła\nPrezes Zarządu Lumen sp. z o.o.\n@ZALACZNIKI:");
  });

  it("a place and date line and the sender above the title stay in their order", () => {
    const markup = answerLetterMarkup(
      ["Warszawa, dnia 1 października 2026 r.", "", "Jan Kowalski", "ul. Polna 1, 00-001 Warszawa", "", "WEZWANIE DO ZAPŁATY", "", "Wzywam do zapłaty kwoty 1 000 zł w terminie 7 dni.", "", "Z poważaniem", "", "Jan Kowalski"].join("\n")
    )!;
    expect(markup.split("\n").filter((line) => line.startsWith("@"))).toEqual(["@MIEJSCE_DATA: Warszawa, dnia 1 października 2026 r.", "@NADAWCA:", "@TYTUL: WEZWANIE DO ZAPŁATY", "@PODPIS:"]);
    expect(markup).toContain("Z poważaniem");
  });

  it("takes a place still to fill in (\"⬛ [UZUPEŁNIJ: miejscowość], dnia …\") as the letter's place and date", () => {
    const markup = answerLetterMarkup(
      "⬛ [UZUPEŁNIJ: miejscowość], dnia 17 grudnia 2026 r.\n\nSąd Okręgowy w Katowicach\nX Wydział Pracy\n\n**PISMO PRZYGOTOWAWCZE POWODA**\n\nPowód wnosi o oddalenie wniosku pozwanych i przeprowadzenie dowodu z dokumentów.\n\nJan Kowalski"
    )!;
    expect(markup).toContain("@MIEJSCE_DATA: ⬛ [UZUPEŁNIJ: miejscowość], dnia 17 grudnia 2026 r.");
    // A pleading's court is the addressee.
    expect(markup).toContain("@ADRESAT:\nSąd Okręgowy w Katowicach\nX Wydział Pracy");
  });

  it("leaves the chat's links to the case's passages out of the file", () => {
    const markup = answerDocumentMarkup(
      "Sąd Okręgowy w Katowicach\nX Wydział Pracy\n\nPowód: Jan Kowalski\n\nPozwany: Adam Nowak\n\nPISMO PRZYGOTOWAWCZE POWODA\n\nPozwany przyznał doręczenie pisma [[LEXDOCREF:docref_2]] w odpowiedzi na pozew.\n\nJan Kowalski\n(podpis)"
    )!;
    expect(markup.markup).toContain("Pozwany przyznał doręczenie pisma w odpowiedzi na pozew.");
    expect(markup.markup).not.toContain("LEXDOCREF");
  });
});

describe("a pipeline step's answer", () => {
  const letter = "Poznań, 25 grudnia 2026 r.\n\nPOZEW O ZAPŁATĘ\n\nWnoszę o zasądzenie 122 040 zł.\n\nUZASADNIENIE\n\nStrony zawarły umowę.\n\nAnna Wzorcowa";
  const step = (id: string, text: string) => `## [${id}] Krok\n\nWykonane: analiza kroku.\n\n✅ CHECKPOINT [${id}] — ZAMKNIĘTY\n\n=== PISMO ===\n${text}\n=== KONIEC PISMA ===\n`;

  it("gives a file of the marked letter only, whole, the last one of joined steps", () => {
    const { markup, letter: isLetter } = answerDocumentMarkup(`${step("CP-PODMIOT", letter.replace("122 040", "1"))}\n${step("CP-QUALITY", letter)}\nKONTROLA FORMY I CYTATÓW\n\nForma pisma: bez błędów.`)!;
    expect(isLetter).toBe(true);
    expect(markup).toContain("@TYTUL: POZEW O ZAPŁATĘ");
    expect(markup).toContain("Wnoszę o zasądzenie 122 040 zł.");
    expect(markup).not.toMatch(/CHECKPOINT|===|KONTROLA|zasądzenie 1 zł/u);
  });

  it.each(["POZEW O ZAPŁATĘ", "POZEW O ROZWÓD", "SKARGA O WZNOWIENIE"])("knows the title %s", (title) => {
    expect(answerLetterMarkup(`${title}\n\nWnoszę jak niżej.\n\nAnna Wzorcowa`)).toContain(`@TYTUL: ${title}`);
  });
});
