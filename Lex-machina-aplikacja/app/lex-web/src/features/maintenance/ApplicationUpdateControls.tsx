import { useState } from "react";
import { t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";
import { ApplicationDownloadProgress } from "./ApplicationDownloadProgress.js";
import { useApplicationUpdate } from "./ApplicationUpdateProvider.js";
import { applicationUpdateError, manualUpdateInstruction, manualUpdateReleaseUrl, openReleasePage } from "./application-update-messages.js";

export function ApplicationUpdateProgress() {
  const { state, progress } = useApplicationUpdate();
  if (state.phase === "preparing") return <ApplicationDownloadProgress value={progress} />;
  if (state.phase === "installing") {
    return (
      <div className="update-prompt-progress">
        <p role="status">{t("Instaluję aktualizację. Lex Machina uruchomi się ponownie po zakończeniu.")}</p>
        <progress aria-label={t("Postęp aktualizacji")} />
      </div>
    );
  }
  if (state.phase === "ready" && !state.error) {
    return <p className="update-prompt-status" role="status">{t("Aktualizacja jest gotowa. Zapisz pracę przed rozpoczęciem instalacji.")}</p>;
  }
  return null;
}

export function ApplicationUpdateAction({
  availableVersion,
  releaseUrl,
  onPrepare,
  disabled = false
}: {
  availableVersion?: string;
  releaseUrl?: string;
  onPrepare?: () => void;
  disabled?: boolean;
}) {
  const { flow, state, busy } = useApplicationUpdate();
  const error = state.phase === "idle" || state.phase === "ready" ? state.error : undefined;
  const manualUrl = manualUpdateReleaseUrl(error, releaseUrl ? { releaseUrl } : null);
  const [opening, setOpening] = useState(false);
  const [openedUrl, setOpenedUrl] = useState("");
  const [openError, setOpenError] = useState("");

  async function openInstaller(url: string) {
    setOpening(true);
    setOpenError("");
    try {
      await openReleasePage(url);
      setOpenedUrl(url);
    } catch (problem) {
      setOpenError(applicationUpdateError(problem));
    } finally {
      setOpening(false);
    }
  }

  if (busy || (!availableVersion && state.phase === "idle" && !error)) return null;
  return (
    <>
      {error ? <p className="update-prompt-error" role="alert">{applicationUpdateError(error)}</p> : null}
      {openError ? <p className="update-prompt-error" role="alert">{openError}</p> : null}
      {manualUrl ? (
        <>
          {openedUrl === manualUrl ? <p role="status">{manualUpdateInstruction(navigator.userAgent)}</p> : null}
          <Button type="button" variant="primary" disabled={disabled || opening} onClick={() => void openInstaller(manualUrl)}>
            {t("Otwórz stronę wydania")}
          </Button>
        </>
      ) : state.phase === "ready" ? (
        <Button type="button" variant="primary" disabled={disabled} onClick={() => void flow.restart()}>
          {t("Uruchom ponownie i zaktualizuj")}
        </Button>
      ) : availableVersion ? (
        <Button type="button" variant="primary" disabled={disabled} onClick={() => {
          onPrepare?.();
          void flow.prepare(availableVersion);
        }}>
          {t("Przygotuj aktualizację")}
        </Button>
      ) : null}
    </>
  );
}

export function ApplicationUpdateControls(props: Parameters<typeof ApplicationUpdateAction>[0]) {
  return (
    <>
      <ApplicationUpdateProgress />
      <ApplicationUpdateAction {...props} />
    </>
  );
}
