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
