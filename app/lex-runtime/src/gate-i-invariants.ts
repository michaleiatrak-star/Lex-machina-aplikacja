import {
  CORE_LEGAL_RESOURCES
} from "./legal-session.js";
import type {
  ExecutionEvent
} from "./execution-engine.js";
import {
  isCaseMaterialFinding,
  type FinalizationReport
} from "./finalization-gate.js";
import type {
  DeterministicWorkflowReadReport
} from "./deterministic-workflow.js";
import {
  type VerificationRecord
} from "./verification-ledger.js";

export type GateICheckId =
  | "ROUTER_FIRST"
  | "CORE_RESOURCES"
  | "ROUTER_REQUIRED_MODULES"
  | "WORKFLOW_RESOURCES"
  | "SOURCE_PROVENANCE"
  | "SOURCE_HIERARCHY"
  | "TEMPORAL_FRESHNESS"
  | "CITATION_LEDGER"
  | "LEGAL_CITATIONS"
  | "CASE_SIGNATURES"
  | "DOCUMENT_CITATIONS"
  | "OUTPUT_CONTRACT"
  | "FINALIZATION";

export type GateISubgate =
  | "I-A_ROUTER"
  | "I-B_CORE_RESOURCES"
  | "I-B1_ROUTER_REQUIRED_MODULES"
  | "I-C_WORKFLOW_RESOURCES"
  | "I-D_SOURCE_PROVENANCE"
  | "I-D1_SOURCE_HIERARCHY"
  | "I-D2_TEMPORAL_FRESHNESS"
  | "I-E_CITATION_LEDGER"
  | "I-E1_LEGAL_CITATIONS"
  | "I-F_CASE_SIGNATURES"
  | "I-F1_DOCUMENT_CITATIONS"
  | "I-G_OUTPUT_CONTRACT"
  | "I-H_FINALIZATION";

export type GateICheck = {
  id: GateICheckId;
  subgate: GateISubgate;
  result: "PASS" | "BLOCKED";
  detail: string;
};

export type GateIInvariantReport = {
  gate: "G39I_COMMON_LEGAL_INVARIANTS";
  result: "PASS" | "BLOCKED";
  checks: GateICheck[];
  verifiedOrSupportedRecords: number;
  legalReferences: number;
  caseReferences: number;
};

function routerFirst(
  events: readonly ExecutionEvent[]
): GateICheck {
  const firstSkill =
    events.find(
      (event) =>
        event.type ===
        "skill_read"
    );
  const pass =
    firstSkill?.target ===
      "prawny-router-v3" &&
    firstSkill.status === "OK";
  return {
    id: "ROUTER_FIRST",
    subgate: "I-A_ROUTER",
    result:
      pass ? "PASS" : "BLOCKED",
    detail:
      firstSkill
        ? `firstSkill=${firstSkill.target};status=${firstSkill.status}`
        : "firstSkill=missing"
  };
}

function coreResources(
  events: readonly ExecutionEvent[]
): GateICheck {
  const observed =
    new Set(
      events
        .filter(
          (event) =>
            event.type ===
              "resource_read" &&
            event.status === "OK"
        )
        .map(
          (event) =>
            event.target
        )
    );
  const missing =
    CORE_LEGAL_RESOURCES
      .filter(
        (resource) =>
          !observed.has(
            resource
          )
      );
  return {
    id: "CORE_RESOURCES",
    subgate: "I-B_CORE_RESOURCES",
    result:
      missing.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      missing.length === 0
        ? `loaded=${CORE_LEGAL_RESOURCES.length}`
        : `missing=${missing.join(",")}`
  };
}

function routerRequiredModules(
  events:
    readonly ExecutionEvent[]
): GateICheck {
  const gate =
    events.find(
      (event) =>
        event.type ===
          "gate" &&
        event.target ===
          "G39L_ROUTER_REQUIRED_MODULES"
    );

  return {
    id:
      "ROUTER_REQUIRED_MODULES",
    subgate:
      "I-B1_ROUTER_REQUIRED_MODULES",
    result:
      gate?.status === "OK"
        ? "PASS"
        : "BLOCKED",
    detail:
      gate
        ? `status=${gate.status}`
        : "gate=missing"
  };
}

