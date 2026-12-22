import { Button } from "../../ui/primitives/controls";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { t } from "../../i18n";
import type { SessionExecutionResponse } from "../../api.js";
import { AUTO_ADVANCE_MESSAGE, optionalWitnessSteps, stepName, workflowProgress } from "./workflow-auto-advance.js";

/** The state of a case workflow after an answer: its closed steps and the one that comes next. */
export type WorkflowStepsView = { workflow: string; closed: string[]; notApplicable?: string[]; next: string | null; waiting?: true; optional?: string[] };

export function workflowSteps(result: SessionExecutionResponse): WorkflowStepsView | null {
  const progress = workflowProgress(result);
  // A long letter's parts have their own buttons.
  if (!progress || result.longDocument?.id) return null;
  const pleading = result.processWorkflow?.checkpoints;
  const withStatus = (...statuses: string[]) => Object.entries(pleading ?? {}).filter(([, status]) => statuses.includes(status)).map(([id]) => id);
  const closed = pleading
    ? withStatus("CLOSED")
    : [...(result.contractWorkflow ?? result.courtWorkflow ?? result.chronologyWorkflow ?? result.orderedCaseWorkflow)?.closedCheckpoints ?? []];
  const optional = optionalWitnessSteps(result);
  const passed = result.orderedCaseWorkflow?.notApplicable ?? [];
  const notApplicable = [...withStatus("NA"), ...passed.filter((id) => !optional.includes(id))];
  if (!closed.length && !progress.next) return null;
  return { workflow: progress.workflow, closed: closed.filter((id) => !passed.includes(id)), ...(notApplicable.length ? { notApplicable } : {}), next: optional.length ? null : progress.next, ...(progress.waiting ? { waiting: true as const } : {}), ...(optional.length ? { optional } : {}) };
}

// Kept in Polish: a message the runtime reads as a command (workflow-revision.ts takes the step's code).
export const repeatStepMessage = (checkpoint: string): string => `Wykonaj ponownie krok „${stepName(checkpoint)}” (${checkpoint}).`;

export const orderStepMessage = (checkpoint: string): string => `Przygotuj: ${stepName(checkpoint)} (${checkpoint}).`;

/**
 * The steps of the case's workflow under the latest answer: a closed one runs again (with the steps that
 * stand on it), the next one runs now. A later step is never offered: the order is part of the method.
 */
export function WorkflowSteps({ steps, disabled, onSend }: { steps: WorkflowStepsView; disabled: boolean; onSend: (message: string) => void }) {
  const skipped = new Set(steps.notApplicable ?? []);
  return (
    <Disclosure className="chat-workflow-steps">
      <DisclosureSummary>{t("Kroki pracy: {workflow}, wykonane {done}", { workflow: t(steps.workflow), done: steps.closed.length })}</DisclosureSummary>
      <ol aria-label={t("Kroki pracy")}>
        {[...steps.closed, ...skipped].map((checkpoint) => (
          <li key={checkpoint}>
            <span className="chat-workflow-step-state">{skipped.has(checkpoint) ? t("nie dotyczy") : t("wykonany")}</span>
            <span>{t(stepName(checkpoint))}</span>
            {skipped.has(checkpoint) ? null : (
              <Button type="button" variant="secondary" disabled={disabled} aria-label={t("Wykonaj ponownie: {step}", { step: t(stepName(checkpoint)) })} onClick={() => onSend(repeatStepMessage(checkpoint))}>
                {t("Wykonaj ponownie")}
              </Button>
            )}
          </li>
        ))}
        {steps.next ? (
          <li key={steps.next} aria-current="step">
            <span className="chat-workflow-step-state">{steps.waiting ? t("czeka na decyzję") : t("następny")}</span>
            <strong>{t(stepName(steps.next))}</strong>
            {steps.waiting ? null : (
              <Button type="button" variant="primary" disabled={disabled} aria-label={t("Wykonaj: {step}", { step: t(stepName(steps.next)) })} onClick={() => onSend(AUTO_ADVANCE_MESSAGE)}>
                {t("Wykonaj")}
              </Button>
            )}
          </li>
        ) : null}
        {(steps.optional ?? []).map((checkpoint) => (
          <li key={checkpoint}>
            <span className="chat-workflow-step-state">{t("na życzenie")}</span>
            <span>{t(stepName(checkpoint))}</span>
            <Button type="button" variant="secondary" disabled={disabled} aria-label={t("Przygotuj: {step}", { step: t(stepName(checkpoint)) })} onClick={() => onSend(orderStepMessage(checkpoint))}>
              {t("Przygotuj")}
            </Button>
          </li>
        ))}
      </ol>
      <p className="field-help">{t("Ponowne wykonanie kroku otwiera też kroki, które z niego korzystają.")}</p>
    </Disclosure>
  );
}
