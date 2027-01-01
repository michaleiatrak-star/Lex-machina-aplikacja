// The step register of a pleading confirmed by the application (point 8): every
// status of the STEP-TRACKER is computed from hard evidence of the turn, not taken from the model's
// own table. ST-FINAL goes under the pleading; any step not confirmed makes it
// "SZKIC — NIEZWERYFIKOWANY" with the list of what is missing.
import { statedAmounts } from "./amount-references.js";
import { registerGaps, type RegisterEntry } from "./document-register.js";

export type StepStatus = "DONE" | "WARN" | "OPEN";
export type ConfirmedStep = { id: string; label: string; status: StepStatus; detail: string };

export type PleadingEvidence = {
  register: readonly RegisterEntry[];
  // Documents were delivered for this pleading (the register applies).
  documentsDelivered: boolean;
  // What the strength and schema checks left after their correcting round (null: not run).
  preW2: { schemaLeft: string[]; gapsLeft: string[]; requiredMissing: number } | null;
  // The pipeline's checkpoint register (CP-PRE-W2, CP-AUDYT...), when the pipeline runs.
  checkpoints?: ReadonlyArray<{ checkpoint: string; status: string }>;
  // Gate checks of the turn by id (LEGAL_CITATIONS, CASE_SIGNATURES, DOCUMENT_CITATIONS, FINALIZATION).
  gates: ReadonlyArray<{ id: string; result: string }>;
  answer: string;
  /** A letter written in one answer, without the checkpoints: what the application itself did for the final audit. */
  finalAudit?: { reviewers: number; verdict?: string | undefined; fields: number };
  /** False for an answer that changes points of the letter kept in the case: its list of attachments is not in the answer. */
  wholeLetter?: boolean;
};

