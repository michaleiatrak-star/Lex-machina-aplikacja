import { DataTable } from "../../ui/layout/DataTable";
import { Panel } from "../../ui/layout/Panel";
import { PageHeader } from "../../ui/layout/PageHeader";
import { useEffect, useState } from "react";
import { getMyUsage, type UsageMonth } from "../../api.js";
import { currentLocale, t } from "../../i18n";

const number = (value: number) => value.toLocaleString(currentLocale());
const monthLabel = (month: string) =>
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString(currentLocale(), { month: "long", year: "numeric" });

/**
 * Ustawienia > Zużycie (Patron's usage page): the tokens the account's conversations used, month by
 * month and per model. A model reached through an account (CLI client) reports no tokens: its
 * calls are shown as not metered.
 */
export function UsagePanel() {
  const [months, setMonths] = useState<UsageMonth[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    getMyUsage()
      .then((result) => {
        if (!cancelled) setMonths(result.months);
      })
      .catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <Panel as="article"><p className="chat-inline-error">{t("Nie udało się wczytać zużycia: {error}", { error })}</p></Panel>;
  if (!months) return <Panel as="article"><p role="status">{t("Wczytywanie zużycia…")}</p></Panel>;
  const current = months[0];
  return (
    <Panel as="article" className="usage-panel">
      <PageHeader as="h2" variant="plain" title={t("Zużycie")} description={t("Tokeny modeli w Twoich rozmowach")} />
      {current ? (
        <div className="usage-summary">
          <div>
            <small>{t("Ten miesiąc: odpowiedzi")}</small>
            <strong>{number(current.total.turns)}</strong>
          </div>
          <div>
            <small>{t("Tokeny wejścia")}</small>
            <strong>{number(current.total.inputTokens)}</strong>
          </div>
          <div>
            <small>{t("Tokeny wyjścia")}</small>
            <strong>{number(current.total.outputTokens)}</strong>
          </div>
          <div>
            <small>{t("Z pamięci podręcznej")}</small>
            <strong>{number(current.total.cacheReadTokens)}</strong>
          </div>
        </div>
      ) : null}
      <DataTable className="lex-case-table usage-table">
        <thead>
          <tr>
            <th scope="col">{t("Miesiąc")}</th>
            <th scope="col">{t("Model")}</th>
            <th scope="col">{t("Odpowiedzi")}</th>
            <th scope="col">{t("Wejście")}</th>
            <th scope="col">{t("Wyjście")}</th>
          </tr>
        </thead>
        <tbody>
          {months.flatMap((month) =>
            month.models.length
              ? month.models.map((row, index) => (
                  <tr key={`${month.month}-${row.model}`}>
                    <td>{index === 0 ? monthLabel(month.month) : ""}</td>
                    <td>
                      {row.model}
                      {row.unmeteredCalls ? <small className="usage-unmetered"> · {t("bez licznika: {count}", { count: String(row.unmeteredCalls) })}</small> : null}
                    </td>
                    <td>{number(row.turns)}</td>
                    <td>{number(row.inputTokens)}</td>
                    <td>{number(row.outputTokens)}</td>
                  </tr>
                ))
              : [
                  <tr key={month.month}>
                    <td>{monthLabel(month.month)}</td>
                    <td colSpan={4}>
                      <small>{t("brak rozmów")}</small>
                    </td>
                  </tr>
                ]
          )}
        </tbody>
      </DataTable>
      <p className="field-help">
        {t("Liczone od wersji 0.2.0, dla rozmów z modelem. ChatGPT i Claude połączone przez konto podają tokeny od wersji 0.2.4; wcześniejsze ich wywołania i modele, które liczby tokenów nie podają, są oznaczone „bez licznika”.")}
      </p>
    </Panel>
  );
}
