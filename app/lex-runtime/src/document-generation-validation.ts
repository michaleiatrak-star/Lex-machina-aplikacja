import type { AuditEvent } from "./audit-trail.js";
import { AuditTrail } from "./audit-trail.js";
import type { ProviderId } from "./providers/types.js";
import type { VerificationRecord } from "./verification-ledger.js";
import { VerificationLedger } from "./verification-ledger.js";

export type DocumentGenerationValidationContext = {
  schemaVersion: 1;
  sourceSessionId: string;
  primarySkill: string;
  provider: ProviderId;
  model: string;
  usedDocumentContext: boolean;
  verificationRecords: VerificationRecord[];
  // The proceeding's own case numbers: G8 does not treat them as case law in the file.
  caseFileNumbers?: string[];
  // Signatures the case's materials name (another proceeding): marked in the file's check, not blocking.
  caseReferences?: string[];
  // The days of the rulings as the sources read in the conversation gave them.
  caseDates?: Array<{ signature: string; date: string; kind?: string | null }>;
  // Values the case itself states (user's messages, case documents): not statutory amounts.
  factAmounts?: string[];
  auditEvents: AuditEvent[];
  // Whether the answer the file is made from holds a ⚠️; absent where the text is not at hand.
  sourceAnswerMarked?: boolean;
  // The source session was blocked only by unverified legal references (DRAFT_PRESENTABLE,
  // DEGRADED) and the user chose a draft with them named (ZAKAZ-14, decision "a").
  // warnings: a structured draft shown over soft warnings (session draftWarnings), named at the head.
  acceptedUnverifiedSource?: { claims: string[]; warnings?: string[] };
};

// Blocked events of a session degraded only by verification: a verification tool refused
// (source unavailable, wording after the t.j. unconfirmed) and the gates that follow from it.
const VERIFICATION_GATES = new Set([
  "G8_HARD_GATE_FINALIZATION",
  "G39I_WORKFLOW_CONTRACT",
  "G39I_TURN_STATE",
  "G39I_COMMON_LEGAL_INVARIANTS",
  "G39H_WORKFLOW_FINALIZATION"
]);

export function verificationOnlyBlock(event: Pick<AuditEvent, "type" | "target" | "status">): boolean {
  return (
    event.status === "BLOCKED" &&
    ((event.type === "tool_decision" && event.target.startsWith("verify_")) ||
      (event.type === "gate" && VERIFICATION_GATES.has(event.target)))
  );
}

/**
 * An answer kept for its file: a complete audit, or one whose only shortfall is references left marked unverified
 * (DEGRADED finalization and the gates that follow from it). Such a letter was dropped, and the model wrote the whole
 * letter again for the file: half the cost of a demand for payment (2.17 of 4.77 USD, run of 2026-12-27).
 */
export function auditKeepsAnswer(
  audit: { result: string; missing?: readonly string[]; violations?: readonly string[] },
  finalization: string,
  events: ReadonlyArray<Pick<AuditEvent, "type" | "target" | "status">>
): boolean {
  if (audit.result === "PASS") return true;
  return (
    // PASS as well: every citation confirmed and one step of the source check unfinished. The better answer had no file, the one
    // with a warning had it (corrected contract, two live runs of 2027-01-01).
    (finalization === "DEGRADED" || finalization === "PASS") &&
    (audit.missing ?? []).length === 0 &&
    (audit.violations ?? []).length > 0 &&
    (audit.violations ?? []).every((violation) => violation === "blocked_event_present") &&
    events.filter((event) => event.status === "BLOCKED" && (event.type === "gate" || event.type === "route")).every(verificationOnlyBlock)
  );
}

export type LocalHybridValidationReport = {
  result: "PASS" | "BLOCKED";
  // Only what makes a file impossible (no text at all) refuses it.
  reasons: string[];
  // Everything else is named with the saved file; the user corrects it in the document (user,
  // 2026-11-20: "blokady pozamieniaj na ostrzeżenia ... gdzie człowiek sam może dokonać korekt").
  warnings: string[];
};

// HYBRID-VAL findings as warnings shown with the file.
export const HYBRID_WARNING_TEXT: Record<string, string> = {
  DRAFT_UNVERIFIED: "dokument ma oznaczenie DRAFT — NIEWERYFIKOWANY: usuń je po sprawdzeniu powołań",
  PRIVACY_TOKEN_REMAINS: "w treści zostały symbole anonimizacji ([PII:…] / [LMPII:…]): wpisz w ich miejsce właściwe dane",
  CONTROL_CHARACTER: "tekst zawiera znaki sterujące (niewidoczne): sprawdź formatowanie w edytorze",
  SOURCE_SESSION_BLOCKED_EVENT: "w rozmowie, z której powstał dokument, był krok zatrzymany przez kontrolę: sprawdź powołania i fakty przed podpisaniem",
  SOURCE_SESSION_UNVERIFIED: "w rozmowie, z której powstał dokument, coś zostało bez potwierdzenia w źródle (znak ⚠️ w odpowiedzi): sprawdź to przed podpisaniem",
  SOURCE_DOCUMENT_AUDIT_MISSING: "brak śladu odczytu dokumentu źródłowego sprawy: porównaj fakty pisma z aktami"
};

