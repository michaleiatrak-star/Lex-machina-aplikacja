import { DataTable } from "../../ui/layout/DataTable";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import { useCallback, useEffect, useState } from "react";
import {
  ApiError,
  clearAnomalies,
  exportAnomalies,
  getAnomalies,
  type AnomalyEntry,
  type AnomalySeverity,
  type AnomalySummaryRow,
  type AuthenticatedUser
} from "../../api.js";
import { downloadBlob, savedMessage } from "../../app/services/download-file.js";
import { InfoTip } from "../../ui/feedback/InfoTip";

const CODE_TEXT: Record<string, string> = {
  RESOURCE_PATH_CORRECTED: t("model podał błędną ścieżkę lub nazwę; podano jedyny pasujący plik"),
  LEGAL_RESOURCE_NOT_FOUND: t("model próbował wczytać nieistniejący plik skilla"),
  LEGAL_SKILL_NOT_FOUND: t("model podał nieistniejący skill"),
  ROUTER_V3_REQUIRED_FIRST: "odczyt przed routerem v3",
  SESSION_BLOCKED: t("odpowiedź zablokowana przez bramki"),
  FINALIZATION_DEGRADED: t("odpowiedź z niezweryfikowanymi przepisami lub orzeczeniami"),
  SESSION_EXECUTION_FAILED: t("nieobsłużony błąd wykonania")
};

const AREA_TEXT: Record<string, string> = {
  SKILL_PATH: t("ścieżka skilla"),
  CORPUS: "korpus skilli",
  GATE: "bramka",
  SESSION: "sesja",
  EXECUTION: "wykonanie"
};

const PERIODS = [
  { label: "24 godziny", hours: 24 },
  { label: "7 dni", hours: 24 * 7 },
  { label: "30 dni", hours: 24 * 30 }
];

function when(value: string): string {
  return new Date(value).toLocaleString(currentLocale());
}