function workflowResources(
  report:
    DeterministicWorkflowReadReport
): GateICheck {
  return {
    id:
      "WORKFLOW_RESOURCES",
    subgate:
      "I-C_WORKFLOW_RESOURCES",
    result:
      report.result,
    detail:
      report.result === "PASS"
        ? `required=${report.required.length};observed=${report.observed.length}`
        : `missing=${report.missing.join(",")}`
  };
}

function provenance(
  records:
    readonly VerificationRecord[]
): GateICheck {
  const verified =
    records.filter(
      (record) =>
        record.status ===
          "VERIFIED" ||
        record.status ===
          "SUPPORTED"
    );

  const invalid =
    verified.filter(
      (record) => {
        if (
          !record.sourceUrl?.trim() ||
          !record.fetchedAt?.trim() ||
          !record.verificationMethod
        ) {
          return true;
        }
        if (
          (
            record.kind ===
              "statute" ||
            record.kind ===
              "journal"
          ) &&
          !record.sourceTier
        ) {
          return true;
        }
        if (
          record.kind ===
            "case" &&
          !record
            .caseSignature
            ?.trim()
        ) {
          return true;
        }
        if (
          record.status ===
            "SUPPORTED" &&
          (
            record.kind !==
              "case" ||
            record.caseScope !==
              "PROPOSITION_SUPPORT" ||
            !record
              .evidenceHash
              ?.trim() ||
            !record
              .supportQuoteHash
              ?.trim() ||
            !record
              .supportQuote
              ?.trim()
          )
        ) {
          return true;
        }
        return false;
      }
    );

  return {
    id:
      "SOURCE_PROVENANCE",
    subgate:
      "I-D_SOURCE_PROVENANCE",
    result:
      invalid.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid.length === 0
        ? `records=${verified.length}`
        : `invalid=${invalid.length}`
  };
}

function sourceHierarchy(
  records:
    readonly VerificationRecord[]
): GateICheck {
  const statutory =
    records.filter(
      (record) =>
        record.status ===
          "VERIFIED" &&
        (
          record.kind ===
            "statute" ||
          record.kind ===
            "journal"
        )
    );
  const invalid =
    statutory.filter(
      (record) =>
        record.sourceTier !==
          "R1" &&
        record.sourceTier !==
          "R2A"
    );

  return {
    id:
      "SOURCE_HIERARCHY",
    subgate:
      "I-D1_SOURCE_HIERARCHY",
    result:
      invalid.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid.length === 0
        ? `verifiedStatutory=${statutory.length}`
        : `invalidTier=${invalid.length}`
  };
}

// A convention or declaration read in the UN's own text: adopted once, no consolidated text that could go stale.
const UN_TEXT = /^https:\/\/(?:[a-z]+\.)*(?:un|ohchr)\.org\//u;

// "Dz.U. 2026 poz. 1608", an act changing another one: its place in the journal has no consolidated text that
// could go stale, so the source sets no freshness; taken for a missing check it blocked the finished letter's file
// (live pleading 2026-12-22).
// An item of Monitor Polski (the announced rate of interest) has no consolidated text either: every report citing one was
// closed "with a warning" (live contract report 2026-12-30).
function entryWithoutConsolidation(record: VerificationRecord): boolean {
  return record.temporalFreshnessStatus === undefined &&
    (/\/eli\/acts\/MP\//u.test(record.sourceUrl ?? "") ||
      // The yearly regulation on the lowest wage is new each year and never consolidated.
      /minimalnego wynagrodzenia za pracę oraz wysokości minimalnej stawki godzinowej/iu.test((record.evidence ?? "").slice(0, 600)) || /^o\s+zmianie(?!\p{L})/iu.test(record.actDescriptor?.title?.trim() ?? ""));
}