const ATTACHMENTS = /(?:^|\n)\s*(?:#+\s*|\*\*)?(?:Załączniki|Wykaz\s+załączników)\b/iu;
const CITATION_GATES: Record<string, string> = {
  LEGAL_CITATIONS: "przepisy",
  CASE_SIGNATURES: "sygnatury orzeczeń",
  DOCUMENT_CITATIONS: "cytaty z dokumentów",
  FINALIZATION: "finalizacja"
};

/**
 * The references left open are only figures marked in the notes beside the letter ("ok. 31 zł ⚠️ [NIEWERYFIKOWANE] rocznie"
 * in the table of refused remarks), none of them in the letter: the letter itself passed. One such estimate kept a finished
 * claim a draft (live pleading 2027-01-01). Anything else open, or the figure in the letter, still fails it.
 */
export function onlyFiguresOfTheNotes(findings: ReadonlyArray<{ status: string; reference: { kind: string; claim: string } }>, letter: string | null): boolean {
  const open = findings.filter((finding) => finding.status !== "VERIFIED");
  if (!letter || !open.length) return false;
  const inLetter = new Set(statedAmounts(letter).map((amount) => amount.key));
  return open.every(({ status, reference }) => status === "UNVERIFIED_MARKED" && reference.kind === "amount" && !letter.includes(reference.claim) && statedAmounts(reference.claim).every((amount) => !inLetter.has(amount.key)));
}

export function confirmedSteps(evidence: PleadingEvidence): ConfirmedStep[] {
  const steps: ConfirmedStep[] = [];
  const closed = (checkpoint: string) => evidence.checkpoints?.some((entry) => entry.checkpoint === checkpoint && entry.status === "CLOSED") === true;
  if (evidence.documentsDelivered) {
    const gaps = registerGaps(evidence.register);
    steps.push(
      !evidence.register.length && closed("CP-1c-skan")
        ? { id: "ST-REJESTR", label: "Rejestr dokumentów", status: "DONE", detail: "przegląd dokumentów zamknięty w ścieżce pisma" }
        : !evidence.register.length
        ? { id: "ST-REJESTR", label: "Rejestr dokumentów", status: "OPEN", detail: "rejestr nie powstał (macierz nie była budowana)" }
        : gaps.length
          ? { id: "ST-REJESTR", label: "Rejestr dokumentów", status: "WARN", detail: `nieprzeczytane: ${gaps.map((entry) => entry.id).join(", ")}` }
          : { id: "ST-REJESTR", label: "Rejestr dokumentów", status: "DONE", detail: `${evidence.register.length}/${evidence.register.length} przeczytane` }
    );
    const covered = evidence.register.filter((entry) => entry.state === "READ" || entry.state === "NO_FACTS");
    const facts = evidence.register.reduce((sum, entry) => sum + entry.facts, 0);
    steps.push(
      !evidence.register.length && closed("CP-1c-macierz")
        ? { id: "ST-MACIERZ", label: "Macierz faktów — pokrycie", status: "DONE", detail: "macierz dowód–teza zamknięta w ścieżce pisma" }
        : !evidence.register.length
        ? { id: "ST-MACIERZ", label: "Macierz faktów — pokrycie", status: "OPEN", detail: "brak macierzy" }
        : covered.length === evidence.register.length && facts > 0
          ? { id: "ST-MACIERZ", label: "Macierz faktów — pokrycie", status: "DONE", detail: `${facts} faktów z ${covered.length} dokumentów` }
          : { id: "ST-MACIERZ", label: "Macierz faktów — pokrycie", status: "WARN", detail: `pokryte ${covered.length}/${evidence.register.length}, faktów ${facts}` }
    );
  }
  const pre = evidence.preW2;
  steps.push(
    closed("CP-PRE-W2")
      ? { id: "ST-PRE-W2", label: "Kontrola planu pisma (cele, schemat argumentu, fragmenty akt)", status: "DONE", detail: "CP-PRE-W2 zamknięty w ścieżce pisma" }
      : !pre
        ? { id: "ST-PRE-W2", label: "Kontrola planu pisma (cele, schemat argumentu, fragmenty akt)", status: "OPEN", detail: "kontrola nie została wykonana" }
        : pre.schemaLeft.length || pre.gapsLeft.length || pre.requiredMissing
          ? {
              id: "ST-PRE-W2",
              label: "Kontrola planu pisma (cele, schemat argumentu, fragmenty akt)",
              status: "WARN",
              detail: [
                ...(pre.schemaLeft.length ? [`schemat: ${pre.schemaLeft.join(", ")}`] : []),
                ...(pre.gapsLeft.length ? [`siła pisma: ${pre.gapsLeft.join(", ")}`] : []),
                ...(pre.requiredMissing ? [`niewykorzystane fragmenty akt: ${pre.requiredMissing}`] : [])
              ].join("; ")
            }
          : { id: "ST-PRE-W2", label: "Kontrola planu pisma (cele, schemat argumentu, fragmenty akt)", status: "DONE", detail: "bez braków po kontroli aplikacji" }
  );
  // The final audit is a step of the pleading's path (CP-AUDYT). A letter written in one answer has no such step: its
  // three reviews close the row (finalAudit); without them there is no row, one that can never close kept every letter a draft.
  if (evidence.checkpoints || evidence.finalAudit) steps.push(
    closed("CP-AUDYT")
      ? { id: "ST-HYBRID", label: "HYBRID-VALIDATION (audyt końcowy)", status: "DONE", detail: "CP-AUDYT zamknięty" }
      : evidence.finalAudit && !evidence.checkpoints
        ? finalAuditStep(evidence.finalAudit)
        : { id: "ST-HYBRID", label: "HYBRID-VALIDATION (audyt końcowy)", status: "OPEN", detail: "wykonuje ścieżka pisma (CP-AUDYT) przed plikiem .docx" }
  );
  if (evidence.documentsDelivered && (evidence.wholeLetter !== false || ATTACHMENTS.test(evidence.answer))) {
    steps.push(
      ATTACHMENTS.test(evidence.answer)
        ? { id: "ST-ZALACZNIKI", label: "Rejestr załączników", status: "DONE", detail: "pismo ma wykaz załączników" }
        : { id: "ST-ZALACZNIKI", label: "Rejestr załączników", status: "WARN", detail: "pismo nie ma wykazu załączników" }
    );
  }
  const failed = evidence.gates.filter((gate) => gate.id in CITATION_GATES && gate.result !== "PASS");
  steps.push(
    failed.length
      ? { id: "ST-CYTATY", label: "Kontrola powołań i cytatów", status: "WARN", detail: `nie przeszły: ${failed.map((gate) => CITATION_GATES[gate.id]).join(", ")}` }
      : { id: "ST-CYTATY", label: "Kontrola powołań i cytatów", status: "DONE", detail: "przepisy, sygnatury i cytaty z dokumentów potwierdzone" }
  );
  return steps;
}

/**
 * HYBRID-VALIDATION of a letter written in one answer, which has no CP-AUDYT to close: the facts, the gaps in
 * evidence and the law were read against the files by the three independent reviewers, the citations have a step
 * of their own, the fields left to fill in are counted. Without the three reviews the audit was not done.
 */
function finalAuditStep(audit: NonNullable<PleadingEvidence["finalAudit"]>): ConfirmedStep {
  const step = { id: "ST-HYBRID", label: "HYBRID-VALIDATION (audyt końcowy)" };
  if (audit.reviewers < 3) return { ...step, status: "OPEN", detail: audit.reviewers ? `recenzja niepełna: ${audit.reviewers} z 3 ról` : "pismo nie przeszło niezależnej recenzji" };
  if (audit.verdict === "PEER-STOP" || !/^PEER-(?:OK|UWAGI)$/u.test(audit.verdict ?? "")) return { ...step, status: "WARN", detail: "recenzent zgłosił wadę krytyczną: sprawdź, czy poprawka jest w piśmie" };
  if (audit.fields) return { ...step, status: "WARN", detail: `pola do uzupełnienia w piśmie: ${audit.fields}` };
  return { ...step, status: "DONE", detail: "trzy niezależne recenzje bez wady krytycznej, bez pustych pól" };
}

export function verified(steps: readonly ConfirmedStep[]): boolean {
  return steps.every((step) => step.status === "DONE");
}

const MARK: Record<StepStatus, string> = { DONE: "✅", WARN: "⚠️", OPEN: "○" };

/** ST-FINAL under the pleading: the verdict, the steps, and the list of what is missing. */
export function stFinal(steps: readonly ConfirmedStep[]): string {
  const open = steps.filter((step) => step.status !== "DONE");
  return [
    `REJESTR KROKÓW (ST-FINAL, potwierdzony przez aplikację): ${open.length ? "SZKIC — NIEZWERYFIKOWANY" : "PISMO ZWERYFIKOWANE"}`,
    "",
    ...steps.map((step) => `- ${MARK[step.status]} ${step.label}: ${step.detail}`),
    ...(open.length ? ["", `Do uzupełnienia przed użyciem pisma: ${open.map((step) => step.label).join("; ")}.`] : [])
  ].join("\n");
}
