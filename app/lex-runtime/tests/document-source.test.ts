import { describe, expect, it } from "vitest";
import { registerBlock, updateRegister } from "../src/case-register.js";
import { signaturesIn } from "../src/court-of-signature.js";
import { processDocumentCitationMarkers } from "../src/document-citations.js";
import { classifyDocument, documentProvenance, provenanceOfLabel, recognisedDocumentsPrompt } from "../src/document-kind.js";
import { isFormula, isSumOf, moneyValue, sourceFigures, unusedSourceDocuments, writtenMoney } from "../src/document-source.js";
import { detectLegalReferences } from "../src/finalization-gate.js";
import { registryConsistencyText } from "../src/privacy/registry-enrichment.js";

const attachment = (documentId: string, text: string) => ({ documentId, sharedKey: true, chunks: [{ index: 0, pageStart: 1, pageEnd: 1, text }] }) as never;
const linkedTo = (answer: string, documents: Record<string, string>) =>
  processDocumentCitationMarkers(answer, Object.entries(documents).map(([id, text]) => attachment(id, text)));

// Different trades and courts: the kind is read from the title and the build, never from the subject.
const KINDS: Array<[string, string, string]> = [
  ["PROTOKOL", "ZRODLO", "[STRONA 1] Wykonawca Sp. z o.o. ul. Leśna 4 PROTOKÓŁ KOŃCOWY OSUSZANIA Data: 29.10.2026 Urządzenia: 3"],
  ["PROTOKOL", "ZRODLO", "Protokół zdawczo-odbiorczy lokalu\nStan licznika wody 214 m3, ściany bez uszkodzeń."],
  ["PROTOKOL", "ZRODLO", "PROTOKÓŁ POWYPADKOWY nr 3/2026 Poszkodowany pracownik magazynu, zdarzenie 4.05.2026"],
  ["OFERTA", "ZRODLO", "Biuro Remont Oferta handlowa KO 12/03/26 Ważna do 8.10.2026. Malowanie 3 200,00 zł"],
  ["OFERTA", "ZRODLO", "Oferta na wykonanie dokumentacji projektowej\nCena netto 18 000 zł, płatność w 14 dni"],
  ["KOSZTORYS", "ZRODLO", "Kosztorys do szkody 55/26\nRobocizna 40 r-g, materiały, razem 7 700,00"],
  ["KOSZTORYS", "ZRODLO", "Warsztat Auto KOSZTORYS NAPRAWY pojazdu, części i robocizna, razem brutto 12 480,00 zł"],
  ["ZESTAWIENIE", "ZRODLO", "Urządzenie | dni | zużycie [kW]\nosuszacz | 20 | 430\nwentylator | 20 | 429,2\nRazem 859,2"],
  ["ZESTAWIENIE", "ZRODLO", "Ewidencja godzin pracy\nstyczeń 184 godz., luty 176 godz.\nRazem 360 godz."],
  ["ZESTAWIENIE", "ZRODLO", "Harmonogram spłaty\nRata 1: 1 250,00 zł, 10.01.2026"],
  ["POTWIERDZENIE_PLATNOSCI", "ZRODLO", "Bank Przykładowy Potwierdzenie wykonania przelewu Kwota 4 000,00 PLN Data 3.02.2026"],
  ["KARTA_OGLEDZIN", "ZRODLO", "KARTA OGLĘDZIN pojazdu, uszkodzony błotnik prawy przedni"],
  ["FAKTURA", "ZRODLO", "FAKTURA VAT nr FV/11/2026 Sprzedawca: A Nabywca: B Do zapłaty 6361,20 wg oferty KO 12/03/26"],
  ["DECYZJA_UBEZPIECZYCIELA", "ROZSTRZYGNIECIE", "Ubezpieczenia S.A. DECYZJA Nr szkody 77/26. Przyznaliśmy odszkodowanie w kwocie 7 700,00 zł."],
  ["DECYZJA", "ROZSTRZYGNIECIE", "DECYZJA\nNa podstawie art. 104 k.p.a. ustalam opłatę.\nPOUCZENIE: od decyzji służy odwołanie; nr szkody nie dotyczy"],
  ["REKLAMACJA", "PISMO", "REKLAMACJA\nW imieniu klienta kwestionuję decyzję. Kosztorys końcowy KO 12/03/26 na 10 000 zł, faktura 6 361,20 zł."],
  ["REKLAMACJA", "PISMO", "Szanowni Państwo, składam reklamację obuwia kupionego 3.02.2026 za 499,00 zł."],
  ["ODPOWIEDZ_NA_REKLAMACJE", "PISMO", "Odpowiedź na reklamację\nNie uznajemy roszczenia o 499,00 zł."],
  ["WEZWANIE", "PISMO", "Wezwanie do zapłaty\nWzywam do zapłaty 4 000,00 zł zgodnie z ofertą i protokołem odbioru."],
  ["POZEW", "PISMO", "POZEW o zapłatę\nPowód wykonał roboty. Oferta handlowa z 3.02.2026, protokół odbioru z 5.03.2026."],
  ["PISMO_STRONY", "PISMO", "Odwołanie od decyzji ubezpieczyciela\nOdwołuję się od decyzji z 4.05.2026 nr szkody 12/26. Żądam 9 000 zł odszkodowania."],
  ["FAKTURA", "ZRODLO", "RACHUNEK nr 14/2026 do umowy zlecenia z dnia 2.03.2026. Kwota brutto 2 400,00 zł"],
  ["ZAMOWIENIE", "ZRODLO", "Zamówienie nr 12/2026\nProszę o dostawę: krzesła 10 szt., razem 2 500,00 zł"],
  ["ZESTAWIENIE", "ZRODLO", "Lista płac za kwiecień 2026\nWynagrodzenie zasadnicze 5 200,00 razem brutto 5 600,00"],
  ["PARAGON", "ZRODLO", "WZ 45/2026 Wydanie zewnętrzne Odbiorca: Firma. Towar: cement 40 szt."],
  ["ZASWIADCZENIE", "ZRODLO", "Szpital Miejski Karta informacyjna leczenia szpitalnego, rozpoznanie: złamanie"],
  ["UMOWA", "ZRODLO", "UMOWA NAJMU\nzawarta w dniu 1.02.2026 pomiędzy stronami\n§ 1 Przedmiot. Protokół zdawczy stanowi załącznik."]
];

