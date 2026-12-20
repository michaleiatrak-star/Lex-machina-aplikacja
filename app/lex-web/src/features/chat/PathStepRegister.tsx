import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { N_, t } from "../../i18n";
import type { MandatoryPathStep, MandatoryPathView } from "../../api.js";

export type StepState = "DONE" | "PARTIAL" | "NOT_DONE";

const LAYERS: Array<[MandatoryPathStep["layer"], string]> = [
  ["ROUTER", N_("Router i bramki")],
  ["SKILL", N_("Wywołane skille")],
  ["VERIFICATION", N_("Weryfikacja")],
  ["HARD_GATE", N_("Bramka obowiązkowa")]
];

const STATE: Record<StepState, string> = {
  DONE: N_("wykonany"),
  PARTIAL: N_("częściowo"),
  NOT_DONE: N_("niewykonany")
};

export type PathLayerRow = { layer: MandatoryPathStep["layer"]; label: string; state: StepState; met: number; counted: number; steps: MandatoryPathStep[] };

/** The path's layers with their state: every required step done, some of them, or none. */
export function pathLayerRows(path: MandatoryPathView): PathLayerRow[] {
  return LAYERS.flatMap(([layer, label]) => {
    const steps = path.steps.filter((step) => step.layer === layer && (step.status === "MET" || step.status === "MISSING"));
    if (!steps.length) return [];
    const met = steps.filter((step) => step.status === "MET").length;
    const state: StepState = met === steps.length ? "DONE" : met > 0 ? "PARTIAL" : "NOT_DONE";
    return [{ layer, label, state, met, counted: steps.length, steps }];
  });
}

/** The latest answer's register of path steps, kept by the application from the audit. */
export function latestPath(messages: ReadonlyArray<{ mandatoryPath?: MandatoryPathView }>): MandatoryPathView | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const path = messages[index]!.mandatoryPath;
    if (path) return path;
  }
  return null;
}

/**
 * Beside the files of the message (user 2026-12-20): which steps of the path the latest answer
 * went through — done, in part, or not at all — each layer with its steps on demand.
 */
export function PathStepRegister({ path }: { path: MandatoryPathView | null }) {
  if (!path) return null;
  const rows = pathLayerRows(path);
  if (!rows.length) return null;
  const met = rows.reduce((sum, row) => sum + row.met, 0);
  const counted = rows.reduce((sum, row) => sum + row.counted, 0);
  return (
    <Disclosure className="chat-path-register">
      <DisclosureSummary>
        {t("Rejestr kroków ścieżki ostatniej odpowiedzi: {met} z {counted}", { met, counted })}
      </DisclosureSummary>
      <ul aria-label={t("Kroki ścieżki")}>
        {rows.map((row) => (
          <li key={row.layer} className={`chat-path-step chat-path-${row.state.toLowerCase()}`}>
            <span className="chat-path-state">{t(STATE[row.state])}</span>
            <strong>{t(row.label)}</strong>
            <small>
              {row.met}/{row.counted}
            </small>
            {row.state !== "DONE" ? (
              <small className="chat-path-missing">
                {t("brak: {steps}", { steps: row.steps.filter((step) => step.status === "MISSING").map((step) => step.label).join(", ") })}
              </small>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="field-help">{t("Rejestr prowadzi aplikacja na podstawie audytu odpowiedzi, nie relacji modelu.")}</p>
    </Disclosure>
  );
}

/** "12 z 40 str." for a file that did not reach the model whole; null when it did or pages are unknown. */
export function pagesSentLabel(delivery: { totalPages?: number; pagesSent?: number; status: string } | undefined): string | null {
  if (!delivery || !delivery.totalPages || delivery.pagesSent === undefined) return null;
  if (delivery.status === "FULL" && delivery.pagesSent >= delivery.totalPages) return null;
  return t("do modelu {sent} z {total} str.", { sent: delivery.pagesSent, total: delivery.totalPages });
}
