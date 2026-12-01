import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import { getUpdateStatus, type UpdateStatusResponse } from "../../api.js";
import { ApplicationUpdateAction, ApplicationUpdateProgress } from "./ApplicationUpdateControls.js";
import { useApplicationUpdate } from "./ApplicationUpdateProvider.js";
import { openReleasePage } from "./application-update-messages.js";
import {
  failedUpdateMessage,
  skipUpdateVersion,
  startupUpdate,
  updateHandoffOutcome,
  updateOfferAfterCheck,
  updateStore,
  APP_VERSION,
  UPDATE_CHECK_INTERVAL_MS
} from "./update-prompt.js";

export function UpdatePrompt() {
  const [store] = useState(updateStore);
  const [offer, setOffer] = useState(() => startupUpdate(store));
  const [minimized, setMinimized] = useState(false);
  const [lastAttempt, setLastAttempt] = useState<UpdateStatusResponse["lastAttempt"]>();
  const [outcome, setOutcome] = useState<ReturnType<typeof updateHandoffOutcome>>(null);
  const postponed = useRef<string | null>(null);
  const { flow, busy, state } = useApplicationUpdate();

  useEffect(() => {
    let alive = true;
    const check = () =>
      getUpdateStatus()
        .then((status) => {
          if (!alive) return;
          setLastAttempt(status.lastAttempt);
          // A newer release must not replace the version of an active preparation.
          if (flow.getSnapshot().phase !== "idle") return;
          const nextOutcome = updateHandoffOutcome(store, status.lastAttempt);
          if (nextOutcome) setOutcome(nextOutcome);
          const found = updateOfferAfterCheck(store, status, postponed.current);
          if (found) setOffer(found);
          else if (status.status === "UP_TO_DATE" || status.status === "NO_RELEASE") setOffer(null);
        })
        .catch(() => undefined);
    void check();
    const timer = setInterval(() => void check(), UPDATE_CHECK_INTERVAL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [store, flow]);

  useEffect(() => {
    if (outcome?.kind !== "INSTALLED") return;
    const timer = setTimeout(() => setOutcome(null), 10_000);
    return () => clearTimeout(timer);
  }, [outcome]);

  function postponeOffer() {
    postponed.current = offer?.version ?? null;
    setMinimized(false);
    setOutcome(null);
    setOffer(null);
  }

  if (outcome?.kind === "INSTALLED") return <UpdateInstalledNotice message={outcome.message} />;

  if (offer && (minimized || state.phase !== "idle")) return (
    <aside className="update-download-toast update-application-notice" aria-label={t("Aktualizacja Lex Machina")}>
      <ApplicationUpdateProgress />
      {!busy ? (
        <div className="update-prompt-actions">
          <ApplicationUpdateAction availableVersion={offer.version} releaseUrl={offer.releaseUrl} />
          <Button type="button" onClick={postponeOffer}>{t("Później")}</Button>
        </div>
      ) : null}
    </aside>
  );

  if (!offer) {
    if (!outcome) return null;
    return (
      <aside className="update-download-toast update-application-notice" aria-label={t("Aktualizacja nie została zainstalowana")}>
        <p className="update-prompt-error" role="alert">{outcome.message}</p>
        <Button type="button" onClick={() => setOutcome(null)}>{t("Zamknij")}</Button>
      </aside>
    );
  }

  const version = offer.version;
  const failure = failedUpdateMessage(lastAttempt, version) ?? (outcome?.kind === "FAILED" && outcome.version === version ? outcome.message : null);
  return (
    <div className="update-prompt-overlay">
      <section className="update-prompt" role="dialog" aria-modal="true" aria-labelledby="update-prompt-title">
        <h2 id="update-prompt-title">{t("Dostępna jest nowa wersja Lex Machina")}</h2>
        <p>
          {t("Zainstalowana:")} <strong>{APP_VERSION}</strong> {t("· nowa:")} <strong>{version}</strong>
        </p>
        {failure && state.phase === "idle" && !state.error ? (
          <p className="update-prompt-error" role="alert">{failure}</p>
        ) : null}
        <ApplicationUpdateProgress />
        <div className="update-prompt-actions">
          <ApplicationUpdateAction availableVersion={offer.version} releaseUrl={offer.releaseUrl} onPrepare={() => setMinimized(true)} />
          <Button type="button" onClick={postponeOffer}>{t("Później")}</Button>
          {state.phase === "idle" && !state.error ? (
            <Button type="button" onClick={() => {
              skipUpdateVersion(store, offer.version);
              setOutcome(null);
              setOffer(null);
            }}>{t("Pomiń tę wersję")}</Button>
          ) : null}
        </div>
        {offer.releaseUrl && state.phase === "idle" && !state.error ? (
          <Button type="button" variant="ghost" className="update-prompt-link" onClick={() => void openReleasePage(offer.releaseUrl!)}>
            {t("Co nowego w tej wersji")}
          </Button>
        ) : null}
      </section>
    </div>
  );
}


export function UpdateInstalledNotice({ message }: { message: string }) {
  return (
    <aside className="update-download-toast update-application-notice" aria-label={t("Aktualizacja zainstalowana")}>
      <p role="status">{message}</p>
    </aside>
  );
}