/** Confirmed provisions whose act was not checked for later amendments or repeal. */
export function withoutCurrencyCheck(
  records:
    readonly VerificationRecord[]
): { statutory: VerificationRecord[]; invalid: VerificationRecord[] } {
  const statutory =
    records.filter(
      (record) =>
        record.status ===
          "VERIFIED" &&
        (
          (record.kind ===
            "statute" &&
            !UN_TEXT.test(record.sourceUrl ?? "")) ||
          (record.kind ===
            "journal" &&
            !entryWithoutConsolidation(record))
        )
    );
  const invalid =
    statutory.filter(
      (record) => {
        const expected =
          record.temporalMode ??
          "CURRENT";
        const checkedAt =
          record.freshnessCheckedAt;
        // Data sprawdzenia w ELI musi być znana; jej wiek nie odbiera weryfikacji, robi to znana zmiana aktu.
        return (
          record
            .temporalFreshnessStatus !==
            expected ||
          !checkedAt ||
          Number.isNaN(
            Date.parse(
              checkedAt
            )
          )
        );
      }
    );

  return { statutory, invalid };
}

function temporalFreshness(
  records:
    readonly VerificationRecord[]
): GateICheck {
  const { statutory, invalid } = withoutCurrencyCheck(records);
  return {
    id:
      "TEMPORAL_FRESHNESS",
    subgate:
      "I-D2_TEMPORAL_FRESHNESS",
    result:
      invalid.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid.length === 0
        ? `verifiedStatutory=${statutory.length}`
        : `missingOrStale=${invalid.length}`
  };
}

// A provision the answer names only to say it is repealed or not relied on ("art. 217 KPC jest
// uchylony … nie powołano", V P 3/26): marked unverified, it is a disclosure, not a citation, and
// does not block the answer (the finalization report still lists it).
const DISCLOSED_NOT_CITED = /(?:uchylon\p{L}*|nie\s+(?:został\p{L}*\s+|jest\s+)?powołan\p{L}*|nie\s+powołuj\p{L}*|nie\s+ma\s+(?:tej\s+)?jednostki|brak\s+(?:tej\s+)?jednostki|nie\s+opieram|bez\s+wpływu\s+na\s+(?:wynik|wniosek|odpowiedź))/iu;
export function citedClaim(finding: FinalizationReport["findings"][number]): boolean {
  return !(
    (finding.status === "UNVERIFIED_MARKED" && finding.reference.kind === "statute" && DISCLOSED_NOT_CITED.test(finding.reference.lineText)) ||
    isCaseMaterialFinding(finding)
  );
}

function citationLedger(
  finalization:
    FinalizationReport
): GateICheck {
  const invalid =
    finalization.findings
      .filter(
        (finding) =>
          finding.status !==
            "VERIFIED" && citedClaim(finding)
      );
  return {
    id:
      "CITATION_LEDGER",
    subgate:
      "I-E_CITATION_LEDGER",
    result:
      invalid.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid.length === 0
        ? `references=${finalization.references.length}`
        : `invalid=${invalid.length}`
  };
}

function documentCitations(
  report: {
    accepted: number;
    rejected: number;
    quotedWithoutExactHighlight: number;
  }
): GateICheck {
  const invalid =
    report.rejected +
    report
      .quotedWithoutExactHighlight;
  return {
    id:
      "DOCUMENT_CITATIONS",
    subgate:
      "I-F1_DOCUMENT_CITATIONS",
    result:
      invalid === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid === 0
        ? `accepted=${report.accepted}`
        : `rejected=${report.rejected};unanchoredQuotes=${report.quotedWithoutExactHighlight}`
  };
}

function citations(
  finalization:
    FinalizationReport
): GateICheck {
  const invalid =
    finalization.findings
      .filter(
        (finding) =>
          finding.status !==
            "VERIFIED" && citedClaim(finding)
      );
  return {
    id:
      "LEGAL_CITATIONS",
    subgate:
      "I-E1_LEGAL_CITATIONS",
    result:
      invalid.length === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid.length === 0
        ? `references=${finalization.references.length}`
        : `invalid=${invalid.length}`
  };
}

/** Every open point of the rulings is a signature from the court's own database marked 🟨; no quote or thesis was refuted. */
export function onlyAnchoredRulings(finalization: Pick<FinalizationReport, "findings" | "caseQuoteFindings" | "caseSupportFindings">): boolean {
  const open = finalization.findings.filter((finding) => finding.reference.kind === "case" && finding.status !== "VERIFIED" && !isCaseMaterialFinding(finding));
  return (
    open.length > 0 &&
    open.every((finding) => finding.status === "UNVERIFIED_MARKED" && finding.reference.lineText.includes("🟨 [KOTWICA-URZĘDOWA")) &&
    finalization.caseQuoteFindings.every((finding) => finding.status === "VERIFIED") &&
    finalization.caseSupportFindings.every((finding) => finding.status === "SUPPORTED")
  );
}

