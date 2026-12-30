import {
  describe,
  expect,
  it
} from "vitest";
import {
  evaluateGateIInvariants
} from "./gate-i-invariants.js";
import type {
  ExecutionEvent
} from "./execution-engine.js";
import type {
  FinalizationReport
} from "./finalization-gate.js";
import type {
  DeterministicWorkflowReadReport
} from "./deterministic-workflow.js";
import type {
  VerificationRecord
} from "./verification-ledger.js";

function baseEvents(): ExecutionEvent[] {
  return [
    {
      sequence: 1,
      type: "session",
      target: "legal-query",
      status: "OK"
    },
    {
      sequence: 2,
      type: "skill_read",
      target: "prawny-router-v3",
      status: "OK"
    },
    {
      sequence: 3,
      type: "resource_read",
      target: "JUR:weryfikacja-przepisow-kanon",
      status: "OK"
    },
    {
      sequence: 4,
      type: "resource_read",
      target: "references/KROK0A-anonimizer.md",
      status: "OK"
    },
    {
      sequence: 5,
      type: "resource_read",
      target: "references/KROK1-detekcja.md",
      status: "OK"
    },
    {
      sequence: 6,
      type: "resource_read",
      target: "references/SELF-CHECK.md",
      status: "OK"
    },
    {
      sequence: 7,
      type: "gate",
      target:
        "G39L_ROUTER_REQUIRED_MODULES",
      status: "OK"
    }
  ];
}

function reads(): DeterministicWorkflowReadReport {
  return {
    workflow: "LEGAL_QUERY_V1",
    required: [],
    observed: [],
    missing: [],
    result: "PASS"
  };
}

function finalization(): FinalizationReport {
  return {
    gate: "G8_HARD_GATE_FINALIZATION",
    result: "PASS",
    references: [],
    findings: [],
    caseQuoteFindings: [],
    caseSupportFindings: []
  };
}

