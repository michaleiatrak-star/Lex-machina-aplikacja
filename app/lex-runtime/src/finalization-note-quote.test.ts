import { describe, expect, it } from "vitest";
import { detectLegalReferences } from "./finalization-gate.js";

describe("application note quoting a provision", () => {
  it("its quoted heading is no citation", () => {
    const line = "Art. 52 KP ma zastosowanie. ⚠️ [PRZEPIS ODCZYTANY, TEZA POTWIERDZONA CZĘŚCIOWO: powód. Brzmienie: „Art. 30. § 1. Umowa o pracę rozwiązuje się: 1) na mocy porozumienia stron;”]";
    expect(detectLegalReferences(line).map((reference) => reference.claim)).toEqual(["Art. 52 KP"]);
  });
});

import { CASE_MATERIAL_MARKER_TEXT, markUnverifiedReferences, type FinalizationReport } from "./finalization-gate.js";

describe("a case-file proceeding the answer marked plainly", () => {
  it("gets the case-material marker", () => {
    const text = "Sprawa VII P 94/25 ⚠️ [NIEWERYFIKOWANE] toczy się.";
    const reference = { claim: "VII P 94/25", kind: "case" as const, line: 1, lineText: text };
    const report: FinalizationReport = { gate: "G8_HARD_GATE_FINALIZATION", result: "DEGRADED", references: [reference], findings: [{ reference, status: "UNVERIFIED_MARKED" }], caseQuoteFindings: [], caseSupportFindings: [] };
    expect(markUnverifiedReferences(text, report, new Set(["VII P 94/25"]))).toBe(`Sprawa VII P 94/25 ${CASE_MATERIAL_MARKER_TEXT} toczy się.`);
    // A signature not from the files keeps the plain marker.
    expect(markUnverifiedReferences(text, report, new Set())).toBe(text);
  });
});

describe("a sentence or letter after the claimed unit", () => {
  it("is marked after the sentence, not skipped", () => {
    const text = "z zastrzeżeniem co do art. 35 ust. 1 zd. 2 (art. 96 ust. 1 pkt 4 ustawy).";
    const reference = { claim: "art. 35 ust. 1", kind: "statute" as const, line: 1, lineText: text };
    const report: FinalizationReport = { gate: "G8_HARD_GATE_FINALIZATION", result: "BLOCKED", references: [reference], findings: [{ reference, status: "MISSING_LEDGER_RECORD" }], caseQuoteFindings: [], caseSupportFindings: [] };
    expect(markUnverifiedReferences(text, report, new Set())).toBe("z zastrzeżeniem co do art. 35 ust. 1 zd. 2 ⚠️ [NIEWERYFIKOWANE] (art. 96 ust. 1 pkt 4 ustawy).");
  });

  it("is marked after the end of a range", () => {
    const text = "jej przepisy przejściowe (art. 13–15) nie dotyczą sprawy.";
    const reference = { claim: "art. 13", kind: "statute" as const, line: 1, lineText: text };
    const report: FinalizationReport = { gate: "G8_HARD_GATE_FINALIZATION", result: "BLOCKED", references: [reference], findings: [{ reference, status: "MISSING_LEDGER_RECORD" }], caseQuoteFindings: [], caseSupportFindings: [] };
    expect(markUnverifiedReferences(text, report, new Set())).toBe("jej przepisy przejściowe (art. 13–15 ⚠️ [NIEWERYFIKOWANE]) nie dotyczą sprawy.");
  });
});
