import type { ProcessPleadingWorkflowState, SessionExecutionResponse } from "../../api.js";
import { checkpointLabel } from "../settings/developer-mode.js";
import { t } from "../../i18n";


// Checkpoint workflows (contract analysis, court analysis, chronology, evidence,
// witness questioning, process pleading in AUTO and CHECKPOINT mode) go on to the next step by
// themselves: after a closed step the chat sends the next one, named in the thread.
// The chain stops on a blocked or empty answer, a step without progress, a step that
// asks the user (WAIT_FOR_USER_MARKER), the end of the workflow or the user's "Zatrzymaj".

export const WAIT_FOR_USER_MARKER = "[CZEKAM NA ODPOWIEDŹ]";
export const AUTO_ADVANCE_MAX_STEPS = 24;
// What the chat sends: the same as a user's "Kontynuuj" (the server takes the step from
// the case's saved state); the step's name goes to the message's description.
export const AUTO_ADVANCE_MESSAGE = "Kontynuuj.";

const STEP_LABELS: Record<string, string> = {
  "AU-F0": "Intake: tryb, dokument i cel",
  "AU-GAP": "Braki danych (INTAKE-GAP)",
  "AU-POV": "Weryfikacja podmiotów umowy",
  "AU-ROUTE": "Wybór modułu dla typu umowy",
  "AU-A": "Moduł A: identyfikacja dokumentu",
  "AU-B": "Moduł B: analiza klauzul",
  "AU-C": "Moduł C: zgodność z prawem",
  "AU-D": "Moduł D: balans umowy",
  "AU-F": "Moduł F: raport końcowy",
  "AU-GENCORE": "Generowanie: rdzeń i tryb redakcji",
  "AU-GENBUILD": "Generowanie: treść dokumentu",
  "AU-GENSHARED": "Generowanie: moduły dodatkowe",
  "AU-HYBRID": "Walidacja hybrydowa",
  "AU-POST": "Kontrola końcowa",
  "AU-STRIP": "Usunięcie znaczników weryfikacji",
  "AU-DISC": "Zastrzeżenie i rejestr kroków",
  SD_VER_COMPLETE: "Skan kompletności akt",
  PASS_I_ISOLATION_CLEAN: "Przejście I: mapa faktów",
  PASS_II_SOURCES_VERIFIED: "Przejście II: kwalifikacja prawna",
  FIRST_VERIFICATION_COMPLETE: "Przejście III: analiza adversarialna",
  FINAL_VERIFICATION_COMPLETE: "Przejście IV: autokorekta i weryfikacja",
  FINAL_GATE_APPROVED: "Bramka przed raportem",
  FINAL_REPORT_PRESENTED: "Raport końcowy",
  SITUATIONAL_REPORT_PRESENTED: "Raport sytuacyjny",
  PROCESS_PLEADING_OFFER_PRESENTED: "Propozycja pisma procesowego",
  DOCUMENT_INVENTORY_COMPLETE: "Inwentaryzacja dokumentów",
  THREAD_IDENTIFICATION_COMPLETE: "Wątki prawne",
  EVENT_EXTRACTION_COMPLETE: "Ekstrakcja zdarzeń",
  TEMPORAL_GATE_COMPLETE: "Bramka czasowa (OŚ-GATE)",
  CONTRADICTION_INDEX_COMPLETE: "Indeks sprzeczności",
  CHRONOLOGY_REPORT_COMPLETE: "Raport chronologiczny",
  "AD-KROK0-BLOKADA": "Kontrola wstępna",
  "AD-KROK0a-MODE": "Wybór trybu analizy",
  "AD-KROK0b-SDVER": "Skan kompletności plików",
  "AD-KROK0c-STINIT": "Rejestr kroków",
  "AD-KROK1-INTAKE": "Zebranie informacji",
  "AD-KROK2-ROUTER": "Wybór modułów oceny",
  "AD-BLOKG-STRONY": "Rejestr stron i świadków",
  "AD-BLOKJ-LAPSUSY": "Lapsusy autorskie",
  "AD-BLOKH-DIS": "Kwestie sporne",
  "AD-KROK3-WYKONANIE": "Ocena dowodów",
  "AD-KROK4-DASHBOARD": "Podsumowanie",
  "PRE-W1a-SD-VER": "Skan kompletności akt",
  "PRE-W1a.4-RZ-SHOW": "Lista załączników",
  "KROK-PRE-W1-INTELLIGENCE": "Rozpoznanie akt",
  "KROK-0-KONTEKST": "Kontekst procesowy",
  "W1-INTAKE": "Charakterystyka świadka",
  "W1-SUPPLEMENT": "Uzupełnienie profilu świadka",
  "W2-THESES-AND-MODEL": "Tezy i model przesłuchania",
  "CHECKPOINT-W2": "Zatwierdzenie tez",
  "W3-QUESTIONS": "Pytania",
  "W4-REHEARSAL": "Próba przesłuchania",
  "W5-BINDER": "Segregator na rozprawę",
  "W6-LIVE-DIRECT": "Wsparcie na sali"
};

