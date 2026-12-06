import { useEffect, useState } from "react";
import { Button } from "../../ui/primitives/controls";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { t } from "../../i18n";
import { enableCaseLawSemantic, getCaseLawSemantic, type CaseLawSemanticStatus } from "../../api.js";

/** Search by meaning in the database: status and, for the administrator, switching it on. */
export function CaseLawSemanticRow({ admin }: { admin: boolean }) {
  const [status, setStatus] = useState<CaseLawSemanticStatus | null>(null);
  const refresh = () => getCaseLawSemantic().then(setStatus).catch(() => undefined);
  useEffect(() => {
    void refresh();
  }, []);
  const busy = Boolean(status && (status.installing || (status.installed && status.indexed < status.documents)));
  useEffect(() => {
    if (!busy) return undefined;
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [busy]);
  if (!status) return null;
  const mb = (bytes: number) => Math.round(bytes / 1024 ** 2);
  return (
    <div className="case-law-semantic">
      <h3>
        {t("Wyszukiwanie po znaczeniu")}
        <InfoTip>{t("Oprócz słów baza szuka orzeczeń o tym samym znaczeniu, np. dla „przedawnienie” także „dawność roszczeń”. Wyniki obu wyszukiwań są łączone. Model działa na tym komputerze (ok. 135 MB, pobierany raz i sprawdzany sumą kontrolną); treść orzeczeń nie jest nigdzie wysyłana.")}</InfoTip>
      </h3>
      {status.installing ? (
        <p className="field-help">
          {status.progress
            ? t("Pobieranie modelu: {received} z {total} MB", { received: mb(status.progress.received), total: mb(status.progress.total) })
            : t("Pobieranie modelu…")}
        </p>
      ) : status.installed ? (
        <p className="field-help">
          {status.indexed >= status.documents
            ? t("Włączone: {indexed} orzeczeń w indeksie.", { indexed: status.indexed })
            : t("Włączone: indeksowanie w tle, {indexed} z {documents} orzeczeń.", { indexed: status.indexed, documents: status.documents })}
        </p>
      ) : admin ? (
        <Button type="button" onClick={() => void enableCaseLawSemantic().then(setStatus)}>{t("Włącz wyszukiwanie po znaczeniu")}</Button>
      ) : (
        <p className="field-help">{t("Wyłączone. Włącza administrator.")}</p>
      )}
      {status.error ? <p className="field-error">{t("Wyszukiwanie po znaczeniu nie działa: {error}. Wyszukiwanie po słowach działa dalej.", { error: status.error })}</p> : null}
    </div>
  );
}
