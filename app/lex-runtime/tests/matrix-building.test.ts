import { describe, expect, it } from "vitest";
import { analysisMatricesFromAnswer, mergeAnalysisMatrices } from "../src/analysis-matrices.js";
import { caseRecordView } from "../src/case-record-view.js";
import { contractGraph, subjectProvisions } from "../src/contract-graph.js";
import { updateRegister } from "../src/case-register.js";
import { FinalizationGate, dropSameWordingPastMarkers, expectedVerificationMarker, tidyMarkerLayout } from "../src/finalization-gate.js";
import { VerificationLedger } from "../src/verification-ledger.js";
import { factRows, fullDocumentMatrix, jsonObjects, parseTopics, recordFacts, storedMatrixFacts, type DescribedFact } from "../src/fact-matrix.js";

const fact = (attribute: string, record: string, value: string, documentId = record): DescribedFact => ({ topic: "umowa", attribute, value, record, quote: "słowa z dokumentu", documentId, chunkIndex: 0 });
const differs = (attribute: string, a: string, b: string) => factRows([fact(attribute, "D01 — a", a), fact(attribute, "D02 — b", b)])[0]!.differs;

describe("fact matrix: figures compared by value", () => {
  it.each([
    ["termin", "30.06.2025", "30.07.2025"],
    ["kwota", "12 000 zł brutto kwota", "13 000 zł brutto kwota"],
    ["kwota", "123456 zł", "123457 zł"],
    ["kara", "0,5% dziennie wartości umowy", "0,2% dziennie wartości umowy"],
    ["liczba", "88 dni zwłoki w realizacji robót", "91 dni zwłoki w realizacji robót"],
    ["godzina", "około 21:00", "około 23:00"]
  ])("%s: %s / %s differ", (attribute, a, b) => expect(differs(attribute, a, b)).toBe(true));

  it.each([
    ["termin", "2025-06-30", "30 czerwca 2025 r."],
    ["kwota", "80 000 zł", "80 tys. zł"],
    ["kwota", "80 000 zł", "80.000,00 zł"],
    ["data", "odbiór 26.09.2025", "odbiór końcowy robót podpisano 26 września 2025 r."]
  ])("%s: %s / %s are the same", (attribute, a, b) => expect(differs(attribute, a, b)).toBe(false));
});

describe("fact matrix: the model's reply", () => {
  it("reads objects over several lines, an array by lines, a cut array and a wrapper", () => {
    expect(jsonObjects('[{"temat":"a"},\n{"temat":"b"},\n{"temat":"c"}]')).toHaveLength(3);
    expect(jsonObjects('{\n "temat":"a",\n "cytat":"znak } w cytacie"\n}\n{\n "temat":"c"\n}')).toHaveLength(2);
    expect(jsonObjects('[{"temat":"a"},{"temat":"b"},{"tem')).toHaveLength(2);
    expect(jsonObjects('{"fakty":[{"temat":"a"},{"temat":"b"}]}')).toHaveLength(2);
  });

  it("names the right document and none for an empty name", () => {
    const records = ["D01 — umowa", "D02 — pozew"];
    const topics = parseTopics('{"temat":"x","dokumenty":["D02 — pozew o zapłatę"]}\n{"temat":"y","dokumenty":[""]}', records);
    expect(topics.map((topic) => topic.records)).toEqual([["D02 — pozew"], []]);
  });

  it("keeps a quote broken at a line end, cut with an ellipsis or running into the next paragraph; drops an invented one", () => {
    const units = [
      { documentId: "d", chunkIndex: 0, heading: "R", text: "Strony ustaliły karę umo- wną w wysokości 0,5% za każdy dzień zwłoki" },
      { documentId: "d", chunkIndex: 0, heading: "R", text: "w zakończeniu robót budowlanych." }
    ] as Parameters<typeof recordFacts>[2];
    const found = (cytat: string) => recordFacts(JSON.stringify({ temat: "a", cecha: "b", wartosc: "c", cytat }), "R", units).facts.length;
    expect(found("karę umowną w wysokości 0,5%")).toBe(1);
    expect(found("Strony ustaliły karę […] każdy dzień zwłoki")).toBe(1);
    expect(found("każdy dzień zwłoki w zakończeniu robót")).toBe(1);
    expect(found("Strony ustaliły karę […] za odstąpienie od umowy")).toBe(0);
    expect(found("karę umowną w wysokości 5%")).toBe(0);
  });

  it("a document without text is a gap, and a document is asked about the other documents' topics too", async () => {
    const asked: string[] = [];
    const result = await fullDocumentMatrix(
      [
        { record: "D01 — skan", documentId: "d1", chunks: [] },
        { record: "D02 — umowa", documentId: "d2", chunks: [{ index: 0, text: "Umowa zawarta 1 maja 2025 r. w Katowicach." }] },
        { record: "D03 — pozew", documentId: "d3", chunks: [{ index: 0, text: "Umowa zawarta 2 maja 2025 r. w Katowicach." }] }
      ],
      "",
      async (system, user) => {
        if (/Etap 1/u.test(system)) return { text: '{"temat":"umowa","cechy":["data"],"dokumenty":["D02 — umowa"]}\n{"temat":"zapłata","cechy":["kwota"],"dokumenty":["D03 — pozew"]}', failure: "" };
        if (/Etap 3/u.test(system)) return { text: "", failure: "" };
        asked.push(user);
        const day = /zawarta (\d) maja/u.exec(user)![1];
        return { text: `{"temat":"umowa","cecha":"data","wartosc":"${day}.05.2025","cytat":"zawarta ${day} maja 2025"}`, failure: "" };
      }
    );
    expect(result.coverage.map((item) => item.state)).toEqual(["GAP", "READ", "READ"]);
    expect(asked.find((user) => user.includes("## D03"))).toMatch(/Tematy z innych dokumentów[^\n]*\n- umowa: data/u);
    expect(factRows(result.facts)[0]).toMatchObject({ topic: "umowa", differs: true });
  });
});

