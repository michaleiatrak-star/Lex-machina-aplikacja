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

/** Before the account has three answers of its own: the middle of our trials with Claude on 2027-01-02 (six questions). */
const TRIAL: Record<AnswerScope, { seconds: number; tokens: number }> = {
  SHORT: { seconds: 53, tokens: 460_000 },
  FULL: { seconds: 185, tokens: 1_600_000 }
};

/** "zwykle ok. 2 min i 450 tys. tokenów" from this account's own last answers, before them from our trials. */
export function estimateText(estimate: ScopeEstimates[AnswerScope] | undefined, scope: AnswerScope, provider: string): string {
  const taken = estimate ?? (provider.startsWith("anthropic") ? TRIAL[scope] : null);
  if (!taken) return t("szacunek pojawi się po trzech takich odpowiedziach");
  const numbers = {
    minutes: Math.max(1, Math.round(taken.seconds / 60)).toLocaleString(currentLocale()),
    tokens: taken.tokens.toLocaleString(currentLocale(), { notation: "compact", maximumFractionDigits: 1 })
  };
  return estimate ? t("zwykle ok. {minutes} min i {tokens} tokenów", numbers) : t("w naszych próbach ok. {minutes} min i {tokens} tokenów", numbers);
}

export function scopeHint(choice: ScopeChoice, estimates: ScopeEstimates | null, provider: string): string {
  if (choice === "SHORT") return `${t("Krótsza treść, te same kontrole przepisów i cytatów")}; ${estimateText(estimates?.SHORT, "SHORT", provider)}.`;
  if (choice === "FULL") return `${t("Przesłanki, argumenty obu stron, dowody i ryzyka")}; ${estimateText(estimates?.FULL, "FULL", provider)}.`;
  return "";
}

/** What a whole pleading takes, before its start is accepted; measured with Claude only. */
export function pleadingEstimate(provider: string): string {
  return provider.startsWith("anthropic")
    ? t("Całe pismo zajmuje w naszych próbach od ok. 40 minut i 18 mln tokenów (mała sprawa) do ok. 80 minut i 40 mln tokenów (duża).")
    : t("Całe pismo to kilkadziesiąt kroków modelu: zwykle od 40 minut wzwyż.");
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
  const hint = scopeHint(value, estimates, provider);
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