describe(
  "Gate I common legal invariants",
  () => {
    it(
      "passes a source-free legal chat only when router/core/finalization invariants are present",
      () => {
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS;guide=N/A;reportBlueprint=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(report.result)
          .toBe("PASS");
        expect(
          report.checks
            .map(
              (check) =>
                check.result
            )
        ).not.toContain(
          "BLOCKED"
        );
      }
    );

    it(
      "a proceeding marked as coming from the case's files is a fact, not an invalid citation",
      () => {
        const lineText = "Roszczenia toczą się w sprawie VII P 94/25 ⚠️ [NIEWERYFIKOWANE: z materiałów sprawy].";
        const reference = { claim: "VII P 94/25", kind: "case" as const, line: 1, lineText };
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads: reads(),
            verificationRecords: [],
            finalization: { ...finalization(), result: "DEGRADED", references: [reference], findings: [{ reference, status: "UNVERIFIED_MARKED" }] },
            outputValidation: { result: "PASS", detail: "workflow=PASS;guide=N/A;reportBlueprint=PASS" },
            documentCitations: { accepted: 0, rejected: 0, quotedWithoutExactHighlight: 0 }
          });
        for (const id of ["CITATION_LEDGER", "LEGAL_CITATIONS", "CASE_SIGNATURES", "FINALIZATION"])
          expect(report.checks.find((check) => check.id === id)?.result).toBe("PASS");
      }
    );

    it(
      "blocks verified statutory evidence without full provenance",
      () => {
        const records:
          VerificationRecord[] = [
            {
              claim: "art. 5 KC",
              kind: "statute",
              status: "VERIFIED",
              sourceUrl:
                "https://eli.gov.pl/",
              fetchedAt:
                "2026-09-18T10:00:00.000Z",
              verificationMethod:
                "web_fetch"
            }
          ];
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords:
              records,
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS;guide=N/A;reportBlueprint=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(
          report.checks.find(
            (check) =>
              check.id ===
                "SOURCE_PROVENANCE"
          )?.result
        ).toBe("BLOCKED");
      }
    );

    it(
      "requires official source tier and explicit temporal freshness proof for verified statutes",
      () => {
        const good:
          VerificationRecord = {
            claim: "art. 5 KC",
            kind: "statute",
            status: "VERIFIED",
            sourceUrl:
              "https://eli.gov.pl/",
            sourceTier: "R1",
            fetchedAt:
              "2026-09-18T10:00:00.000Z",
            verificationMethod:
              "web_fetch",
            temporalMode:
              "CURRENT",
            temporalFreshnessStatus:
              "CURRENT",
            freshnessCheckedAt:
              "2026-09-18T09:59:59.000Z"
          };
        const pass =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [
              good
            ],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            },
            now: Date.parse(
              "2026-09-18T12:00:00.000Z"
            )
          });

        expect(
          pass.checks.find(
            (check) =>
              check.id ===
                "SOURCE_HIERARCHY"
          )?.result
        ).toBe("PASS");
        expect(
          pass.checks.find(
            (check) =>
              check.id ===
                "TEMPORAL_FRESHNESS"
          )?.result
        ).toBe("PASS");

        // An amending act's place in the journal has no wording to go stale; a code's one without the check still blocks.
        const journal = (title: string): VerificationRecord => ({
          claim: "Dz.U. 2026 poz. 1608", kind: "journal", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/", sourceTier: "R1",
          fetchedAt: "2026-09-18T10:00:00.000Z", verificationMethod: "web_fetch_pdf", temporalMode: "CURRENT",
          actDescriptor: { id: "ELI", title, eli: "DU/2026/1608" } as unknown as NonNullable<VerificationRecord["actDescriptor"]>
        });
        const freshness = (record: VerificationRecord) =>
          evaluateGateIInvariants({
            events: baseEvents(), workflowReads: reads(), verificationRecords: [record], finalization: finalization(),
            outputValidation: { result: "PASS", detail: "workflow=PASS" }, documentCitations: { accepted: 0, rejected: 0, quotedWithoutExactHighlight: 0 },
            now: Date.parse("2026-09-18T12:00:00.000Z")
          }).checks.find((check) => check.id === "TEMPORAL_FRESHNESS")?.result;
        expect(freshness(journal("o zmianie ustawy - Kodeks postępowania cywilnego"))).toBe("PASS");
        expect(freshness(journal("Kodeks postępowania cywilnego"))).toBe("BLOCKED");
        // The announced rate of interest (Monitor Polski) is never consolidated.
        expect(freshness({ claim: "M.P. 2026 poz. 367", kind: "journal", status: "VERIFIED", sourceUrl: "https://api.sejm.gov.pl/eli/acts/MP/2026/367/text.pdf", sourceTier: "R1", fetchedAt: "2026-09-18T10:00:00.000Z", verificationMethod: "web_fetch_pdf" })).toBe("PASS");

        const stale =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [
              Object.fromEntries(
                Object.entries(good).filter(
                  ([key]) =>
                    key !==
                      "temporalFreshnessStatus" &&
                    key !==
                      "freshnessCheckedAt"
                )
              ) as typeof good
            ],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });
        expect(
          stale.checks.find(
            (check) =>
              check.id ===
                "TEMPORAL_FRESHNESS"
          )?.result
        ).toBe("BLOCKED");

        // Sprawdzenie aktualności starsze niż 7 dni nie potwierdza brzmienia obowiązującego.
        const aged =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [
              good
            ],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            },
            now: Date.parse(
              "2026-09-25T10:00:00.000Z"
            )
          });
        expect(
          aged.checks.find(
            (check) =>
              check.id ===
                "TEMPORAL_FRESHNESS"
          )?.result
        ).toBe("BLOCKED");
      }
    );

    it(
      "blocks rejected or unanchored local document citations",
      () => {
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS"
            },
            documentCitations: {
              accepted: 1,
              rejected: 1,
              quotedWithoutExactHighlight: 1
            }
          });

        expect(
          report.checks.find(
            (check) =>
              check.id ===
                "DOCUMENT_CITATIONS"
          )?.result
        ).toBe("BLOCKED");
      }
    );

    it(
      "blocks a case citation if finalization reports a missing signature verification marker",
      () => {
        const final =
          finalization();
        final.result =
          "BLOCKED";
        final.references = [
          {
            claim:
              "sygn. III CZP 25/11",
            kind: "case",
            line: 1,
            lineText:
              "sygn. III CZP 25/11"
          }
        ];
        final.findings = [
          {
            reference:
              final.references[0]!,
            status:
              "MISSING_LEDGER_RECORD"
          }
        ];

        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              final,
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS;guide=N/A;reportBlueprint=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(report.result)
          .toBe("BLOCKED");
        expect(
          report.checks.find(
            (check) =>
              check.id ===
                "CASE_SIGNATURES"
          )?.result
        ).toBe("BLOCKED");
      }
    );

    it(
      "assigns every mechanical invariant to a stable Gate I subgate",
      () => {
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS;guide=N/A;reportBlueprint=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(
          report.checks.map(
            (item) =>
              item.subgate
          )
        ).toEqual([
          "I-A_ROUTER",
          "I-B_CORE_RESOURCES",
          "I-B1_ROUTER_REQUIRED_MODULES",
          "I-C_WORKFLOW_RESOURCES",
          "I-D_SOURCE_PROVENANCE",
          "I-D1_SOURCE_HIERARCHY",
          "I-D2_TEMPORAL_FRESHNESS",
          "I-E_CITATION_LEDGER",
          "I-E1_LEGAL_CITATIONS",
          "I-F_CASE_SIGNATURES",
          "I-F1_DOCUMENT_CITATIONS",
          "I-G_OUTPUT_CONTRACT",
          "I-H_FINALIZATION"
        ]);
      }
    );

    it(
      "blocks I-G when a skill-specific output contract fails",
      () => {
        const report =
          evaluateGateIInvariants({
            events: baseEvents(),
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              finalization(),
            outputValidation: {
              result:
                "BLOCKED",
              detail:
                "workflow=BLOCKED"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(
          report.checks.find(
            (item) =>
              item.subgate ===
                "I-G_OUTPUT_CONTRACT"
          )?.result
        ).toBe("BLOCKED");
        expect(report.result)
          .toBe("BLOCKED");
      }
    );

    it(
      "blocks when router is not the first skill read",
      () => {
        const events =
          baseEvents();
        events.splice(
          1,
          0,
          {
            sequence: 2,
            type: "skill_read",
            target:
              "analizator-przepisow-v2",
            status: "OK"
          }
        );

        const report =
          evaluateGateIInvariants({
            events,
            workflowReads:
              reads(),
            verificationRecords: [],
            finalization:
              finalization(),
            outputValidation: {
              result: "PASS",
              detail:
                "workflow=PASS;guide=N/A;reportBlueprint=PASS"
            },
            documentCitations: {
              accepted: 0,
              rejected: 0,
              quotedWithoutExactHighlight: 0
            }
          });

        expect(
          report.checks.find(
            (check) =>
              check.id ===
                "ROUTER_FIRST"
          )?.result
        ).toBe("BLOCKED");
      }
    );
  }
);