describe("matrices kept in the case file", () => {
  it("one document keeps one column across matrices, another document never takes its name", () => {
    const facts = storedMatrixFacts([
      { key: "documents:new", at: "2026-12-22", value: { facts: [fact("data", "D01 — pozew", "1", "p"), fact("data", "D02 — umowa", "2", "u")] } },
      { key: "documents:old", at: "2026-12-01", value: { facts: [fact("kwota", "D01 — umowa", "3", "u"), fact("kwota", "D01 — pozew", "4", "x")] } }
    ]);
    expect(facts.map((item) => item.record)).toEqual(["D01 — pozew", "D02 — umowa", "D02 — umowa", "pozew (x)"]);
  });

  it("the matrix before a document was added is not shown beside the new one", () => {
    const view = caseRecordView(
      {
        factMatrices: {
          "documents:a": { at: "2026-12-01", value: { facts: [fact("data", "D01", "1", "u")] } },
          "documents:b": { at: "2026-12-22", value: { facts: [fact("data", "D01", "1", "u"), fact("data", "D02", "2", "p")] } },
          "witness:c": { at: "2026-12-02", value: { facts: [fact("data", "P1", "1", "u")] } }
        }
      },
      (_id, text) => text,
      true
    );
    expect(view.matrices.map((matrix) => [matrix.kind, matrix.at])).toEqual([["DOKUMENTY", "2026-12-22"], ["ZEZNANIA", "2026-12-02"]]);
  });
});

describe("court analysis matrix read from the answer", () => {
  const head = "| Fakt | Norma | Status |\n|---|---|---|\n";
  const rows = (answer: string) => analysisMatricesFromAnswer(answer)[0]?.rows;

  it("joins the tables of each claim under deeper subheadings and stops at the next section", () => {
    expect(rows(`## MACIERZ FAKT-NORMA\n\n### Roszczenie główne\n${head}| F1 | art. 484 | S |\n\n### Odsetki\n${head}| F2 | art. 481 | S |\n\n## Dalej\n${head}| x | y | z |`)).toEqual([
      ["Roszczenie główne", "", ""], ["F1", "art. 484", "S"], ["Odsetki", "", ""], ["F2", "art. 481", "S"]
    ]);
  });

  it("keeps a row with one filled cell, an escaped pipe and a line break; leaves out another table", () => {
    expect(rows(`### MACIERZ FAKT-NORMA\n${head}| F1 | a \\| b | x<br>y |\n| **Odsetki** | | |\n| F2 | b | S |\n\nSkróty:\n\n| Skrót | Znaczenie |\n|---|---|\n| S | sporne |`)).toEqual([
      ["F1", "a | b", "x; y"], ["Odsetki", "", ""], ["F2", "b", "S"]
    ]);
  });

  it("a supplement changes and adds rows, a whole matrix replaces", () => {
    const kept = analysisMatricesFromAnswer(`### MACIERZ FAKT-NORMA\n${head}| F1 | a | SPORNE |\n| F2 | b | S |`, "2026-12-21T10:00:00.000Z");
    const added = analysisMatricesFromAnswer(`### MACIERZ FAKT-NORMA — uzupełnienie\n${head}| F1 | a | USTALONE |\n| F3 | c | S |`, "2026-12-22T10:00:00.000Z");
    expect(mergeAnalysisMatrices(kept, added)[0]!.rows).toEqual([["F1", "a", "USTALONE"], ["F2", "b", "S"], ["F3", "c", "S"]]);
    const whole = analysisMatricesFromAnswer(`### MACIERZ FAKT-NORMA\n${head}| F9 | a | S |`);
    expect(mergeAnalysisMatrices(kept, whole)[0]!.rows).toEqual([["F9", "a", "S"]]);
  });
});

