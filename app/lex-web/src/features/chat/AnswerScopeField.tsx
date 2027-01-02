import { useEffect, useState } from "react";
import { getScopeEstimates, type AnswerScope, type ScopeEstimates } from "../../api.js";
import { SelectField } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";

export type ScopeChoice = "AUTO" | AnswerScope;
const key = (userId: string) => `lex.answerScope.${userId}`;

export const parseScopeChoice = (raw: string | null): ScopeChoice => (raw === "SHORT" || raw === "FULL" ? raw : "AUTO");

export function loadScopeChoice(userId: string): ScopeChoice {
  try {
    return parseScopeChoice(window.localStorage.getItem(key(userId)));
  } catch {
    return "AUTO";
  }
}

export function saveScopeChoice(userId: string, choice: ScopeChoice): void {
  try {
    window.localStorage.setItem(key(userId), choice);
  } catch {
    // Storage unavailable: the choice holds until the application is closed.
  }
}

/** "zwykle ok. 2 min i 450 tys. tokenów" from this account's own last answers; the first ones have nothing to go by. */
export function estimateText(estimate: ScopeEstimates[AnswerScope] | undefined): string {
  if (!estimate) return t("szacunek pojawi się po trzech takich odpowiedziach");
  return t("zwykle ok. {minutes} min i {tokens} tokenów", {
    minutes: Math.max(1, Math.round(estimate.seconds / 60)).toLocaleString(currentLocale()),
    tokens: estimate.tokens.toLocaleString(currentLocale(), { notation: "compact", maximumFractionDigits: 1 })
  });
}

export function scopeHint(choice: ScopeChoice, estimates: ScopeEstimates | null): string {
  if (choice === "SHORT") return `${t("Krótsza treść, te same kontrole przepisów i cytatów")}; ${estimateText(estimates?.SHORT)}.`;
  if (choice === "FULL") return `${t("Przesłanki, argumenty obu stron, dowody i ryzyka")}; ${estimateText(estimates?.FULL)}.`;
  return "";
}

/** "Zakres odpowiedzi" beside the message: automatic, short or full, each with what it usually takes. */
export function AnswerScopeField({ value, onChange, provider, model, working }: {
  value: ScopeChoice;
  onChange: (choice: ScopeChoice) => void;
  provider: string;
  model: string;
  working: boolean;
}) {
  const [estimates, setEstimates] = useState<ScopeEstimates | null>(null);
  useEffect(() => {
    if (working || !model) return;
    let cancelled = false;
    getScopeEstimates(provider, model)
      .then((found) => !cancelled && setEstimates(found))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [provider, model, working]);
  const hint = scopeHint(value, estimates);
  return (
    <span className="chat-answer-scope">
      <SelectField
        aria-label={t("Zakres odpowiedzi")}
        title={t("Zakres odpowiedzi na pytanie. Pisma procesowe zawsze idą w pełnym zakresie.")}
        value={value}
        onChange={(event) => onChange(parseScopeChoice(event.target.value))}
      >
        <option value="AUTO">{t("Zakres: automatycznie")}</option>
        <option value="SHORT">{t("Zakres: krótko")}</option>
        <option value="FULL">{t("Zakres: pełna analiza")}</option>
      </SelectField>
      {hint ? <small>{hint}</small> : null}
    </span>
  );
}
