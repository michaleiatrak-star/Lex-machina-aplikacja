import { t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";
import { useEffect, useRef, useState } from "react";
import {
  downloadApplicationUpdate,
  getUpdateStatus,
  installStagedApplicationUpdate,
  type UpdateStatusResponse
} from "../../api.js";
import { ApplicationDownloadProgress as DownloadProgressView, useApplicationDownloadProgress } from "./ApplicationDownloadProgress.js";
import { friendlyError, manualUpdateInstruction, manualUpdateReleaseUrl, openReleasePage } from "./application-update-messages.js";
import {
  clearUpdateHandoff,
  failedUpdateMessage,
  rememberUpdateHandoff,
  skipUpdateVersion,
  startupUpdate,
  updateHandoffOutcome,
  updateInterruptsWork,
  updateOfferAfterCheck,
  updateStore,
  APP_VERSION,
  UPDATE_CHECK_INTERVAL_MS
} from "./update-prompt.js";

/** The download's progress while the installer is fetched (as in 0.2.16). */
function ApplicationDownloadProgress() {
  return <DownloadProgressView value={useApplicationDownloadProgress(true)} />;
}

/**
 * Desktop, administrator: a newer version is offered as soon as it is released: the check runs at
 * the start and every hour while the application is open. The window opens at the start; an update
 * found during work is a notice in the corner, never a window over what the user is doing.
 * "Zaktualizuj teraz" downloads the installer (SHA-256 of the GitHub release, Windows also the
 * ProductVersion) and hands it over: Windows runs the update transaction (backup, health check,
 * rollback, restart), macOS opens the .pkg in the system Installer.
 * Restored from 0.2.16 (user 2026-12-02: the updater of the merged interface worked worse).
 */
const UPDATE_STEPS = (macos: boolean): string[] =>
  macos
    ? [t("Pobieranie i sprawdzenie instalatora"), t("Instalator macOS: przejdź jego kroki"), t("Lex Machina otworzy się i pokaże dalsze przygotowanie")]
    : [t("Pobieranie i sprawdzenie instalatora"), t("Instalacja — okno z paskiem postępu pokaże kolejne etapy"), t("Lex Machina uruchomi się sama po instalacji")];

export function UpdatePrompt() {
  const [store] = useState(updateStore);
  const [offer, setOffer] = useState(() => startupUpdate(store));
  const [staged, setStaged] = useState<Awaited<ReturnType<typeof downloadApplicationUpdate>> | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [busy, setBusy] = useState(false);
  // The update's steps on screen until the app hands over to the installer (user report
  // 2026-11-06: the update went on in the background and the user did not know what happened).
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [lastAttempt, setLastAttempt] = useState<UpdateStatusResponse["lastAttempt"]>();
  // The outcome of the update handed over before this start (installed or why not).
  const [outcome, setOutcome] = useState<ReturnType<typeof updateHandoffOutcome>>(null);
  const outcomeChecked = useRef(false);

  // "Później": not asked again about this version until the next start.
  const postponed = useRef<string | null>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const offerRef = useRef(offer);
  offerRef.current = offer;
  const startedAt = useRef(Date.now());

  useEffect(() => {
    let alive = true;
    const check = () =>
      getUpdateStatus()
        .then((status) => {
          if (!alive) return;
          setLastAttempt(status.lastAttempt);
          if (!outcomeChecked.current) {
            outcomeChecked.current = true;
            setOutcome(updateHandoffOutcome(store, status.lastAttempt));
          }
          const found = updateOfferAfterCheck(store, status, postponed.current);
          // A download in progress keeps its own offer.
          if (found && !busyRef.current) {
            if (!offerRef.current && updateInterruptsWork(startedAt.current)) setMinimized(true);
            setOffer(found);
          }
        })
        .catch(() => undefined);
    void check();
    const timer = setInterval(() => void check(), UPDATE_CHECK_INTERVAL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [store]);

  const later = () => {
    if (offer) postponed.current = offer.version;
    setMinimized(false);
    setOffer(null);
  };

  if (minimized && offer) return (
    <aside className="update-download-toast" aria-label={t("Aktualizacja Lex Machina")}>
      {busy ? <ApplicationDownloadProgress /> : <p role="status">{error || message || t("Dostępna jest aktualizacja.")}</p>}
      <Button type="button" onClick={() => setMinimized(false)}>{t("Pokaż aktualizację")}</Button>
      {busy ? null : <Button type="button" onClick={later}>{t("Później")}</Button>}
    </aside>
  );

  if (!offer) {
    if (!outcome) return null;
    return (
      <div className="update-prompt-overlay">
        <section className="update-prompt" role="dialog" aria-modal="true" aria-labelledby="update-outcome-title">
          <h2 id="update-outcome-title">{outcome.kind === "INSTALLED" ? t("Aktualizacja zainstalowana") : t("Aktualizacja nie została zainstalowana")}</h2>
          <p className={outcome.kind === "INSTALLED" ? "update-prompt-status" : "update-prompt-error"} role={outcome.kind === "INSTALLED" ? "status" : "alert"}>
            {outcome.message}
          </p>
          <div className="update-prompt-actions">
            <Button type="button" variant="primary" className="update-prompt-primary" onClick={() => setOutcome(null)}>
              OK
            </Button>
          </div>
        </section>
      </div>
    );
  }
  const failure = failedUpdateMessage(lastAttempt, offer.version) ?? (outcome?.kind === "FAILED" && outcome.version === offer.version ? outcome.message : null);
  const macos = typeof navigator !== "undefined" && /Mac OS X|Macintosh/iu.test(navigator.userAgent);

  async function update(): Promise<void> {
    if (busy || !offer) return;
    setBusy(true);
    setError("");
    setMessage(t("Przygotowuję aktualizację. Po pobraniu zdecydujesz, kiedy ją zainstalować."));
    setStage(1);
    try {
      if (!staged || staged.version !== offer.version) {
        const downloaded = await downloadApplicationUpdate();
        setStaged(downloaded);
        if (downloaded.version !== offer.version) setOffer({ ...offer, version: downloaded.version });
        setMessage(t("Aktualizacja jest gotowa. Zapisz pracę przed rozpoczęciem instalacji."));
        setBusy(false);
        setStage(0);
        return;
      }
      setStage(2);
      setMessage(
        macos
          ? t("Otwieram instalator macOS. Lex Machina zamknie się teraz; przejdź kroki instalatora.")
          : t("Instaluję aktualizację. Lex Machina zamknie się, zaktualizuje i uruchomi ponownie.")
      );
      rememberUpdateHandoff(store, staged.version || offer.version);
      await installStagedApplicationUpdate(staged.receiptToken);
    } catch (problem) {
      clearUpdateHandoff(store);
      const status = { status: "AVAILABLE", currentVersion: APP_VERSION, checkedAt: offer.detectedAt, latestVersion: offer.version, ...(offer.releaseUrl ? { releaseUrl: offer.releaseUrl } : {}) } satisfies UpdateStatusResponse;
      const releaseUrl = manualUpdateReleaseUrl(problem, status);
      if (releaseUrl) {
        try {
          await openReleasePage(releaseUrl);
          setMessage(manualUpdateInstruction(typeof navigator === "undefined" ? "" : navigator.userAgent));
          setBusy(false);
          return;
        } catch {
          // The instruction below without the page.
        }
      }
      setMessage("");
      setError(friendlyError(problem));
      setBusy(false);
      setStage(0);
    }
  }

  return (
    <div className="update-prompt-overlay">
      <section className="update-prompt" role="dialog" aria-modal="true" aria-labelledby="update-prompt-title">
        <h2 id="update-prompt-title">{t("Dostępna jest nowa wersja Lex Machina")}</h2>
        <p>
          {t("Zainstalowana:")} <strong>{APP_VERSION}</strong> {t("· nowa:")} <strong>{offer.version}</strong>
        </p>
        <p>{t("Czy zaktualizować teraz? Dane, sprawy i ustawienia zostają.")}</p>
        {failure && !message && !error ? (
          <p className="update-prompt-error" role="alert" title={lastAttempt?.lastError}>
            {failure}
            {lastAttempt?.lastError ? <small> {t("Ostatni błąd:")} {lastAttempt.lastError}</small> : null}
          </p>
        ) : null}
        {message ? <p className="update-prompt-status" role="status">{message}</p> : null}
        {busy && stage === 1 ? <ApplicationDownloadProgress /> : null}
        {stage === 2 ? (
          <div className="update-prompt-progress">
            <progress aria-label={t("Postęp aktualizacji")} />
            <ol>
              {UPDATE_STEPS(macos).map((label, index) => (
                <li key={label} className={index + 1 < stage ? "done" : index + 1 === stage ? "current" : undefined}>
                  {label}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {error ? <p className="update-prompt-error" role="alert">{error}</p> : null}
        <div className="update-prompt-actions">
          {busy && stage === 1 ? <Button type="button" onClick={() => setMinimized(true)}>{t("Pracuj dalej")}</Button> : null}
          <Button type="button" variant="primary" className="update-prompt-primary" disabled={busy} onClick={() => void update()}>
            {busy ? t("Przygotowuję…") : staged?.version === offer.version ? t("Zainstaluj i uruchom ponownie") : t("Pobierz aktualizację")}
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={later}
          >
            {t("Później")}
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              skipUpdateVersion(store, offer.version);
              setOffer(null);
            }}
          >
            {t("Pomiń tę wersję")}
          </Button>
        </div>
        {offer.releaseUrl ? (
          <Button type="button" className="update-prompt-link" disabled={busy} onClick={() => void openReleasePage(offer.releaseUrl!)}>
            {t("Co nowego w tej wersji")}
          </Button>
        ) : null}
      </section>
    </div>
  );
}
