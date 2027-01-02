import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Checkbox, Button } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import { ApplicationUpdateControls } from "./ApplicationUpdateControls.js";
import { useApplicationUpdate } from "./ApplicationUpdateProvider.js";
import { friendlyError } from "./application-update-messages.js";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  getSkillAutoUpdate,
  getSkillChannelStatus,
  getUpdateStatus,
  isDesktopShell,
  onAuthRestored,
  requestSignInAgain,
  ApiError,
  refreshSkillsFromChannel,
  setSkillAutoUpdate,
  type AuthenticatedUser,
  type SkillAutoUpdateStateResponse,
  type SkillChannel,
  type SkillChannelStatusResponse,
  type UpdateStatusResponse
} from "../../api.js";
import {
  useFloatingPanelDrag
} from "../../ui/primitives/use-floating-panel.js";
import { DomainFallbackSection } from "../settings/DomainFallbackSection.js";
import { SkillRoutingSection } from "../settings/SkillRoutingSection.js";
import { JurisdictionSection } from "../settings/JurisdictionSection.js";
import { LegiIndexSection } from "../settings/LegiIndexSection.js";
import { CoreLawUpdatesSection } from "../settings/CoreLawUpdatesSection.js";
import { RagLocationSection } from "../settings/RagLocationSection.js";
import { BackupSection } from "../settings/BackupSection.js";
import { DedupSection } from "../settings/DedupSection.js";
import { BielikTrainingSection } from "../settings/BielikTrainingSection.js";
import { RoutingModeSection } from "../settings/RoutingModeSection.js";
import { AnomalyJournalSection } from "../settings/AnomalyJournalSection.js";
import { useDeveloperMode } from "../settings/developer-mode.js";
import "./maintenance.css";
import { InfoTip } from "../../ui/feedback/InfoTip";

export { friendlyError, manualUpdateInstruction, manualUpdateReleaseUrl } from "./application-update-messages.js";

const CHANNEL_LABEL: Record<SkillChannel, string> = {
  development: "rozwojowa"
};

function shortDate(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString(currentLocale()) : "—";
}

function autoUpdateOutcomeText(result: NonNullable<SkillAutoUpdateStateResponse["lastResult"]>): string {
  const source = result.source === "channel" && result.channel ? t("kanał {value}", { value: CHANNEL_LABEL[result.channel] }) : "wydanie skilli";
  const target = result.target ? (result.source === "channel" ? ` (commit ${result.target.slice(0, 7)})` : ` ${result.target}`) : "";
  switch (result.outcome) {
    case "INSTALLED":
      return `zainstalowano: ${source}${target}.`;
    case "UP_TO_DATE":
      return `aktualne (${source}).`;
    case "BLOCKED":
      return t("nowsze skille są, ale wydanie nie ma kompletu do weryfikacji ({value}); bez instalacji.", { value: result.detail ?? "brak" });
    default:
      return t("nie udało się ({source}: {value}).", { source: source, value: result.detail ?? "błąd" });
  }
}

function channelUnavailableText(reason: string | undefined): string {
  if (!reason) return t("Nie udało się sprawdzić kanału skilli.");
  if (/GITHUB_HTTP_(403|429)/.test(reason)) {
    return t("GitHub odrzucił sprawdzenie (limit zapytań bez logowania). Spróbuj ponownie za godzinę.");
  }
  if (/fetch failed|ENOTFOUND|ECONN|timeout|aborted/i.test(reason)) {
    return t("Brak połączenia z GitHub — nie sprawdzono kanału skilli.");
  }
  if (reason === "SKILL_CHANNEL_DIRECTORY_MISSING") {
    return t("W repozytorium Lex Machina nie ma katalogu tego kanału.");
  }
  return t("Nie udało się sprawdzić kanału skilli ({reason}).", { reason: reason });
}

export function appStatusLabel(status: string | undefined): string {
  switch (status) {
    case "UP_TO_DATE":
      return "aktualny";
    case "AVAILABLE":
      return t("dostępna aktualizacja");
    case "UNAVAILABLE":
      return t("nie można sprawdzić");
    case "NO_RELEASE":
      return "brak opublikowanego wydania";
    case undefined:
      return "sprawdzanie…";
    default:
      return status;
  }
}