export function validateLocalHybridDocument(
  text: string,
  context: DocumentGenerationValidationContext
): LocalHybridValidationReport {
  const reasons: string[] = [];
  const found: string[] = [];
  if (!text.trim()) reasons.push("EMPTY_DOCUMENT");
  // Fields to fill in ([UZUPEŁNIJ: …], ⬛, [Sąd do ustalenia: …]) stay in the file and are
  // named to the user with it (documentCompletenessWarnings): never a reason to refuse the file.
  if (/DRAFT\s*[—-]\s*NIEWERYFIKOWANY/iu.test(text)) found.push("DRAFT_UNVERIFIED");
  if (/\[(?:LMPII|PII):[^\]]+\]/u.test(text)) found.push("PRIVACY_TOKEN_REMAINS");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text)) found.push("CONTROL_CHARACTER");
  // "A step was stopped by a check" stood under a complete contract with one unconfirmed term in its list of changes
  // (live run 2026-12-31): references left unconfirmed are named as that, a step really stopped as before.
  const blocked = context.auditEvents.filter((event) => event.status === "BLOCKED");
  // A source that refused one look-up (a court's page, an act, a register) stops no step: the work went on, and what it
  // left unconfirmed carries its own ⚠️ (a complete lease, live run 2027-01-01).
  const refusedLookUp = (event: AuditEvent) => event.type === "tool_decision" || (event.type === "resource_read" && event.target.startsWith("core-law:"));
  if (blocked.some((event) => !verificationOnlyBlock(event) && !refusedLookUp(event))) found.push("SOURCE_SESSION_BLOCKED_EVENT");
  // A look-up refused and then answered by another (an EU act found at the second try) left nothing to check: the file sent the
  // lawyer to look for a ⚠️ the answer did not have (corrected contract with every check passed, live run 2027-01-01).
  else if (blocked.length && !context.acceptedUnverifiedSource && !(context.sourceAnswerMarked === false && blocked.every((event) => event.type !== "gate"))) found.push("SOURCE_SESSION_UNVERIFIED");
  if (
    context.usedDocumentContext &&
    !context.auditEvents.some(
      (event) => event.type === "resource_read" && event.target.startsWith("local-document:")
    )
  ) {
    found.push("SOURCE_DOCUMENT_AUDIT_MISSING");
  }
  return {
    result: reasons.length === 0 ? "PASS" : "BLOCKED",
    reasons,
    warnings: found
  };
}

/** The findings in words, for the file's warnings. */
export function hybridWarningTexts(codes: readonly string[]): string[] {
  return codes.map((code) => HYBRID_WARNING_TEXT[code] ?? code);
}

export function rebuildGenerationExportState(
  context: DocumentGenerationValidationContext
): { audit: AuditTrail; ledger: VerificationLedger } {
  if (
    context.schemaVersion !== 1 ||
    !context.sourceSessionId ||
    !context.primarySkill ||
    !context.model
  ) {
    throw new Error("GENERATION_VALIDATION_CONTEXT_INVALID");
  }

  const ledger = new VerificationLedger();
  for (const record of context.verificationRecords) {
    ledger.add({ ...record });
  }
  for (const signature of context.caseFileNumbers ?? []) ledger.addCaseFileNumber(signature);
  for (const signature of context.caseReferences ?? []) ledger.addCaseReference(signature);
  for (const { signature, ...decision } of context.caseDates ?? []) ledger.addCaseDate(signature, decision);
  for (const key of context.factAmounts ?? []) ledger.addFactAmount(key);

  const audit = new AuditTrail(
    context.sourceSessionId + ":document-export"
  );
  audit.start({
    sourceSessionId: context.sourceSessionId,
    provider: context.provider,
    model: context.model,
    primarySkill: context.primarySkill,
    continuation: "FINAL_DOCUMENT_EXPORT"
  });

  const replayable = new Set([
    "skill_read",
    "resource_read",
    "route",
    "provider_start",
    "provider_end",
    "tool_decision",
    "gate"
  ]);

  for (const event of context.auditEvents) {
    if (!replayable.has(event.type)) continue;
    if (
      event.type === "gate" &&
      [
        "G8_HARD_GATE_FINALIZATION",
        "G15_SAFE_SESSION_EXECUTION",
        "HYBRID_VALIDATION",
        "G10_EXPORT_GATE"
      ].includes(event.target)
    ) {
      continue;
    }
    audit.record(
      event.type as
        | "skill_read"
        | "resource_read"
        | "route"
        | "provider_start"
        | "provider_end"
        | "tool_decision"
        | "gate",
      event.target,
      // A step the conversation stopped stays in the export's trail as degraded: it is named to
      // the user as a warning with the file (HYBRID-VAL), not a reason to refuse the file.
      event.status === "BLOCKED" ? "DEGRADED" : event.status,
      {
        sourceSequence: event.sequence,
        ...(event.status === "BLOCKED" ? { sourceStatus: "BLOCKED" } : {}),
        ...(event.detail ? { sourceDetail: { ...event.detail } } : {})
      }
    );
  }

  return { audit, ledger };
}
