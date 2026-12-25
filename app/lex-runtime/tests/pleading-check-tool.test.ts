import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PLEADING_CHECK_TOOL, PleadingCheckToolRuntime } from "../src/pleading-check-tool.js";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const letter = "Pozwany oświadczył w wiadomości: oddam wszystko do końca września.";
const page = (index: number, text: string) => ({ index, pageStart: index, pageEnd: index, text });
const documents = [{ documentId: "doc_a", chunks: [...Array.from({ length: 7 }, (_, i) => page(i + 1, `Strona ${i + 1}.`)), page(8, letter)] }];

function runtime(options: { draft?: string; answer?: (message: string) => string; documents?: typeof documents } = {}) {
  const messages: string[] = [];
  const checks = new PleadingCheckToolRuntime({
    gateway: {
      stream: async (_provider: unknown, params: { messages: Array<{ content: string }> }) => {
        messages.push(params.messages[0]!.content);
        return { fullText: options.answer?.(params.messages[0]!.content) ?? "[]" };
      }
    } as never,
    provider: "anthropic",
    model: "claude-test",
    localDocuments: options.documents ?? documents,
    aliasText: (_id, text) => text,
    ...(options.draft ? { draft: options.draft } : {})
  });
  const call = async (input: Record<string, unknown>) => JSON.parse((await checks.runTools([{ id: "1", name: PLEADING_CHECK_TOOL, input }]))[0]!.content);
  return { checks, call, messages };
}

describe("the skills' pleading check scripts in the application", () => {
  it.each(["lint_pisma.py", "kontrola_poprawki.py", "rejestr_twierdzen.py"])("%s is the skills' copy", (name) => {
    const read = (dir: string) => fs.readFileSync(path.join(dir, name), "utf8");
    expect(read(path.join(app, "storage/pleading_tools"))).toBe(read(path.join(app, "../Wersja rozwojowa rozpakowana/shared/tools")));
  });

  it("finds errors of form in the saved draft and passes a clean text", async () => {
    const { call, checks } = runtime({ draft: "Powód wnosi o zapłatę,, wraz z odsetkami." });
    expect(await call({ operacja: "lint" })).toMatchObject({ wynik: "FAIL", bledy: 1 });
    expect(await call({ operacja: "lint", pismo: "Powód wnosi o zapłatę." })).toMatchObject({ wynik: "PASS" });
    expect(checks.auditEvents()).toEqual([{ operation: "lint", result: "FAIL" }, { operation: "lint", result: "PASS" }]);
  });

  it("compares quotes with every page of the files", async () => {
    const { call } = runtime();
    const pismo = "Pozwany napisał: „oddam wszystko do końca września”. Dodał też: „nigdy nie pożyczałem żadnych pieniędzy”.";
    const result = await call({ operacja: "cytaty", pismo });
    expect(result.wynik).toBe("BLOKADA");
    expect(result.cytaty.map((quote: { status: string }) => quote.status)).toEqual(["ZGODNY", "BRAK"]);
    expect((await call({ operacja: "cytaty", pismo, uzasadnione: ["nigdy nie pożyczałem żadnych pieniędzy | skan, k. 5"] })).wynik).toBe("OK");
  });

  it("reports what a new version lost, unless the user accepted it", async () => {
    const { call } = runtime({ draft: "Podstawą żądania jest art. 720 § 1 k.c. oraz umowa." });
    const pismo = "Podstawą żądania jest umowa zawarta przez strony.";
    const lost = await call({ operacja: "regresja", pismo });
    expect(lost.wynik).toBe("BLOKADA");
    expect((await call({ operacja: "regresja", pismo, uzasadnione: lost.utracone_kotwice.map((item: { pozycja: string }) => `${item.pozycja} | zgoda użytkownika`) })).wynik).toBe("OK");
  });

  it("checks one amendment in its paragraph", async () => {
    const { call } = runtime({ draft: "Pierwszy akapit.\nPozwany naruszył art. 471 k.c. i odpowiada za szkodę.\nTrzeci akapit." });
    expect(await call({ operacja: "poprawka", kotwica: "odpowiada za szkodę", nowy: "odpowiada na podstawie art. 471 k.c." })).toMatchObject({ wynik: "FAIL" });
    expect(await call({ operacja: "poprawka", kotwica: "nie ma takiego tekstu", nowy: "x" })).toMatchObject({ wynik: "BŁĄD WEJŚCIA" });
  });

  it("gives the verifiers the statements and the files, and checks their evidence", async () => {
    const pismo = "Pozwany przyznał w wiadomości, że odda wszystko do końca września.";
    const verdict = (dowod: string) => (message: string) =>
      `Oto wynik: ${JSON.stringify((JSON.parse(message.split("# LISTA TWIERDZEŃ\n")[1]!) as Array<{ id: string }>).map(({ id }) => ({ id, werdykt: "POPARTE", dowod, zrodlo: "doc_a" })))}`;
    const good = runtime({ answer: verdict("oddam wszystko do końca września") });
    expect(await good.call({ operacja: "weryfikacja", pismo })).toMatchObject({ wynik: "OK", twierdzen: 1 });
    expect(good.messages[0]).toContain(letter);
    const invented = runtime({ answer: verdict("wszystko zapłaciłem gotówką w sierpniu") });
    expect(await invented.call({ operacja: "weryfikacja", pismo })).toMatchObject({ wynik: "BLOKADA" });
    expect((await runtime().call({ operacja: "weryfikacja", pismo })).problemy[0].problem).toBe("BRAK WERDYKTU");
  });

  it("writes a readable section and says when there was nothing to compare with", async () => {
    const section = await runtime().checks.reportSection("Pozwany napisał: „nigdy nie pożyczałem żadnych pieniędzy”.");
    expect(section).toContain("Forma pisma: bez błędów.");
    expect(section).toContain("nieznalezione w aktach: 1");
    // An act's short name is no quote; a quote of a ruling this step read is not missing.
    const read = await runtime().checks.reportSection("Ustawa (dalej: „k.p.c.”). SN: „kara umowna należy się za zwłokę dłużnika”.", ["Kara umowna należy się za zwłokę\ndłużnika, a nie za opóźnienie."]);
    expect(read).toContain("nieznalezione w aktach: 0. Z odczytanych orzeczeń i przepisów: 1.");
    expect(await runtime({ documents: [] }).checks.reportSection("Tekst pisma.")).toContain("nie sprawdzono");
  });
});