function detailText(entry: AnomalyEntry): string {
  if (!entry.detail) return "";
  return Object.entries(entry.detail)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`)
    .join(" · ");
}

export function AnomalyJournalSection({ user }: { user: AuthenticatedUser }) {
  const [summary, setSummary] = useState<AnomalySummaryRow[]>([]);
  const [entries, setEntries] = useState<AnomalyEntry[]>([]);
  const [hours, setHours] = useState(24 * 7);
  const [severity, setSeverity] = useState<AnomalySeverity | "">("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // Błąd odczytu dziennika nie może wyglądać jak pusty dziennik ("0 błędów").
  const [loadError, setLoadError] = useState("");
  const admin = user.appRole === "ADMIN";

  const load = useCallback(async () => {
    if (!admin) return;
    setBusy(true);
    try {
      const since = new Date(Date.now() - hours * 3_600_000).toISOString();
      const result = await getAnomalies({ since, limit: 100, ...(severity ? { severity } : {}) });
      setSummary(result.summary);
      setEntries(result.entries);
      setLoadError("");
      setMessage("");
    } catch (failure) {
      setSummary([]);
      setEntries([]);
      setLoadError(failure instanceof ApiError ? failure.code : String(failure));
    } finally {
      setBusy(false);
    }
  }, [admin, hours, severity]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!admin) return null;

  const errors = summary.filter((row) => row.severity === "ERROR").reduce((sum, row) => sum + row.count, 0);
  const warnings = summary.filter((row) => row.severity === "WARN").reduce((sum, row) => sum + row.count, 0);

  async function onExport() {
    try {
      const saved = await downloadBlob(await exportAnomalies(), "lex-nieprawidlowosci.jsonl");
      setMessage(savedMessage(saved, ""));
    } catch (failure) {
      setMessage(failure instanceof ApiError ? failure.code : String(failure));
    }
  }

  async function onClear() {
    if (!window.confirm(t("Wyczyścić cały dziennik nieprawidłowości?"))) return;
    try {
      await clearAnomalies();
      await load();
    } catch (failure) {
      setMessage(failure instanceof ApiError ? failure.code : String(failure));
    }
  }

  return (
    // Collapsed by default: the counts stay in the heading, the filters and tables open on demand.
    <Disclosure className="anomaly-journal">
      <DisclosureSummary className="maintenance-heading">
        <div>
          <strong>
            {t("Dziennik nieprawidłowości")}
            <InfoTip>{t("Błędne ścieżki skilli, blokady i błędy sesji. Dziennik nie zawiera treści spraw.")}</InfoTip>
          </strong>
        </div>
        <span className={errors || loadError ? "anomaly-count anomaly-count-error" : "anomaly-count"}>
          {loadError ? t("dziennik niedostępny") : t("{errors} błędów · {warnings} ostrzeżeń", { errors: errors, warnings: warnings })}
        </span>
      </DisclosureSummary>

      <div className="anomaly-filters">
        <ChoiceSelect
          label={t("Okres")}
           hideLabel
           value={String(hours)}
           options={PERIODS.map((period) => ({ value: String(period.hours), label: period.label }))}
           onValueChange={(value) => setHours(Number(value))}
        />
        <ChoiceSelect
          label={t("Waga")}
           hideLabel
           value={severity}
           options={[
             { value: "", label: t("wszystkie") },
             { value: "ERROR", label: t("błędy") },
             { value: "WARN", label: t("ostrzeżenia") }
           ]}
           onValueChange={(value) => setSeverity(value as AnomalySeverity | "")}
        />
        <Button type="button" disabled={busy} onClick={() => void load()}>{t("Odśwież")}</Button>
        <Button type="button" disabled={busy || !summary.length} onClick={() => void onExport()}>{t("Eksportuj")}</Button>
        <Button type="button" disabled={busy || !summary.length} onClick={() => void onClear()}>{t("Wyczyść")}</Button>
      </div>

      {loadError ? (
        <p className="maintenance-error">{t("Nie udało się wczytać dziennika:")} {loadError}</p>
      ) : summary.length ? (
        <>
          <small>{t("Powtarzające się (ten sam kod i plik):")}</small>
          <div className="anomaly-table-scroll"><DataTable className="anomaly-table">
            <thead>
              <tr><th>{t("Waga")}</th><th>{t("Kod")}</th><th>{t("Plik / cel")}</th><th>{t("Ile")}</th><th>{t("Ostatnio")}</th><th>{t("Model")}</th></tr>
            </thead>
            <tbody>
              {summary.slice(0, 30).map((row) => (
                <tr key={`${row.severity}|${row.code}|${row.target ?? ""}`} className={row.severity === "ERROR" ? "anomaly-error" : ""}>
                  <td>{row.severity === "ERROR" ? "błąd" : "ostrzeżenie"}</td>
                  <td title={CODE_TEXT[row.code] ?? AREA_TEXT[row.area]}>
                    {row.code}
                    {CODE_TEXT[row.code] ? <small>{CODE_TEXT[row.code]}</small> : null}
                  </td>
                  <td className="anomaly-target">{row.target ?? "—"}</td>
                  <td>{row.count}</td>
                  <td>{when(row.lastAt)}</td>
                  <td>{row.providers.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </DataTable></div>

          <Disclosure>
            <DisclosureSummary>{t("Ostatnie wpisy (")}{entries.length})</DisclosureSummary>
            <ul className="anomaly-entries">
              {entries.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className={entry.severity === "ERROR" ? "anomaly-error" : ""}>
                  <strong>{when(entry.at)}</strong> {entry.code} · {AREA_TEXT[entry.area] ?? entry.area}
                  {entry.target ? ` · ${entry.target}` : ""}
                  {entry.provider ? ` · ${entry.provider}/${entry.model ?? ""}` : ""}
                  {entry.detail ? <small>{detailText(entry)}</small> : null}
                </li>
              ))}
            </ul>
          </Disclosure>
        </>
      ) : (
        <small>{t("Brak nieprawidłowości w wybranym okresie.")}</small>
      )}

      {message ? <p className="maintenance-error">{message}</p> : null}
    </Disclosure>
  );
}
