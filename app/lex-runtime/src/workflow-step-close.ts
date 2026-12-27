import { stepName } from "./workflow-revision.js";
import { SESSION_EXECUTION_INTERNAL, type SessionExecutionResponse } from "./session-executor.js";

// A workflow step no longer stays open on a refused step or a degraded check (user 2026-12-16:
// "blokada ma być eliminowana, wszędzie, gdzie to jest możliwe"): it closes as a working draft,
// the answer says what was not done and what to check. A step stays open only for privacy, a
// path outside the corpus (the refusal protects data), and for an answer whose citations failed
// their check (finalization BLOCKED: a claim with no evidence or a marker that does not match
// its source).

// Lookups whose refusal is already in the answer (the provision or judgment marked as unverified): a
// local model asking for a provision that does not exist held every step of the workflow,
// with a "powtórz etap" notice on each answer (Bielik, user report 2026-11-06).
const LOOKUP_REFUSALS = /^(?:verify_legal_reference|search_case_law|search_case_law_library|verify_case_law)\b/u;

// Refusals that protect data: the chat's privacy gate, an external source refused by the
// privacy/source policy (federated-legal BLOCKED = POLICY_BLOCKED; an unavailable source is
// DEGRADED), and refusals whose code names privacy, review, access or a path escape.
const HOLDING_TARGET = /^(?:G39I_CHAT_PRIVACY|federated-legal)\b/u;
const HOLDING_CODE =
  /PRIVACY|ANONYMI|PSEUDONYM|NOT_REVIEWED|PROTECTED|CASE_DATA_FORBIDDEN|HOST_FORBIDDEN|DNS_PRIVATE|URL_INVALID|PATH_ESCAPE|INVALID_RESOURCE_PREFIX|ACCESS_DENIED|CASE_ACCESS/u;

// The model picked the page reader for an official source and was told which tool reads it: no data were at stake.
const WRONG_TOOL_CODE = /^AUX_SOURCE_REQUIRES_R2B_R3$/u;

type AuditEventLike = { status: string; target: unknown; detail?: Record<string, unknown> };

function blockedEvents(result: SessionExecutionResponse): AuditEventLike[] {
  return (result[SESSION_EXECUTION_INTERNAL]?.auditEvents ?? []).filter(
    (event) => event.status === "BLOCKED" && !LOOKUP_REFUSALS.test(String(event.target)) && !WRONG_TOOL_CODE.test(String(event.detail?.error ?? ""))
  );
}

function holds(event: AuditEventLike): boolean {
  const target = String(event.target);
  const code = [event.detail?.error, event.detail?.reason, event.detail?.decision].filter((value) => typeof value === "string").join(" ");
  return HOLDING_TARGET.test(target) || HOLDING_CODE.test(target) || HOLDING_CODE.test(code);
}

/** Steps the session audit recorded as BLOCKED (the targets, shortened). */
export function blockedAuditSteps(result: SessionExecutionResponse): string[] {
  return blockedEvents(result)
    .map((event) => String(event.target).slice(0, 120))
    .slice(0, 8);
}

/** The refused steps that still hold a workflow checkpoint: privacy and path refusals only. */
export function holdingAuditSteps(result: SessionExecutionResponse): string[] {
  return blockedEvents(result)
    .filter(holds)
    .map((event) => String(event.target).slice(0, 120))
    .slice(0, 8);
}

// A refused step in words (no gate names for the user).
function stepInWords(target: string): string {
  if (/^TOOL_CALL_BUDGET\b/u.test(target)) return "osiągnięto limit wywołań narzędzi w tej odpowiedzi";
  if (/^CRIMINAL_QUALIFIER\b/u.test(target)) return "nie zastosowano kwalifikatora karnomaterialnego";
  const resource = /^(?:read_legal_resource:|Read:)?([\p{L}\p{N}._/-]+\.(?:md|json|txt))$/u.exec(target);
  if (resource) return `nie wczytano materiału ${resource[1]!.split("/").pop()}`;
  if (/^G\d+[A-Z]?_/u.test(target)) return "nie wszystkie kontrole przebiegu etapu przeszły";
  return `odmówiono kroku ${target.split(/[:\s]/u, 1)[0]!.slice(0, 60)}`;
}

export type WorkflowStepVerdict = {
  // The checkpoint closes (its audit artifact is written and the state saved).
  close: boolean;
  // Closed over a degraded or refused part: the artifact records the real results.
  draft: boolean;
  // Closed as a draft where it was held before: what the user reads at the head of the answer.
  warnings: string[];
  // Privacy or path refusals: the checkpoint stays open (checkpointHeld).
  held: string[];
  // Citations failed their check (finalization BLOCKED): open, with the reason.
  openReason?: "CITATIONS_BLOCKED";
};

/**
 * Whether a stateful workflow step closes. `previousRule` is the rule before 2026-12-16 (all PASS,
 * or a marked draft with no refused step): a step it closes closes as it did, without a notice.
 */