describe("the case file of the building case (live test 2026-12-22)", () => {
  const agreement = "UMOWA O ROBOTY BUDOWLANE nr 3/2025\nAlfa sp. z o.o. (Zamawiający) a Beta S.A. (Wykonawca).\n§ 1. Wykonawca wykona remont hali.\n§ 2. Termin zakończenia robót: 30 czerwca 2025 r.\n§ 7. Za zwłokę w zakończeniu robót Wykonawca zapłaci karę umowną 0,5% wynagrodzenia za każdy dzień.";

  it("an agreement for building works has its own kind and provisions", () => {
    const graph = contractGraph(agreement)!;
    expect(graph.kind).toMatchObject({ subject: "ROBOTY_BUDOWLANE", type: "B2B" });
    expect(subjectProvisions(graph.kind!).map((item) => item.article)).toEqual(["647", "647¹", "658"]);
  });

  it("a penalty for delay sanctions the duty and the term", () => {
    const edges = contractGraph(agreement)!.edges.filter((edge) => edge.relation === "SANKCJONUJE").map((edge) => edge.to);
    expect(edges.sort()).toEqual(["§ 1", "§ 2"]);
  });

  it("a list of acts under the matrix's heading does not replace the matrix", () => {
    const matrix = "## 2. MACIERZ FAKT-NORMA\n\n| Fakt nr | Norma | Znamię | Status |\n|---|---|---|---|\n| F1 | art. 483 § 1 KC | kara | SPEŁNIONE |\n";
    const acts = "### MACIERZ FAKT-NORMA — źródła norm\n\n| Akt | Tekst jednolity w ELI | Normy w macierzy |\n|---|---|---|\n| KC | Dz.U. 2026 poz. 795 | art. 483 |\n";
    expect(analysisMatricesFromAnswer(`${matrix}\n${acts}`)[0]!.columns[0]).toBe("Fakt nr");
    expect(analysisMatricesFromAnswer(acts)).toEqual([]);
  });

  it("a company named with and without its legal form is one party, other companies stay apart", () => {
    const party = (symbol: string, kind: "OSOBA" | "PODMIOT", role: string, documentId: string) => ({ symbol, kind, roles: [role], sources: [{ documentId, chunkIndex: 1 }] });
    const names: Record<string, string> = { a: "Beta S.A.", b: "Beta", c: "Gama sp. z o.o.", d: "Gama S.A.", e: "Jan Beta" };
    const register = { schemaVersion: 1 as const, updatedAt: "2026-12-22T00:00:00.000Z", documents: {}, events: [], facts: [], participants: [party("a", "OSOBA", "pozwany", "d1"), party("b", "PODMIOT", "wykonawca", "d2"), party("c", "PODMIOT", "powód", "d1"), party("d", "PODMIOT", "uczestnik", "d1"), party("e", "OSOBA", "świadek", "d1")] };
    const parties = caseRecordView({ register }, (_id, text) => names[text] ?? text, true).parties;
    expect(parties.map((item) => [item.name, item.kind])).toEqual([["Beta S.A.", "PODMIOT"], ["Gama sp. z o.o.", "PODMIOT"], ["Gama S.A.", "PODMIOT"], ["Jan Beta", "OSOBA"]]);
    expect(parties[0]).toMatchObject({ roles: ["pozwany", "wykonawca"] });
    expect(parties[0]!.sources).toHaveLength(2);
  });

  it("a line with its own label is a sentence of its own", () => {
    const register = updateRegister(null, [{ documentId: "d", label: "pozew", chunks: [{ index: 1, text: "Pozwany: Beta w Gliwicach\nWartość przedmiotu sporu: 80 000 zł\n\nUzasadnienie" }] }]);
    expect(register.facts.map((item) => item.text)).toEqual(["Wartość przedmiotu sporu: 80 000 zł"]);
  });

  it.each([
    "Pozwany Beta S.A. wnosi o oddalenie powództwa.",
    "Pozwany [PII:COMPANY:0002] wnosi o oddalenie powództwa.",
    "Z ostrożności procesowej pozwany wnosi o miarkowanie kary umownej."
  ])("a claim of the party named or in the alternative: %s", (text) => {
    const register = updateRegister(null, [{ documentId: "d", label: "odpowiedź na pozew", chunks: [{ index: 1, text }] }]);
    expect(register.facts).toMatchObject([{ kind: "TWIERDZENIE", speaker: "pozwany" }]);
  });

  it("what the party did is no claim", () => {
    const register = updateRegister(null, [{ documentId: "d", label: "pozew", chunks: [{ index: 1, text: "Pozwany zakończył roboty 26 września 2025 r. po terminie." }] }]);
    expect(register.facts).toEqual([]);
  });

  it("shown text: the act's own mark goes where a page of that act is marked on the line", () => {
    const url = "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf";
    const page = `✅ [VER: ${url}#page=50, 2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)]`;
    const act = `✅ [VER: ${url}, 2026-11-19, ŹRÓDŁO: RAG (kopia t.j. z ELI)]`;
    expect(tidyMarkerLayout(`| § 7 | art. 483 § 1 KC (Dz.U. 2026 poz. 795) ${page} | SPEŁNIONE ${act} |`)).toBe(`| § 7 | art. 483 § 1 KC (Dz.U. 2026 poz. 795) ${page} | SPEŁNIONE |`);
    expect(tidyMarkerLayout(`KC (Dz.U. 2026 poz. 795) ${act}`)).toBe(`KC (Dz.U. 2026 poz. 795) ${act}`);
    const pages = `art. 476 KC ${page.replace("50", "49")}; art. 483 KC ${page}`;
    expect(tidyMarkerLayout(pages)).toBe(pages);
  });

  it("the gate takes the page's mark for the act's address on the line, not another act's", () => {
    const url = "https://api.sejm.gov.pl/eli/acts/DU/2026/795/text.pdf";
    const base = { kind: "statute", status: "VERIFIED", sourceTier: "R1", fetchedAt: "2026-11-19T10:00:00Z" };
    const ledger = new VerificationLedger();
    const act = { ...base, claim: "Dz.U. 2026 poz. 795", sourceUrl: url } as never;
    const page = { ...base, claim: "art. 483 § 1 KC", sourceUrl: `${url}#page=50` } as never;
    const other = { ...base, claim: "art. 17 KPC", sourceUrl: "https://api.sejm.gov.pl/eli/acts/DU/2026/468/text.pdf#page=6" } as never;
    for (const record of [act, page, other]) ledger.add(record);
    const result = (text: string) => new FinalizationGate().evaluate(text, ledger).findings.map((finding) => finding.status);
    expect(result(`art. 483 § 1 KC (Dz.U. 2026 poz. 795) ${expectedVerificationMarker(page)}`)).toEqual(["VERIFIED", "VERIFIED"]);
    expect(result(`art. 17 KPC, Dz.U. 2026 poz. 795 ${expectedVerificationMarker(other)}`)).toContain("VERIFICATION_MARKER_MISMATCH");
  });
});