describe("kinds of source documents in different matters", () => {
  it.each(KINDS)("%s, %s: %s", (kind, provenance, text) => {
    const found = classifyDocument({ text });
    expect([found.kind, documentProvenance(found)]).toEqual([kind, provenance]);
    expect(provenanceOfLabel(found.label)).toBe(provenance);
  });
  it("a letter that lists documents with a table of sums stays a letter or unrecognised", () => {
    const found = classifyDocument({ text: "Szanowni Państwo,\nkwestionuję rozliczenie. Ilość 20, cena jedn. 5 zł, razem 100,00 zł.\nDomagam się dopłaty." });
    expect(documentProvenance(found)).not.toBe("ZRODLO");
  });
});

describe("sums and quantities", () => {
  it("one value however written", () => {
    for (const text of ["6361,20 zł", "6 361,20", "6.361,20 zł", "6361.20", "PLN 6 361.20", "zł 6361,20"]) expect(writtenMoney(text).map((item) => item.value), text).toEqual(["6361,20"]);
    expect(moneyValue("10 000,00")).toBe("10000");
    expect(writtenMoney("23,00% 859,20 kWh 12,50 godz. rok 2026, nr 4411").length).toBe(0);
  });
  it.each([
    ["Lp. 1 Usługa 5171,71 VAT 1189,49 Razem brutto 6361,20 Zapłacono: 0,00 PLN", ["6361,20", "0"]],
    ["zużycie: Razem 859,20 kWh", ["859,20"]],
    ["styczeń 184 godz., luty 176 godz. Razem 360 godz.", ["360"]],
    ["Przejazd 412 km, trasa Kielce", ["412"]],
    ["odczyt 120 m3, odczyt 134 m3", []],
    ["Razem 23% i razem 3 osoby", []],
    ["Razem brutto 8 553,42. Zapłacono 14.04.2026", ["8553,42"]],
    ["Do zapłaty 10-05-2026 kwota 120,00 zł, termin 5/06/2026", []],
    ["Do zapłaty: 1200,00.", ["1200"]]
  ])("%s", (text, values) => expect(sourceFigures(text).map((item) => item.value)).toEqual(values));
  it("a calculation of the answer", () => {
    expect(isSumOf("16361,20", ["6361,20", "10000", "16361,20"])).toBe(true);
    expect(isSumOf("5000", ["4000", "3000"])).toBe(false);
    expect(isFormula("859,20 kWh × cena z rachunku = ⬛ zł")).toBe(true);
    expect(isFormula("wynagrodzenie płatne w terminie 14 dni – przelewem")).toBe(false);
  });
});