export function workflowStepVerdict(
  result: SessionExecutionResponse,
  workflowId: string,
  previousRule: boolean
): WorkflowStepVerdict {
  const none: WorkflowStepVerdict = { close: false, draft: false, warnings: [], held: [] };
  if (
    result.status !== "DRAFT_PRESENTABLE" ||
    result.audit.closed !== true ||
    result.workflow?.id !== workflowId ||
    // A checkpoint that asked the user stays open until the reply.
    result.waitingForUser === true
  ) {
    return none;
  }
  const clean = result.finalization === "PASS" && result.audit.result === "PASS" && result.workflow.result === "PASS";
  if (previousRule) return { close: true, draft: !clean, warnings: [], held: [] };
  const held = holdingAuditSteps(result);
  if (held.length) return { ...none, held };
  if (result.finalization === "BLOCKED") return { ...none, openReason: "CITATIONS_BLOCKED" };
  const refused = [...new Set(blockedAuditSteps(result).map(stepInWords))];
  const warnings = [
    ...refused,
    ...(result.finalization === "DEGRADED" ? ["nie wszystkie powołania potwierdzono w źródłach (miejsca oznaczone jako niezweryfikowane)"] : []),
    ...(result.workflow.missingResources.length ? ["nie wczytano wszystkich materiałów tego etapu"] : []),
    ...(!refused.length && result.workflow.result !== "PASS" ? ["nie wszystkie kontrole przebiegu etapu przeszły"] : [])
  ];
  return { close: true, draft: !clean, warnings: warnings.length ? warnings : ["kontrola etapu nie przeszła w pełni"], held: [] };
}

// Failures of saving a step after the model answered: the answer is shown, the step stays where it
// was and the user repeats it (before: HTTP 409/503 and the answer lost).
const SAVE_AFTER_ANSWER =
  /^(?:[A-Z_]+_STATE_CONFLICT|WORKFLOW_AUDIT_STORE_UNAVAILABLE|WORKFLOW_AUDIT_RESULT_NOT_PASS|WORKFLOW_AUDIT_EVENTS_[A-Z]+|DOCUMENT_CITATION_SOURCE_(?:CHANGED|UNAVAILABLE))$/u;

/** The code of a save failure after the answer, or null for any other error (privacy, access, integrity). */
export function saveAfterAnswerFailure(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const code = error.message.split(":", 1)[0] ?? "";
  return SAVE_AFTER_ANSWER.test(code) ? code : null;
}

// "CP-1a", "SD-1": what the steps are called in the work itself; a longer code says nothing to the reader.
const SHORT_CODE = /^(?:CP-[\w-]+|[A-Z]{1,3}-[\w]{1,4})$/u;

// One checkpoint by its name; several done in one answer (a contract's analysis) as their range.
function steps(checkpoint: string | readonly string[]): string {
  // The step's name, not its code ("Etap DOCUMENT_INVENTORY_COMPLETE", test 2026-12-22); a pleading's CP-1a is what its steps are called.
  const list = (typeof checkpoint === "string" ? [checkpoint] : checkpoint).map((id) => stepName(id) ?? (SHORT_CODE.test(id) ? id : null)).filter((name) => name !== null);
  return list.length > 1 ? `Etapy: ${list[0]} – ${list.at(-1)}` : list[0] ? (SHORT_CODE.test(list[0]) ? `Etap ${list[0]}` : `Etap „${list[0]}”`) : "Etap pracy";
}

export const STEP_NOTICES = {
  gateRefused:
    "Bramka przed raportem końcowym ma wynik NIE: braki są na liście poniżej. Uzupełnij je i wskaż, który krok wykonać ponownie, albo napisz „Kontynuuj” — raport powstanie wtedy jako wersja robocza z tymi brakami.",
  closedAsDraft: (name: string, checkpoint: string | readonly string[], warnings: readonly string[]): string =>
    `${steps(checkpoint)} („${name}”) ${typeof checkpoint !== "string" && checkpoint.length > 1 ? "zamknięto jako wersje robocze" : "zamknięto jako wersję roboczą"}, z ostrzeżeniem: ${warnings.join("; ")}. Sprawdź wynik poniżej przed jego użyciem; poprawki wskaż w kolejnej wiadomości, a praca przechodzi dalej.`,
  citationsBlocked: (name: string, checkpoint: string | readonly string[]): string =>
    `${steps(checkpoint)} („${name}”) — wynik nie został zapisany: część powołań nie ma potwierdzenia w źródłach, a ich oznaczenia nie zgadzają się ze sprawdzeniem. Odpowiedź poniżej jest robocza; napisz „kontynuuj”, aby powtórzyć etap.`,
  notSaved: (name: string, code: string): string =>
    code.startsWith("DOCUMENT_CITATION_SOURCE_")
      ? `Uwaga: etap „${name}” nie został zapisany — nie udało się potwierdzić, że cytowane fragmenty dokumentów sprawy są aktualne (dokument zmieniony albo niedostępny). Odpowiedź poniżej jest robocza; sprawdź cytaty i ponów etap (np. napisz „kontynuuj”).`
      : /_STATE_CONFLICT$/u.test(code)
        ? `Uwaga: etap „${name}” nie został zapisany — w tym czasie zmieniono stan tej pracy (np. w innym oknie). Odpowiedź poniżej jest robocza; ponów etap (np. napisz „kontynuuj”).`
        : `Uwaga: etap „${name}” nie został zapisany — zapis śladu kontroli jest teraz niedostępny. Odpowiedź poniżej jest robocza; ponów etap za chwilę albo uruchom aplikację ponownie.`
} as const;