/** A step's name without its code. */
export function stepName(checkpoint: string): string {
  return STEP_LABELS[checkpoint] ?? (/^CP-/u.test(checkpoint) ? checkpointLabel(checkpoint) : checkpoint);
}

export function stepLabel(checkpoint: string): string {
  const label = STEP_LABELS[checkpoint];
  return label ? `${checkpoint} — ${label}` : checkpoint;
}

export type WorkflowProgress = {
  workflow: string;
  closed: number;
  next: string | null;
  // The server already runs several steps per request (process pleading AUTO).
  serverBatch?: boolean;
  // CHECKPOINT mode: `next` waits for the user's decision (waiting) or is confirmed by the chat (confirm).
  waiting?: boolean;
  confirm?: boolean;
};

// Process pleading checkpoints the user decides in CHECKPOINT mode (CP-GATE §3C): strategy,
// batch plan, final review before the file. The rest are confirmed by the chat.
export const CHECKPOINT_DECISIONS: ReadonlySet<string> = new Set(["CP-1b", "CP-PD", "CP-PEER"]);
export const CHECKPOINT_CONFIRM_MESSAGE = "tak";

// Prepared on the user's word only, in any order (runtime witness-optional-steps.ts).
const OPTIONAL_WITNESS_STEPS = ["W4-REHEARSAL", "W5-BINDER", "W6-LIVE-DIRECT"];
export function optionalWitnessSteps(result: SessionExecutionResponse): string[] {
  const ordered = result.orderedCaseWorkflow;
  if (ordered?.workflowId !== "WITNESS_QUESTIONING_V1" || !ordered.closedCheckpoints.includes("W3-QUESTIONS")) return [];
  return OPTIONAL_WITNESS_STEPS.filter((step) => !ordered.closedCheckpoints.includes(step) || ordered.notApplicable?.includes(step));
}

