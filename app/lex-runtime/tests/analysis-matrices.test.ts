import { describe, expect, it } from "vitest";
import { analysisMatricesFromAnswer, mergeAnalysisMatrices, validAnalysisMatrices } from "../src/analysis-matrices.js";
import { caseRecordView } from "../src/case-record-view.js";

const PASS_II = [
  "## Wiadomość 2 — PRZEJŚCIE II — KWALIFIKACJA PRAWNA",
  "Przed wpisaniem normy do macierzy fakt-norma sprawdzono każdy przepis w ELI.",
  "",
  "### MACIERZ FAKT-NORMA",
  "| Fakt nr | Norma (art. X ustawy Y) [zweryfikowano: URL] | Znamię | Status | Uwaga |",
  "|---|---|---|---|---|",
  "| F1 | art. 471 k.c. [zweryfikowano: https://eli.gov.pl/eli/DU/2026/795/ogl] | niewykonanie zobowiązania | SPORNE | brak protokołu odbioru [[LEXDOCREF:docref_2]] |",
  "| F2 | art. 481 § 1 k.c. | opóźnienie | NIESPORNE | faktura z 2026-03-01 |",
  "",
  "**ZNAMIONA SPORNE:** niewykonanie → protokół odbioru albo świadek",
  "ZNAMIONA NIESPORNE: opóźnienie → faktura FV/3/2026",
  "ZWIĄZEK PRZYCZYNOWY: brak dostawy → przestój linii",
  "  → dowód mechanizmu: notatka serwisu → USTALONY",
  "",
  "PUNKT STOP przed Przejściem III:",
  "| to | nie | jest | macierz |"
].join("\n");

const PASS_III = [
  "## Macierz strategiczna",
  "",
  "| Problem | Jak użyje tego przeciwnik | Jak zobaczy to sąd | Nasza odpowiedź | Dowód | Ryzyko |",
  "|---|---|---|---|---|---|",
  "| Brak protokołu odbioru | twierdzi, że dostawy nie było | wymaga dowodu doręczenia | e-mail potwierdzający odbiór | D3 | średnie |",
  "",
  "Dalsza część analizy."
].join("\n");

describe("court analysis matrices in the case file", () => {
  it("reads the fact-norm matrix of Pass II with its rows and closing lines", () => {
    const [matrix, ...rest] = analysisMatricesFromAnswer(PASS_II, "2026-12-21T10:00:00.000Z", "s1");
    expect(rest).toHaveLength(0);
    expect(matrix!.kind).toBe("FAKT_NORMA");
    expect(matrix!.columns).toEqual(["Fakt nr", "Norma (art. X ustawy Y) [zweryfikowano: URL]", "Znamię", "Status", "Uwaga"]);
    expect(matrix!.rows).toHaveLength(2);
    expect(matrix!.rows[0]![4]).toBe("brak protokołu odbioru");
    expect(matrix!.notes.map((note) => note.label)).toEqual(["ZNAMIONA SPORNE", "ZNAMIONA NIESPORNE", "ZWIĄZEK PRZYCZYNOWY"]);
    expect(matrix!.notes[2]!.text).toContain("USTALONY");
    expect(matrix!.sessionId).toBe("s1");
  });

  it("reads the fact-norm matrix written as in the skill's format, without edge pipes, in a code block", () => {
    const answer = ["```", "MACIERZ FAKT-NORMA", "Fakt nr | Norma | Znamię | Status | Uwaga", "F1 | art. 415 k.c. | szkoda | SPORNE | -", "```"].join("\n");
    const [matrix] = analysisMatricesFromAnswer(answer);
    expect(matrix!.rows).toEqual([["F1", "art. 415 k.c.", "szkoda", "SPORNE", "-"]]);
  });

  it("reads the strategic matrix and ignores a mere mention of a matrix", () => {
    const matrices = analysisMatricesFromAnswer(`${PASS_III}\n\nUwaga: macierz fakt-norma była w poprzedniej wiadomości.`);
    expect(matrices.map((item) => item.kind)).toEqual(["STRATEGICZNA"]);
    expect(matrices[0]!.rows[0]![0]).toBe("Brak protokołu odbioru");
    expect(analysisMatricesFromAnswer("Przed wpisaniem do macierzy fakt-norma sprawdź ELI.")).toEqual([]);
  });

  it("keeps the newest matrix of each kind and shows both in the case file", () => {
    const first = analysisMatricesFromAnswer(PASS_II, "2026-12-21T10:00:00.000Z");
    const second = analysisMatricesFromAnswer(PASS_III, "2026-12-21T11:00:00.000Z");
    const again = analysisMatricesFromAnswer(PASS_II.replace("F2", "F9"), "2026-12-21T12:00:00.000Z");
    const kept = validAnalysisMatrices(mergeAnalysisMatrices(validAnalysisMatrices(mergeAnalysisMatrices(first, second))!, again))!;
    expect(kept).toHaveLength(2);
    expect(kept.find((item) => item.kind === "FAKT_NORMA")!.rows[1]![0]).toBe("F9");
    const view = caseRecordView({ analysisMatrices: kept }, (_id, text) => text.replace("[PII_1]", "Jan Nowak"), true);
    expect(view.analysisMatrices.map((item) => item.kind)).toEqual(["FAKT_NORMA", "STRATEGICZNA"]);
    expect(validAnalysisMatrices([{ kind: "INNA", at: "x", columns: ["a"], rows: [["b"]] }])).toBeNull();
  });

  it("puts names back in the matrix shown in the case file", () => {
    const [matrix] = analysisMatricesFromAnswer(PASS_III.replace("D3", "zeznanie [PII_1]"), "2026-12-21T11:00:00.000Z");
    const view = caseRecordView({ analysisMatrices: [matrix!] }, (_id, text) => text.replace("[PII_1]", "Jan Nowak"), true);
    expect(view.analysisMatrices[0]!.rows[0]![4]).toBe("zeznanie Jan Nowak");
  });
});
