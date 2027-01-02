import { useEffect, useState } from "react";
import { getCaseUsage, type CaseUsage } from "../../api.js";
import { currentLocale, t } from "../../i18n";

const tokens = (value: number) => value.toLocaleString(currentLocale(), { notation: "compact", maximumFractionDigits: 1 });
const share = (value: number) => value.toLocaleString(currentLocale(), { style: "percent", maximumFractionDigits: 0 });

/** "1,8 mln tokenów (72% z pamięci podręcznej)"; nothing before the first metered answer. */
export function usageText(usage: CaseUsage): string {
  const total = usage.inputTokens + usage.outputTokens;
  if (!total) return "";
  return t("Zużycie w tej sprawie: {total} tokenów (z pamięci podręcznej {cached})", {
    total: tokens(total),
    cached: share(usage.inputTokens ? usage.cacheReadTokens / usage.inputTokens : 0)
  });
}

export function limitText(limit: NonNullable<CaseUsage["limit"]>): string {
  const renews = limit.resetsAt ? new Date(limit.resetsAt).toLocaleString(currentLocale(), { dateStyle: "short", timeStyle: "short" }) : "";
  const used = limit.utilization === undefined ? "" : share(limit.utilization);
  const what = limit.status === "rejected"
    ? t("Limit konta modelu jest wyczerpany.")
    : used
      ? t("Konto modelu wykorzystało {used} limitu: długie pismo może się przerwać.", { used })
      : t("Konto modelu zbliża się do limitu: długie pismo może się przerwać.");
  return renews ? `${what} ${t("Limit odnowi się: {when}.", { when: renews })}` : what;
}

const withoutLimit = ({ limit: _limit, ...rest }: CaseUsage): CaseUsage => rest as CaseUsage;

/** What the case's work has used and, before a long work starts, that the account's limit is near. */
export function CaseUsageNote({ caseId, provider, working }: { caseId: string; provider: string; working: boolean }) {
  const [usage, setUsage] = useState<CaseUsage | null>(null);
  useEffect(() => {
    if (working) return;
    let cancelled = false;
    setUsage(null);
    getCaseUsage(caseId, provider)
      .then((found) => !cancelled && setUsage(found))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [caseId, provider, working]);
  // The renewed limit says nothing of this account any more: the note goes at that moment, also on an idle screen.
  const renews = usage?.limit?.resetsAt;
  useEffect(() => {
    const wait = renews ? new Date(renews).getTime() - Date.now() : Number.NaN;
    if (Number.isNaN(wait)) return;
    const timer = window.setTimeout(() => setUsage((current) => (current ? withoutLimit(current) : current)), Math.min(Math.max(wait, 0), 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [renews]);
  if (!usage) return null;
  const text = usageText(usage);
  return (
    <>
      {text ? <span className="case-usage-note">{text}</span> : null}
      {usage.limit ? <strong className="case-limit-note" role="status">{limitText(usage.limit)}</strong> : null}
    </>
  );
}