describe("a quoted passage stays word for word", () => {
  it("moves the markers of the provisions it names after the closing quotation mark", () => {
    const source = "[ŹRÓDŁO BRZMIENIA: https://api.sejm.gov.pl/x, 2026-12-22]";
    const doubt = "⚠️ [PRZEPIS ODCZYTANY, TEZA NIEPOTWIERDZONA: Brzmienie: „§ 2. Jeżeli”]";
    expect(tidyMarkerLayout(`> „Zgodnie z art. 484 § 2 k.c. ${source}, kwestia szkody (art. 6 k.c. ⚠️ [NIEWERYFIKOWANE]).” ${doubt}`)).toBe(
      `> „Zgodnie z art. 484 § 2 k.c., kwestia szkody (art. 6 k.c.).” ${source} ⚠️ [NIEWERYFIKOWANE] ${doubt}`
    );
    const plain = `> „Kwestia nieistnienia szkody.” ${doubt}`;
    expect(tidyMarkerLayout(plain)).toBe(plain);
  });
});

describe("the same wording today and on the event's date", () => {
  it("keeps one marker, two when the wording changed", () => {
    const base = "https://api.sejm.gov.pl/eli/acts/DU";
    const record = (position: string, extra: object) =>
      ({ claim: "art. 455 KC", kind: "statute", status: "VERIFIED", fetchedAt: "2026-12-22T10:00:00Z", sourceUrl: `${base}/${position}/text.pdf`, evidence: "świadczenie powinno być spełnione nie-\nzwłocznie", ...extra }) as never;
    const past = record("2025/1071", { asOf: "2026-03-14", evidence: "świadczenie powinno być spełnione niezwłocznie" });
    const changed = record("2025/1071", { asOf: "2026-03-14", evidence: "świadczenie w terminie 7 dni" });
    const current = record("2026/795", {});
    for (const [other, kept] of [[past, false], [changed, true]] as const) {
      const ledger = new VerificationLedger();
      ledger.add(current);
      ledger.add(other);
      const own = expectedVerificationMarker(current);
      const text = `art. 455 KC ${own} liczy się ${expectedVerificationMarker(other)}`;
      const result = dropSameWordingPastMarkers(text, ledger);
      expect(result).toBe(kept ? text : `art. 455 KC ${own} liczy się`);
      expect(new FinalizationGate().evaluate(result, ledger).result).toBe("PASS");
    }
  });
});