/** Where the turn's checkpoint workflow stands, or null for a turn without one. */
export function workflowProgress(result: SessionExecutionResponse): WorkflowProgress | null {
  // A long letter in parts: each part that passed its check is a closed step.
  if (result.longDocument?.id) {
    const long = result.longDocument;
    return { workflow: `Długie pismo „${long.title}”`, closed: long.ok ? long.part : long.part - 1, next: long.next ? `część ${long.next} z ${long.parts}` : null };
  }
  if (result.contractWorkflow) {
    return { workflow: "Analiza umowy", closed: result.contractWorkflow.closedCheckpoints.length, next: result.contractWorkflow.nextCheckpoint };
  }
  if (result.courtWorkflow) {
    return { workflow: "Analiza sądowa", closed: result.courtWorkflow.closedCheckpoints.length, next: result.courtWorkflow.nextCheckpoint };
  }
  if (result.chronologyWorkflow) {
    return { workflow: "Chronologia", closed: result.chronologyWorkflow.closedCheckpoints.length, next: result.chronologyWorkflow.nextCheckpoint };
  }
  if (result.orderedCaseWorkflow) {
    return {
      workflow: result.orderedCaseWorkflow.workflowId === "WITNESS_QUESTIONING_V1" ? "Przesłuchanie świadka" : "Analiza dowodów",
      closed: result.orderedCaseWorkflow.closedCheckpoints.length,
      next: result.orderedCaseWorkflow.nextCheckpoint
    };
  }
  // CHECKPOINT mode (pipeline, TRYB PIPELINE-SZYBKI of shared/CP-GATE.md §3C): an informational
  // step waiting for confirmation is confirmed by the chat itself ("tak" confirms it and runs the
  // next one); only a decision step or a step that asks the user waits for the user's reply.
  if (result.processWorkflow && result.processWorkflow.mode === "CHECKPOINT") {
    const pw = result.processWorkflow;
    const closed = Object.values(pw.checkpoints).filter((status) => status === "CLOSED" || status === "NA" || status === "PENDING_CONFIRMATION").length;
    if (pw.pendingCheckpoint) {
      // A plan for fewer than 30 files is reported, not decided (shared/CP-GATE.md §3C).
      return CHECKPOINT_DECISIONS.has(pw.pendingCheckpoint) && !(pw.pendingCheckpoint === "CP-PD" && pw.awaitsDecision === false)
        ? { workflow: "Pismo procesowe", closed, next: pw.pendingCheckpoint, waiting: true }
        : { workflow: "Pismo procesowe", closed, next: pw.pendingCheckpoint, confirm: true };
    }
    const next = pw.stage === "FINAL" ? null : (Object.entries(pw.checkpoints).find(([, status]) => status === "OPEN")?.[0] ?? null);
    return { workflow: "Pismo procesowe", closed, next };
  }
  if (result.processWorkflow && result.processWorkflow.mode === "AUTO") {
    const closed = Object.values(result.processWorkflow.checkpoints).filter((status) => status === "CLOSED" || status === "NA").length;
    const next =
      result.processWorkflow.stage === "FINAL" || result.processWorkflow.pendingCheckpoint
        ? null
        : (Object.entries(result.processWorkflow.checkpoints).find(([, status]) => status === "OPEN")?.[0] ?? null);
    return { workflow: "Pismo procesowe", closed, next, serverBatch: true };
  }
  return null;
}

/** The key of the closed-step count: each workflow of a case counts its own steps: the five steps
 * of a finished chronology stopped the witness procedure after its first one (run of 2026-12-31). */
export function closedStepsKey(caseId: string, progress: WorkflowProgress | null): string {
  return `${caseId}|${progress?.workflow ?? ""}`;
}

export type AutoAdvanceDecision =
  | { advance: true; next: string; label: string; message: string; meta: string }
  | { advance: false; reason: "NO_WORKFLOW" | "COMPLETE" | "BLOCKED" | "NO_PROGRESS" | "WAITING_FOR_USER" | "LIMIT" };

/**
 * The final review ran in this turn and its step stayed open (PEER-STOP): what is missing only the user has
 * (a sum, a status), so running it again changes nothing. Live pleading 2026-12-25: a second review sent by
 * the chat itself took 580 s and 4.5 M tokens.
 */
export function reviewWaitsForUser(result: SessionExecutionResponse): boolean {
  const pw = result.processWorkflow;
  return pw?.draftWritten?.checkpoint === "CP-PEER" && pw.stage === "W3" && !pw.pendingCheckpoint && pw.checkpoints["CP-PEER"] === "OPEN";
}

/**
 * Whether the chat sends the next step by itself. `closedBefore` is the number of
 * closed steps before this turn (null for the first turn of a chain).
 */