function caseSignatures(
  finalization:
    FinalizationReport
): GateICheck {
  const cases =
    finalization.references
      .filter(
        (reference) =>
          reference.kind ===
            "case"
      );
  const invalidRefs =
    finalization.findings
      .filter(
        (finding) =>
          finding.reference
            .kind ===
              "case" &&
          finding.status !==
            "VERIFIED" &&
          // Another proceeding the case's files name ("II W 101/25 ⚠️ [… z materiałów sprawy]"): a fact
          // of the case, marked where it comes from, not a cited judgment to verify.
          !isCaseMaterialFinding(finding)
      );
  const invalidQuotes =
    finalization
      .caseQuoteFindings
      .filter(
        (finding) =>
          finding.status !==
            "VERIFIED"
      );
  const invalidSupport =
    finalization
      .caseSupportFindings
      .filter(
        (finding) =>
          finding.status !==
            "SUPPORTED"
      );

  const invalid =
    invalidRefs.length +
    invalidQuotes.length +
    invalidSupport.length;

  return {
    id:
      "CASE_SIGNATURES",
    subgate:
      "I-F_CASE_SIGNATURES",
    result:
      invalid === 0
        ? "PASS"
        : "BLOCKED",
    detail:
      invalid === 0
        ? `references=${cases.length};quotes=${finalization.caseQuoteFindings.length};support=${finalization.caseSupportFindings.length}`
        : `invalid=${invalid}`
  };
}

export function evaluateGateIInvariants(
  args: {
    events:
      readonly ExecutionEvent[];
    workflowReads:
      DeterministicWorkflowReadReport;
    verificationRecords:
      readonly VerificationRecord[];
    finalization:
      FinalizationReport;
    outputValidation: {
      result: "PASS" | "BLOCKED";
      detail: string;
    };
    documentCitations: {
      accepted: number;
      rejected: number;
      quotedWithoutExactHighlight: number;
    };
  }
): GateIInvariantReport {
  const checks:
    GateICheck[] = [
      routerFirst(args.events),
      coreResources(args.events),
      routerRequiredModules(
        args.events
      ),
      workflowResources(
        args.workflowReads
      ),
      provenance(
        args.verificationRecords
      ),
      sourceHierarchy(
        args.verificationRecords
      ),
      temporalFreshness(
        args.verificationRecords
      ),
      citationLedger(
        args.finalization
      ),
      citations(
        args.finalization
      ),
      caseSignatures(
        args.finalization
      ),
      documentCitations(
        args.documentCitations
      ),
      {
        id:
          "OUTPUT_CONTRACT",
        subgate:
          "I-G_OUTPUT_CONTRACT",
        result:
          args.outputValidation
            .result,
        detail:
          args.outputValidation
            .detail
      },
      {
        id:
          "FINALIZATION",
        subgate:
          "I-H_FINALIZATION",
        // DEGRADED only by marked proceedings of the case's own files: facts, not unverified law
        // (G8 keeps DEGRADED, so a ready document still asks the human to decide).
        result:
          args.finalization.result === "PASS" ||
          (args.finalization.result === "DEGRADED" &&
            args.finalization.findings.every((finding) => finding.status === "VERIFIED" || isCaseMaterialFinding(finding)))
            ? "PASS"
            : "BLOCKED",
        detail:
          `result=${args.finalization.result}`
      }
    ];

  return {
    gate:
      "G39I_COMMON_LEGAL_INVARIANTS",
    result:
      checks.every(
        (check) =>
          check.result ===
            "PASS"
      )
        ? "PASS"
        : "BLOCKED",
    checks,
    verifiedOrSupportedRecords:
      args.verificationRecords
        .filter(
          (record) =>
            record.status ===
              "VERIFIED" ||
            record.status ===
              "SUPPORTED"
        ).length,
    legalReferences:
      args.finalization
        .references.length,
    caseReferences:
      args.finalization
        .references
        .filter(
          (reference) =>
            reference.kind ===
              "case"
        ).length
  };
}
