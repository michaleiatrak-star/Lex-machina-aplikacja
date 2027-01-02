import { describe, expect, it } from "vitest";
import { coverageRequest, documentUnits, factMatrixPrompt, factRows, recordFactRequest, recordFacts } from "../src/fact-matrix.js";
import { factsToSettle, settleCorrection, settleKind, settlePrompt, unsettledFacts } from "../src/facts-to-settle.js";
import { LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";

const receipt = { documentId: "D01", label: "pokwitowanie", chunks: [{ index: 0, text: "Potwierdzam odbiór 40 okien. Stanu szyb nie sprawdzałem.\n\nNa mediację się nie zgadzamy.\n\nDostawa odbyła się 4 marca." }] };
const record = "D01 — pokwitowanie";
const units = documentUnits([receipt])!;
const reply = [
  { temat: "dostawa okien", cecha: "data", wartosc: "4 marca", cytat: "Dostawa odbyła się 4 marca" },
  { temat: "dostawa okien", cecha: "odbiór", wartosc: "40 okien", cytat: "Potwierdzam odbiór 40 okien", waga: "PRZYZNANIE", kto: "kierownik" },
  { temat: "dostawa okien", cecha: "zakres potwierdzenia", wartosc: "stan szyb niesprawdzony", cytat: "Potwierdzam odbiór 40 okien. Stanu szyb nie sprawdzałem.", waga: "zastrzezenie", kto: "kierownik" },
  { temat: "mediacja", cecha: "stanowisko", wartosc: "odmowa", cytat: "Na mediację się nie zgadzamy", waga: "ODMOWA", kto: "pozwana" },
  { temat: "mediacja", cecha: "stanowisko", wartosc: "zmyślone", cytat: "mediacja jest stratą czasu", waga: "ODMOWA", kto: "pozwana" }
].map((item) => JSON.stringify(item)).join("\n");
const { facts, dropped } = recordFacts(reply, record, units);
const items = factsToSettle(facts);

describe("facts a pleading may not pass over in silence", () => {
  it("the document's description asks for them, a witness's does not", () => {
    const topics = [{ topic: "dostawa okien", attributes: ["data"], records: [] }];
    for (const word of ["ZASTRZEŻENIE", "PRZYZNANIE", "ODMOWA", "ZANIECHANIE"]) {
      expect(recordFactRequest(record, units, topics, "documents").system).toContain(word);
      expect(coverageRequest(record, units, topics).system).toContain(word);
      expect(recordFactRequest(record, units, topics, "witness").system).not.toContain(word);
    }
  });

  it("only checked quotes, one number for one passage, the fuller quote kept", () => {
    expect(dropped).toBe(1);
    expect(items.map((item) => [item.id, item.kind, item.who])).toEqual([["FR-1", "ZASTRZEŻENIE", "kierownik"], ["FR-2", "ODMOWA", "pozwana"]]);
    expect(items[0]!.fact.quote).toContain("Stanu szyb nie sprawdzałem");
    expect(facts[0]).not.toHaveProperty("settle");
    expect(settleKind("przyznanie")).toBe("PRZYZNANIE");
    expect(settleKind("ważne")).toBeUndefined();
    expect(factMatrixPrompt("", factRows(facts), 0, "documents")).toContain("stan szyb niesprawdzony");
  });

  it("the prompt gives the three ways; a pseudonym in the sentence is not to be guessed", () => {
    const prompt = settlePrompt(items);
    expect(prompt).toContain("FR-2 · ODMOWA · pozwana");
    expect(prompt).toContain("Rozliczenie faktów z dokumentów");
    expect(prompt).not.toContain("anonimizacja");
    const masked = [{ ...items[0]!, fact: { ...items[0]!.fact, quote: "z części [PII:PERSON:0007] nie sprawdzałam" } }];
    expect(settlePrompt(masked)).toContain("nie zgaduj");
    expect(settlePrompt([])).toBe("");
  });

  it("silence is found; a number in the table or the sentence in the letter settles the fact", () => {
    const silent = "Pozwana potwierdziła odbiór wszystkich okien.\n\nPowód proponował rozmowy.";
    expect(unsettledFacts(silent, items).map((item) => item.id)).toEqual(["FR-1", "FR-2"]);
    expect(unsettledFacts(`${silent}\n| FR-1 | b | pkt II |\n| FR-2 | a | koszty |`, items)).toEqual([]);
    expect(unsettledFacts(`${silent}\nFR-1–FR-2: rozliczone`, items)).toEqual([]);
    expect(unsettledFacts(`${silent}\nKierownik potwierdził odbiór 40 okien, lecz zaznaczył, że stanu szyb nie sprawdził.`, items).map((item) => item.id)).toEqual(["FR-2"]);
    expect(unsettledFacts(`${silent}\nFR-12`, items)).toHaveLength(2);
    expect(settleCorrection([items[1]!])).toContain("Na mediację się nie zgadzamy");
  });
});

describe("a letter that ends a sentence is no initial", () => {
  it.skipIf(!process.env.LEX_NER_PYTHON)("\"z części A. Cen nie\" stays whole; people after a label are masked", async () => {
    const recognizer = new LocalGazetteerRecognizer();
    const persons = async (text: string) => (await recognizer.recognize(text)).filter((span) => span.kind === "PERSON").map((span) => span.value);
    for (const text of ["Potwierdzam ilości z części A. Cen nie sprawdzałam.", "Prace z pkt B. Brak odbioru.", "Dotyczy wariantu C. Termin upływa 5 maja."]) {
      expect(await persons(text), text).toEqual([]);
    }
    for (const text of ["Mieszka w budynku A. Kowalski widział zdarzenie.", "W lokalu C. Lis zeznał, że drzwi były otwarte.", "Świadek A. Cen nie przyszedł.", "Umowę z klatki B. Zięba podpisał w maju.", "Świadek A. Cen zeznał. Ilości z części A. Cen nie sprawdzał."]) {
      expect((await persons(text)).length, text).toBeGreaterThan(0);
    }
  }, 60_000);
});