export function autoAdvanceDecision(
  result: SessionExecutionResponse,
  closedBefore: number | null,
  stepsSoFar: number,
  // The meta of the message that asked for this turn (an automatic repair of a part).
  askedMeta?: string
): AutoAdvanceDecision {
  const progress = workflowProgress(result);
  if (!progress) return { advance: false, reason: "NO_WORKFLOW" };
  // A part the gates blocked comes back as a rejected part (its citations to correct): repaired
  // like a part that failed its own check, not a dead end.
  const blockedPart = result.status === "BLOCKED" && result.longDocument?.id && !result.longDocument.ok;
  if (!blockedPart && (result.status !== "DRAFT_PRESENTABLE" || !result.answer?.trim())) return { advance: false, reason: "BLOCKED" };
  // A long letter: the next part after one that passed; a rejected part is written again once
  // with its problems, a second rejection waits for the user.
  const long = result.longDocument;
  if (long?.id) {
    if (!long.next) return { advance: false, reason: "COMPLETE" };
    if (stepsSoFar >= AUTO_ADVANCE_MAX_STEPS) return { advance: false, reason: "LIMIT" };
    const label = `część ${long.next} z ${long.parts}`;
    if (long.ok) return { advance: true, next: label, label, message: `Kontynuuj: napisz część ${long.next} z ${long.parts}.`, meta: `automatycznie · ${progress.workflow} · ${label}` };
    if (askedMeta?.endsWith(`poprawa: ${label}`)) return { advance: false, reason: "NO_PROGRESS" };
    return { advance: true, next: label, label, message: `Popraw część ${long.next} z ${long.parts}.`, meta: `automatycznie · ${progress.workflow} · poprawa: ${label}` };
  }
  if (reviewWaitsForUser(result)) return { advance: false, reason: "WAITING_FOR_USER" };
  if (progress.confirm || progress.waiting) {
    // The server tells a real question from a report ending with the marker (waitingForUser).
    if (progress.waiting || result.waitingForUser === true) return { advance: false, reason: "WAITING_FOR_USER" };
    if (stepsSoFar >= AUTO_ADVANCE_MAX_STEPS) return { advance: false, reason: "LIMIT" };
    const label = stepLabel(progress.next!);
    return { advance: true, next: progress.next!, label: `potwierdzenie ${label}`, message: CHECKPOINT_CONFIRM_MESSAGE, meta: `automatycznie · ${progress.workflow} · potwierdzenie ${label}` };
  }
  if (result.answer?.includes(WAIT_FOR_USER_MARKER) || result.processAuto?.stopped === "WAITING_FOR_USER") {
    return { advance: false, reason: "WAITING_FOR_USER" };
  }
  if (!progress.next) return { advance: false, reason: "COMPLETE" };
  // A refused gate before the report, the theses of the witness procedure (CHECKPOINT-W2): the user decides
  // first, also when the answer lacks the waiting marker.
  if (result.courtWorkflow?.awaitsDecision || result.orderedCaseWorkflow?.awaitsDecision) return { advance: false, reason: "WAITING_FOR_USER" };
  // STOP 2 (W2 closed): the draft's file is made from this turn, the chain goes on to W3.
  if (progress.serverBatch && result.processAuto?.stopped !== "LIMIT_REACHED" && result.processAuto?.stopped !== "STAGE_STOP") return { advance: false, reason: "BLOCKED" };
  // Fewer closed steps than before: the user's correction opened them again, and the step written anew is progress.
  const revised = result.workflowRevision?.checkpoint;
  if (progress.closed === 0 || (revised ? progress.next === revised : progress.closed === closedBefore)) return { advance: false, reason: "NO_PROGRESS" };
  if (stepsSoFar >= AUTO_ADVANCE_MAX_STEPS) return { advance: false, reason: "LIMIT" };
  const label = stepLabel(progress.next);
  return { advance: true, next: progress.next, label, message: AUTO_ADVANCE_MESSAGE, meta: `automatycznie · ${progress.workflow} · krok ${label}` };
}

/**
 * One line for the thread: what was done, what comes next, and what the user does now (user
 * 2026-11-25: lead the user through the case with the system messages). `plain`: a lawyer's
 * words, no step codes.
 */
