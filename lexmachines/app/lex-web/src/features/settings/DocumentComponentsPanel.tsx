import { useEffect, useState } from "react";
import { Button } from "../../ui/primitives/controls";
import { getDocumentComponents, installDocumentComponents, restartAfterDocumentComponents, type DocumentComponentsStatus } from "../../api.js";
import { t } from "../../i18n.js";

/** Administrator's on-demand installation of the local document tools. */
export function DocumentComponentsPanel() {
  const [status, setStatus] = useState<DocumentComponentsStatus | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => { void getDocumentComponents().then((value) => { if (active) setStatus(value); }).catch(() => { if (active) setError(true); }); };
    refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  if (!status || status.phase === "unsupported" || status.phase === "ready") return null;
  return <section aria-label={t("Narzędzia dokumentów")} className="maintenance-panel maintenance-panel-embedded">
    <h3>{t("Lokalny odczyt i ochrona danych")}</h3>
    {status.phase === "installing" ? <p role="status">{t("Pobieranie i przygotowanie składników trwa. Nie zamykaj aplikacji.")} {status.progress}</p> : null}
    {status.phase === "restart" ? <>
      <p role="status">{t("Składniki są gotowe. Zapisz pracę i uruchom aplikację ponownie, a następnie ponów odczyt pliku.")}</p>
      <Button type="button" variant="primary" onClick={() => { setError(false); void restartAfterDocumentComponents().catch(() => setError(true)); }}>{t("Uruchom aplikację ponownie")}</Button>
    </> : null}
    {status.phase === "missing" || status.phase === "failed" ? <>
      <p>{status.phase === "failed" ? t("Nie udało się przygotować składników. Sprawdź połączenie i miejsce na dysku, a następnie spróbuj ponownie.") : t("Do odczytu skanów i rozpoznawania danych osobowych potrzebne są dodatkowe składniki. Pobranie wymaga internetu i miejsca na dysku.")}</p>
      <p>{t("Dokumenty pozostają na tym komputerze. Do ukończenia instalacji ochrona danych nie zostanie pominięta.")}</p>
      <Button type="button" variant="primary" onClick={() => { setError(false); void installDocumentComponents().then(setStatus).catch(() => setError(true)); }}>{t("Pobierz składniki dokumentów")}</Button>
    </> : null}
    {error ? <p role="alert">{t("Nie udało się sprawdzić lub uruchomić pobierania. Spróbuj ponownie.")}</p> : null}
  </section>;
}