describe("the link at a figure goes to the document that sets it", () => {
  it.each([
    ["Koszt usługi wyniósł 6 361,20 zł.", { pismo: "REKLAMACJA\nFaktura na 6 361,20 zł.", faktura: "FAKTURA nr 1 Sprzedawca A Nabywca B Razem brutto 6361,20" }, "faktura"],
    ["Czynsz wynosi 3 000 zł miesięcznie.", { pozew: "POZEW o zapłatę\nCzynsz 3 000 zł.", umowa: "UMOWA NAJMU\nzawarta w dniu 1.02.2026\nCzynsz: 3 000,00 zł" }, "umowa"],
    ["Zapłacono 4 000 zł.", { wezwanie: "Wezwanie do zapłaty\nDłużnik wpłacił 4 000 zł.", bank: "Potwierdzenie przelewu Kwota 4000,00 PLN" }, "bank"],
    ["Odbiór nastąpił 5 marca 2026 r.", { pozew: "POZEW o zapłatę\nOdbiór 5.03.2026.", odbior: "Protokół odbioru robót\nData: 5.03.2026" }, "odbior"],
    // The sum in its function before the same sum among the rows.
    ["Naprawa kosztowała 1 200,00 zł.", { a: "Zestawienie kosztów pojazdów\nauto A 1 200,00\nauto B 300,00", b: "FAKTURA nr 2 Sprzedawca A Nabywca B Do zapłaty: 1200,00 zł" }, "b"]
  ])("%s", (answer, documents, wanted) => expect(linkedTo(answer, documents as never).citations.map((item) => item.documentId)).toEqual([wanted]));
  it("two sources that both set it: no guess", () => {
    expect(linkedTo("Kwota 900 zł.", { a: "FAKTURA nr 1 Sprzedawca A Nabywca B Razem: 900,00 zł", b: "FAKTURA nr 2 Sprzedawca A Nabywca C Razem: 900,00 zł" }).citations).toEqual([]);
  });
  it("a sum only a letter gives says so; the answer's own total gets no link", () => {
    const letter = { pismo: "REKLAMACJA\nŻądam 6 000 zł i 4 000 zł, razem 10 000 zł." };
    expect(linkedTo("Żądanie obejmuje 6 000 zł.", letter).citations[0]!.label).toContain("podana w piśmie");
    expect(linkedTo("- naprawa: 6 000 zł\n- najem: 4 000 zł\n- łącznie: 10 000 zł", letter).citations.map((item) => item.label).join()).not.toContain("10 000");
  });
});

describe("numbers of papers are no signatures", () => {
  it.each([
    "Oferta handlowa KO 144/09/26 z 24.09.2026", "faktura nr K 12/26", "kosztorys KO 144/09", "zamówienie nr P 7/2026", "umowa nr U 15/26", "protokół końcowy KO 1/02/26", "Polisa nr W 123/25", "wydano wg WZ 45/26"
  ])("%s", (text) => {
    expect(signaturesIn(text)).toEqual([]);
    expect(detectLegalReferences(text).filter((item) => item.kind === "case")).toEqual([]);
  });
  it.each([
    ["wyrok TK K 1/20", "K 1/20"], ["uchwała nr III CZP 12/21", "III CZP 12/21"], ["postanowienie SN II KO 144/09", "II KO 144/09"], ["zgodnie z umową, V ACa 50/21", "V ACa 50/21"],
    ["wyrok nr SK 3/19", "SK 3/19"], ["KIO 512/25", "KIO 512/25"], ["I SA/Wa 123/20", "I SA/Wa 123/20"], ["sygn. akt II FSK 12/24", "II FSK 12/24"]
  ])("%s stays one", (text, signature) => expect(signaturesIn(text).map((item) => item.signature)).toEqual([signature]));
});