export function autoAdvanceNote(result: SessionExecutionResponse, decision: AutoAdvanceDecision, plain = false): string | null {
  const progress = workflowProgress(result);
  if (!progress) return null;
  const long = result.longDocument?.id ? result.longDocument : null;
  if (long) {
    const problems = long.ok ? "" : ` Część ${long.part} odrzucona przez walidację: ${long.problems.join("; ")}.`;
    if (decision.advance) return `${progress.workflow}: część ${long.part} z ${long.parts} ${long.ok ? "sprawdzona i zapisana" : "do poprawy"}.${problems} Następnie: ${decision.label} — uruchamiam automatycznie.`;
    if (decision.reason === "COMPLETE") return `${progress.workflow}: wszystkie ${long.parts} części sprawdzone i zapisane. Plik powstaje z całości.`;
    if (decision.reason === "NO_PROGRESS") return `${progress.workflow}:${problems} Poprawa nie pomogła: popraw część ręcznie albo napisz „Popraw część ${long.part} z ${long.parts}”.`;
  }
  const name = (checkpoint: string) => (plain && /^CP-/u.test(checkpoint) ? checkpointLabel(checkpoint) : stepLabel(checkpoint));
  const decisionStep = pleadingDecision(result);
  const toFile = decisionStep ? ` ${t("Całe pismo: do pliku .docx zostało {remaining} z {total} kroków.", { remaining: decisionStep.remaining, total: decisionStep.total })}` : "";
  if (decision.advance) {
    // A confirmation names the step just shown, not the next one (X P 19/26 test, 2026-12-22: "Następny
    // krok: Weryfikacja roszczenia" right after that step's own report).
    if (decision.label.startsWith("potwierdzenie ")) {
      const shown = plain && /^CP-/u.test(decision.next) ? checkpointLabel(decision.next) : stepLabel(decision.next);
      return `${progress.workflow}: ${t("zamknięte kroki {closed}. Potwierdzam krok „{step}” i przechodzę do następnego — automatycznie, nic nie musisz robić.", { closed: progress.closed, step: shown })}`;
    }
    const label = plain && /^CP-/u.test(decision.next) ? checkpointLabel(decision.next) : decision.label;
    return `${progress.workflow}: ${t("zamknięte kroki {closed}. Następny krok: {step} — uruchamiam automatycznie, nic nie musisz robić.", { closed: progress.closed, step: label })}`;
  }
  switch (decision.reason) {
    case "WAITING_FOR_USER":
      if (reviewWaitsForUser(result)) {
        return `${progress.workflow}: ${t("recenzja końcowa wskazała braki, które możesz uzupełnić tylko Ty (lista powyżej). Plik roboczy powstaje teraz. Podaj brakujące dane, a recenzja zostanie powtórzona.")}`;
      }
      if (decisionStep) {
        return `${progress.workflow}: ${t("potrzebna Twoja decyzja — {step}. Przeczytaj propozycję powyżej, potem kliknij „Zatwierdzam, przygotuj pismo” albo napisz, co zmienić.", { step: name(decisionStep.checkpoint) })}${toFile}`;
      }
      if (result.orderedCaseWorkflow?.awaitsDecision && optionalWitnessSteps(result).length) return `${progress.workflow}: ${t("pytania są gotowe. Na życzenie przygotuję też: {steps}. Napisz, czego potrzebujesz, albo „Wystarczy”.", { steps: optionalWitnessSteps(result).map((step) => t(STEP_LABELS[step]!).toLocaleLowerCase()).join(", ") })}`;
      if (result.orderedCaseWorkflow?.awaitsDecision) return `${progress.workflow}: ${t("tezy i model przesłuchania są gotowe. Napisz uwagi albo „Kontynuuj”, a powstaną pytania.")}`;
      if (result.courtWorkflow?.awaitsDecision) return `${progress.workflow}: ${t("kontrola przed raportem końcowym wykazała braki. Uzupełnij je albo napisz „Kontynuuj”, a raport powstanie jako wersja robocza.")}`;
      return `${progress.workflow}: ${t("krok czeka na Twoją odpowiedź. Odpowiedz na pytania powyżej albo napisz „Kontynuuj”, aby iść dalej na założeniach roboczych.")}${progress.next ? ` ${t("Następny krok po odpowiedzi: {step}.", { step: name(progress.next) })}` : ""}`;
    case "COMPLETE":
      return `${progress.workflow}: wszystkie kroki zakończone (${progress.closed}).`;
    case "NO_PROGRESS":
      return `${progress.workflow}: ${t("krok nie został zamknięty, automatyczne przejście zatrzymane.")}${progress.next ? ` ${t("Aktualny krok: {step}.", { step: name(progress.next) })}` : ""} ${t("Napisz „Kontynuuj”, aby spróbować ponownie, albo dopisz brakującą informację.")}`;
    case "LIMIT":
      return `${progress.workflow}: wykonano ${AUTO_ADVANCE_MAX_STEPS} kroków z rzędu. Napisz „Kontynuuj”, aby iść dalej.`;
    case "BLOCKED":
      return progress.next ? `${progress.workflow}: ${t("automatyczne przejście zatrzymane. Aktualny krok: {step}. Napisz „Kontynuuj”, aby wznowić.", { step: name(progress.next) })}` : null;
    default:
      return null;
  }
}