export function MaintenancePanel({
  user,
  embedded = false
}: {
  user: AuthenticatedUser;
  embedded?: boolean;
}) {
  const developer = useDeveloperMode();
  const { busy: updateBusy, receipt } = useApplicationUpdate();
  const [appStatus, setAppStatus] =
    useState<UpdateStatusResponse | null>(null);
  const [channel, setChannel] =
    useState<SkillChannel>("development");
  // Bez wyboru użytkownika panel pokazuje kanał zainstalowanych skilli (znacznik nakładki).
  // Ref, nie stan: refresh() wywołany zaraz po wyborze (i odświeżenie już w toku)
  // widziałby starą wartość i cofał panel do kanału zainstalowanego.
  const channelChosen =
    useRef(false);
  const [skillStatus, setSkillStatus] =
    useState<SkillChannelStatusResponse | null>(null);
  const [autoUpdate, setAutoUpdate] =
    useState<SkillAutoUpdateStateResponse | null>(null);
  const [busy, setBusy] = useState<
    "refresh" | "skills" | null
  >(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [
    minimized,
    setMinimized
  ] = useState(!embedded);
  const floatingDrag =
    useFloatingPanelDrag();

  const desktop = isDesktopShell();
  const appUpdateAvailable =
    appStatus?.status === "AVAILABLE";
  const skillUpdateAvailable =
    skillStatus?.status === "AVAILABLE";

  // "AKTUALNE" only after a finished check said so: never while checking, after an
  // error, or without any result.
  const badge = useMemo(() => {
    if (appUpdateAvailable || skillUpdateAvailable) {
      return "AKTUALIZACJA";
    }
    if (appStatus?.status === "UNAVAILABLE") {
      return "OFFLINE";
    }
    if (!desktop) {
      return "—";
    }
    if (busy === "refresh" || !appStatus) {
      return "SPRAWDZANIE";
    }
    if (error) {
      return t("BŁĄD SPRAWDZANIA");
    }
    return "AKTUALNE";
  }, [
    appStatus,
    appUpdateAvailable,
    skillUpdateAvailable,
    busy,
    error,
    desktop
  ]);

  // Sections are built anew (each loads its data again) after signing in again and on
  // "Sprawdź ponownie": an error of the ended session never stays on the screen.
  const [sectionsEpoch, setSectionsEpoch] = useState(0);
  const [sessionEnded, setSessionEnded] = useState(false);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(
    () =>
      onAuthRestored(() => {
        setSessionEnded(false);
        setSectionsEpoch((value) => value + 1);
        void refreshRef.current();
      }),
    []
  );
  refreshRef.current = () => refresh();

  async function refresh(
    selected: SkillChannel = channel
  ): Promise<void> {
    if (!desktop || busy) return;
    setBusy("refresh");
    setError("");
    try {
      const [application, skills] =
        await Promise.all([
          getUpdateStatus(),
          user.appRole === "ADMIN"
            ? getSkillChannelStatus(selected)
            : Promise.resolve(null)
        ]);
      setAppStatus(application);
      if (user.appRole === "ADMIN") {
        // Starszy runtime bez automatu (404): sekcja bez przełącznika.
        setAutoUpdate(await getSkillAutoUpdate().catch(() => null));
      }
      const installedChannel = skills?.installed?.channel;
      if (!channelChosen.current && installedChannel && installedChannel !== selected) {
        setChannel(installedChannel);
        setSkillStatus(await getSkillChannelStatus(installedChannel));
      } else {
        setSkillStatus(skills);
      }
    } catch (problem) {
      setError(friendlyError(problem));
      setSessionEnded(problem instanceof ApiError && problem.status === 401);
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    void refresh();
  }, [desktop, user.appRole]);

  async function updateSkills(): Promise<void> {
    if (
      user.appRole !== "ADMIN" ||
      busy
    ) {
      return;
    }
    setBusy("skills");
    setError("");
    setMessage(
      t("Pobieram skille z kanału {value} repozytorium Lex Machina, sprawdzam sumę każdego pliku i strukturę, potem aktywuję.", { value: CHANNEL_LABEL[channel] })
    );
    try {
      const result = await refreshSkillsFromChannel(channel);
      setMessage(
        t("Skille odświeżone z kanału {value} ({directory}, commit {value2}, {files} plików). Uruchom ponownie program, aby wczytał nowe skille; przy nieudanym starcie wróci poprzednia wersja.", { value: CHANNEL_LABEL[result.channel], directory: result.directory, value2: result.commit.slice(0, 7), files: result.files })
      );
      setSkillStatus(await getSkillChannelStatus(channel));
    } catch (problem) {
      setMessage("");
      setError(friendlyError(problem));
    } finally {
      setBusy(null);
    }
  }

  async function toggleAutoUpdate(enabled: boolean): Promise<void> {
    setError("");
    try {
      setAutoUpdate(await setSkillAutoUpdate(enabled));
    } catch (problem) {
      setError(friendlyError(problem));
    }
  }

  // Przeglądarka (także dostęp do serwera): bez aktualizacji programu; administrator
  // zarządza tu bazą orzeczeń i wyszukiwarką, które działają po stronie serwera.
  // The case-law library and the web search are in Ustawienia > Integracje i konektory.
  // In the browser (server mode) the application is maintained on the server; the copy of its data is set here as well.
  if (!desktop) return user.appRole === "ADMIN" ? <div className="maintenance-panel maintenance-panel-embedded"><BackupSection /></div> : null;

  if (minimized && !embedded) {
    return (
      <div
        className="maintenance-panel maintenance-panel-minimized"
        data-floating-panel="true"
        style={
          floatingDrag.style
        }
      >
        <span
          className="floating-drag-handle"
          title={t("Przeciągnij panel")}
          aria-label={t("Przeciągnij panel utrzymania")}
          {...floatingDrag.handleProps}
        >
          ⋮⋮
        </span>
        <Button variant="custom"
          type="button"
          className="floating-icon-button"
          aria-label={t("Rozwiń panel utrzymania")}
          title={
            `Utrzymanie · ${badge.toLowerCase()}`
          }
          onClick={() =>
            setMinimized(false)
          }
        >
          🛠
        </Button>
        {badge === "AKTUALIZACJA" ? (
          <span
            className="floating-update-dot"
            aria-label={t("Dostępna aktualizacja")}
          />
        ) : null}
      </div>
    );
  }

  return (
    <Disclosure
      className={
        embedded
          ? "maintenance-panel maintenance-panel-embedded"
          : "maintenance-panel"
      }
      open={embedded ? true : undefined}
      data-floating-panel={
        embedded ? undefined : "true"
      }
      style={
        embedded
          ? undefined
          : floatingDrag.style
      }
    >
      <DisclosureSummary>
        {!embedded ? (
          <span
            className="floating-drag-handle"
            title={t("Przeciągnij panel")}
            aria-label={t("Przeciągnij panel utrzymania")}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            {...floatingDrag.handleProps}
          >
            ⋮⋮
          </span>
        ) : null}
        <span className="maintenance-title">
          <strong>{t("Utrzymanie")}</strong>
        </span>
        <span
          className={
            badge === "AKTUALIZACJA"
              ? "maintenance-badge update"
              : "maintenance-badge"
          }
        >
          {badge}
        </span>
        {!embedded ? (
          <Button variant="custom"
            type="button"
            className="floating-minimize-button"
            aria-label={t("Zminimalizuj panel utrzymania")}
            title={t("Zminimalizuj do ikony")}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setMinimized(true);
            }}
          >
            −
          </Button>
        ) : null}
      </DisclosureSummary>

      <div className="maintenance-body">
        <section>
          <div className="maintenance-heading">
            <div>
              <strong>
                {t("Program")}
                {!/Mac OS X|Macintosh/i.test(typeof navigator !== "undefined" ? navigator.userAgent : "") ? (
                  <InfoTip label={t("Jak aplikacja sprawdza aktualizację?")}>{t("Przed instalacją aplikacja sprawdza wersję pliku, jego pochodzenie i to, czy plik pobrał się poprawnie.")}</InfoTip>
                ) : null}
              </strong>
              <small>
                {appStatus
                  ? `${appStatus.currentVersion} → ${receipt?.version ?? appStatus.latestVersion ?? "—"}`
                  : receipt?.version ?? "sprawdzanie…"}
              </small>
            </div>
            <span>{appStatusLabel(appStatus?.status)}</span>
          </div>

          {user.appRole === "ADMIN" ? (
            <div className="maintenance-application-update">
              <ApplicationUpdateControls
                availableVersion={appUpdateAvailable ? appStatus?.latestVersion : undefined}
                releaseUrl={appStatus?.releaseUrl}
                disabled={Boolean(busy)}
              />
            </div>
          ) : (
            <small>
              {t("Aktualizację programu instaluje administrator.")}
            </small>
          )}
        </section>

        <section>
          <div className="maintenance-heading">
            <div>
              <strong>{t("Skille")}</strong>
              <small>
                {skillStatus
                  ? skillStatus.installed
                    ? `zainstalowane: ${CHANNEL_LABEL[skillStatus.installed.channel]}, commit ${skillStatus.installed.commit.slice(0, 7)} (${shortDate(skillStatus.installed.installedAt)})`
                    : t("zainstalowane: wbudowane w instalator aplikacji")
                  : user.appRole === "ADMIN"
                    ? "sprawdzanie…"
                    : t("stan dostępny administratorowi")}
              </small>
            </div>
            <span>
              {skillStatus?.status === "UNAVAILABLE"
                ? "niedostępne"
                : skillStatus?.status === "AVAILABLE"
                  ? t("do odświeżenia")
                  : skillStatus?.status === "UP_TO_DATE"
                    ? "aktualne"
                    : "—"}
            </span>
          </div>

          {user.appRole === "ADMIN" ? (
            <div className="maintenance-channel">
              <span>{t("Kanał skilli: wersja rozwojowa")}</span>
              <InfoTip label={t("Skąd pochodzą moduły?")}>{t("Aplikacja pobiera moduły z repozytorium projektu Lex Machina.")}</InfoTip>
            </div>
          ) : null}

          {user.appRole === "ADMIN" && autoUpdate ? (
            <label className="maintenance-auto-update">
              <Checkbox
                checked={autoUpdate.enabled}
                disabled={Boolean(busy)}
                onChange={(event) => void toggleAutoUpdate(event.target.checked)}
              />
              {t("Aktualizuj skille automatycznie")}
              <InfoTip>
                {t("Co")} {autoUpdate.intervalHours} {t("godz. program sprawdza skille: zainstalowane z kanału — ten sam kanał; wbudowane — podpisane wydanie skilli, tylko nowsza wersja. Pliki są weryfikowane jak przy ręcznym odświeżeniu, a nowe skille działają po ponownym uruchomieniu programu (nieudany start wraca do poprzednich).")}
              </InfoTip>
            </label>
          ) : null}

          {autoUpdate?.pendingActivation ? (
            <small className="maintenance-trust-warning">
              {t("Nowe skille są pobrane i sprawdzone. Uruchom ponownie program, aby zaczęły działać.")}
            </small>
          ) : null}

          {autoUpdate?.lastResult ? (
            <small>
              {t("Ostatnie automatyczne sprawdzenie:")} {shortDate(autoUpdate.lastResult.at)} — {autoUpdateOutcomeText(autoUpdate.lastResult)}
            </small>
          ) : null}

          {skillStatus?.latest ? (
            <small>
              {t("Najnowsze w kanale:")} {skillStatus.latest.directory}{t(", commit")} {skillStatus.latest.commit.slice(0, 7)} z {shortDate(skillStatus.latest.committedAt)}, {skillStatus.latest.files} {t("plików.")}
            </small>
          ) : null}

          {skillStatus?.status === "UNAVAILABLE" ? (
            <small className="maintenance-trust-warning">
              {channelUnavailableText(skillStatus.unavailableReason)}
            </small>
          ) : null}

          {user.appRole === "ADMIN" ? (
            <Button
              type="button"
              disabled={
                Boolean(busy) ||
                skillStatus?.status === "UNAVAILABLE"
              }
              onClick={() =>
                void updateSkills()
              }
            >
              {busy === "skills"
                ? t("Pobieranie, weryfikacja i aktywacja…")
                : t("Odśwież skille")}
            </Button>
          ) : null}
        </section>

        <Fragment key={sectionsEpoch}>
        <CoreLawUpdatesSection user={user} />

        {user.appRole === "ADMIN" ? <BackupSection /> : null}
        {user.appRole === "ADMIN" ? <RagLocationSection developer={developer} /> : null}
        <DedupSection admin={user.appRole === "ADMIN"} />
        {user.appRole === "ADMIN" ? <RoutingModeSection /> : null}
        {developer && user.appRole === "ADMIN" ? <BielikTrainingSection /> : null}

        <JurisdictionSection />
        <LegiIndexSection />
        <DomainFallbackSection />
        <SkillRoutingSection admin={developer && user.appRole === "ADMIN"} />

        {developer ? <AnomalyJournalSection user={user} /> : null}
        </Fragment>

        <Button variant="custom"
          type="button"
          className="maintenance-refresh"
          disabled={Boolean(busy) || updateBusy}
          onClick={() => {
            setSectionsEpoch((value) => value + 1);
            void refresh();
          }}
        >
          {t("Sprawdź ponownie")}
        </Button>

        {message ? (
          <p className="maintenance-message">
            {message}
          </p>
        ) : null}
        {error ? (
          <p className="maintenance-error">
            {error}
          </p>
        ) : null}
        {sessionEnded ? (
          <Button variant="primary" type="button" onClick={() => requestSignInAgain()}>
            {t("Zaloguj się ponownie")}
          </Button>
        ) : null}
      </div>
    </Disclosure>
  );
}
