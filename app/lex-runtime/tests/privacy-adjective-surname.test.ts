import { describe, expect, it } from "vitest";
import { LocalGazetteerRecognizer } from "../src/privacy/gazetteer-ner.js";

// Test report of 0.2.61: the given name was hidden and the surname beside it stayed readable.
describe.skipIf(!process.env.LEX_NER_PYTHON)("a surname that is an ordinary adjective", () => {
  const found = async (text: string) =>
    (await new LocalGazetteerRecognizer().recognize(text)).filter((item) => item.kind === "PERSON").map((item) => text.slice(item.start, item.end));

  it.each([
    ["Pan ZENON TESTOWY podpisał. Zdaniem Testowego dług nie istnieje.", ["ZENON TESTOWY", "Testowego"]],
    ["Pełnomocnictwo Haliny Zielnej z dnia 3 marca", ["Haliny Zielnej"]],
    ["Dawid Prawny złożył pismo.", ["Dawid Prawny"]]
  ])("%s", async (text, names) => expect(await found(text)).toEqual(names));

  it.each(["WYDANIE BRONI PALNEJ", "CELE ZWIĄZANE Z UMOWĄ", "Marek wniósł pozew. Nowy termin wyznaczono."])("not a surname: %s", async (text) =>
    expect((await found(text)).filter((name) => /\s|Nowy/u.test(name))).toEqual([]));

  it("the same adjective before its noun is the ordinary word", async () => {
    expect(await found("Dawid Prawny złożył pismo. Prawny termin minął.")).toEqual(["Dawid Prawny"]);
  });
});