// The pleading's decision steps (CP-1b, CP-PEER) wait for the user; this is what the "Zatwierdzam"
// button sends: the model goes on with the proposed structure and its working assumptions.
// Kept in Polish: a message the runtime and the model read as an instruction.
export const PLEADING_APPROVE_MESSAGE = "Zatwierdzam proponowaną strukturę i założenia robocze. Kontynuuj do pisma.";

export type PleadingDecision = { checkpoint: string; closed: number; remaining: number; total: number };

/**
 * A court pleading's step waiting for the user's decision, with how many steps are left to the
 * file (user 2026-11-25: the chain stopped at CP-1b with no clear way on to the .docx).
 */
export function pleadingDecision(result: SessionExecutionResponse): PleadingDecision | null {
  const pw = result.processWorkflow;
  if (!pw || pw.stage === "FINAL" || pw.documentStatus === "FINAL") return null;
  if (result.status !== "DRAFT_PRESENTABLE") return null;
  const waiting = Boolean(pw.pendingCheckpoint) || result.waitingForUser === true || result.processAuto?.stopped === "WAITING_FOR_USER";
  return waiting ? decisionAt(pw) : null;
}

/**
 * The same decision for a thread opened again: the offer lived only in the open window, so after a restart the note
 * named a button that was not there (live 2026-12-25). The note must be the thread's last word: another
 * conversation of the case, or one already answered, gets no button.
 */
export function storedPleadingDecision(
  state: ProcessPleadingWorkflowState | null,
  messages: ReadonlyArray<{ role: string; content: string }>
): PleadingDecision | null {
  if (!state || state.stage === "FINAL" || state.documentStatus === "FINAL") return null;
  return storedPleadingNote(messages) ? decisionAt(state) : null;
}

/** The thread ends with the note asking for the pleading's decision. */
export function storedPleadingNote(messages: ReadonlyArray<{ role: string; content: string }>): boolean {
  const lastUser = messages.map((message) => message.role).lastIndexOf("user");
  return messages.slice(lastUser + 1).some((message) => message.role === "system" && message.content.includes(t("Zatwierdzam, przygotuj pismo")));
}

function decisionAt(view: Pick<ProcessPleadingWorkflowState, "checkpoints" | "pendingCheckpoint">): PleadingDecision | null {
  const entries = Object.entries(view.checkpoints);
  const closed = entries.filter(([, status]) => status === "CLOSED" || status === "NA").length;
  const checkpoint = view.pendingCheckpoint ?? entries.find(([, status]) => status === "OPEN")?.[0];
  if (!checkpoint) return null;
  return { checkpoint, closed, remaining: entries.length - closed, total: entries.length };
}