describe("quotation marks", () => {
  const documents = { umowa: "UMOWA o dzieło\nzawarta w dniu 1.02.2026\nWynagrodzenie płatne w terminie 14 dni od odbioru dzieła." };
  it("a formula is no quotation, a changed quotation still is one", () => {
    const formula = linkedTo("Zgodnie z dokumentem należy się „859,20 kWh × cena z rachunku = ⬛ zł”.", documents);
    expect(formula.quoteFindings).toMatchObject({ unsourced: 0, mismatched: 0 });
    const marked = linkedTo("„120 godz. × stawka z umowy = ⬛ zł” [[LEXDOC:umowa:0]]", documents);
    expect(marked.quoteFindings.mismatched).toBe(0);
    expect(marked.citations).toHaveLength(1);
    expect(linkedTo("W umowie zapisano: „wynagrodzenie płatne w terminie 30 dni od odbioru dzieła”.", documents).quoteFindings.unsourced).toBe(1);
  });
});

describe("the case register and the recognised materials", () => {
  it("marks what is known from a letter", () => {
    const text = "Roboty odebrano 5 marca 2026 r. bez uwag.";
    const block = registerBlock(updateRegister(null, [
      { documentId: "a", label: "pozew", chunks: [{ index: 0, text }] },
      { documentId: "b", label: "protokół", chunks: [{ index: 0, text: "Odbiór robót nastąpił 6 marca 2026 r. w obecności stron." }] }
    ]), "kiedy odebrano roboty")!;
    expect(block).toContain("[pozew — twierdzenie w piśmie]");
    expect(block).toContain("[protokół]");
  });
  it("gives the figures of the sources, not of the letters", () => {
    const invoice = "FAKTURA nr 1 Sprzedawca A Nabywca B Razem brutto 6361,20";
    const prompt = recognisedDocumentsPrompt([
      { documentId: "f", ...classifyDocument({ text: invoice }), figures: sourceFigures(invoice) },
      { documentId: "r", ...classifyDocument({ text: "REKLAMACJA\nFaktura na 6 361,20 zł" }) }
    ]);
    expect(prompt).toContain("razem brutto: 6361,20 zł");
    expect(prompt).toContain("r: reklamacja — pismo (twierdzenia autora)");
    expect(prompt).toContain("F1B");
  });
});

describe("the reverse review", () => {
  const documents = [
    { label: "faktura", figures: sourceFigures("Razem brutto 6361,20") },
    { label: "zestawienie", figures: sourceFigures("Razem 859,20 kWh") }
  ];
  it("names a source left out of a list of claims, only there", () => {
    expect(unusedSourceDocuments("Wezwanie do zapłaty: 6 361,20 zł i 100 zł odsetek.", documents).map((item) => item.label)).toEqual(["zestawienie"]);
    expect(unusedSourceDocuments("Wezwanie do zapłaty: 6 361,20 zł, 100 zł i energia 859,20 kWh.", documents)).toEqual([]);
    expect(unusedSourceDocuments("Faktura opiewa na 6 361,20 zł, w tym 100 zł rabatu.", documents)).toEqual([]);
    expect(unusedSourceDocuments("Wezwanie do zapłaty: 50 zł i 100 zł.", documents)).toEqual([]);
  });
});

describe("a firm's name against the register", () => {
  const facts = (name: string) => [{ name, krs: "0000012345", sources: ["krs"], checkedAt: "2026-12-29" }] as never;
  it.each([
    ["Towarzystwo Ubezpieczeń i Reasekuracji „PRZYKŁAD”\nS.A., KRS 0000012345", "TOWARZYSTWO UBEZPIECZEŃ I REASEKURACJI \"PRZYKŁAD\" SPÓŁKA AKCYJNA", false],
    ["TUiR „PRZYKŁAD” S.A., KRS 0000012345", "TOWARZYSTWO UBEZPIECZEŃ I REASEKURACJI \"PRZYKŁAD\" SPÓŁKA AKCYJNA", false],
    ["[PII:FIRM:0002] S.A., KRS 0000012345", "ALFA BUDOWA SPÓŁKA AKCYJNA", false],
    ["Beta Handel sp. z o.o., KRS 0000012345", "ALFA BUDOWA SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ", true]
  ])("%s", (paragraph, name, mismatch) => expect(registryConsistencyText(paragraph, facts(name)).includes("inną nazwę")).toBe(mismatch));
});
