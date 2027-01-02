import { runtimeRepairStarted } from "../maintenance/ComponentSetup.js";
import { Button, TextInput } from "../../ui/primitives/controls";
import { currentLocale, t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode
} from "react";
import { AccountSecurityPanel } from "../settings/AccountSecurityPanel.js";
import type {
  SettingsRequest
} from "../chat/MatterChatApp.js";
import { RecoveryAuthPanel } from "./RecoveryAuthPanel.js";
import {
  ForgotPasswordPanel,
  RegisterPanel,
  ResetPasswordPanel,
  VerifyEmailPanel,
  emailLinkFromHash,
  type EmailLinkAction
} from "./ServerAuthPanels.js";
import { AuthLayout } from "./AuthLayout";
import {
  ApiError,
  bootstrapAdmin,
  clearAuthSession,
  getAuthMe,
  getAuthStatus,
  getHealth,
  getServerModeStatus,
  lockAuth,
  login,
  logoutAuth,
  isDesktopShell,
  publicFirstPassword,
  reportUserActivity,
  setAuthenticationFailureHandler,
  notifyAuthRestored,
  type AuthMeResponse,
  type ServerModeStatus,
  desktopRuntimeStatus,
  repairDesktopRuntime,
  type DesktopRuntimeStatus
} from "../../api.js";

const App = lazy(() => import("../../app/App.js").catch((error: unknown) => {
  console.error("LEX_WORKSPACE_LOAD_ERROR", error);
  return { default: WorkspaceLoadFailure };
}));

function WorkspaceLoadFailure({onLogout}: {onLogout: () => void}) {
  return (
    <main className="password-change-required">
      <p role="alert">{t("Nie udało się załadować przestrzeni roboczej.")}</p>
      <Button type="button" onClick={() => window.location.reload()}>{t("Odśwież okno")}</Button>
      <Button variant="secondary" type="button" onClick={onLogout}>{t("Wyloguj")}</Button>
    </main>
  );
}

const USER_ACTIVITY_REPORT_INTERVAL_MS =
  60_000;

type AuthPhase =
  | "checking"
  | "bootstrap"
  | "login"
  | "recover"
  | "register"
  | "forgot"
  | "email-link"
  | "authenticated"
  | "locked";

function AuthPanel({
  phase,
  lastUser,
  onAuthenticated,
  onChangeUser,
  onRecover,
  temporaryAdminCredentialsActive,
  runtimeUnreachable = false,
  runtimeStatus = null,
  serverMode = null,
  onRegister,
  onForgotPassword
}: {
  phase: "bootstrap" | "login" | "locked";
  lastUser?: AuthMeResponse["user"];
  onAuthenticated: (
    value: AuthMeResponse
  ) => void;
  onChangeUser: () => void;
  onRecover: () => void;
  temporaryAdminCredentialsActive: boolean;
  runtimeUnreachable?: boolean;
  runtimeStatus?: DesktopRuntimeStatus | null;
  serverMode?: ServerModeStatus | null;
  onRegister?: () => void;
  onForgotPassword?: () => void;
}) {
  const serverLogin = serverMode?.serverMode === true;
  const [repairMessage, setRepairMessage] = useState("");
  const [loginName, setLoginName] =
    useState(
      phase === "locked"
        ? lastUser?.loginName ?? ""
        : phase === "login" &&
            !lastUser &&
            temporaryAdminCredentialsActive
          ? "admin"
          : ""
    );
  const [displayName, setDisplayName] =
    useState("");
  const [password, setPassword] =
    useState("");
  const [error, setError] =
    useState("");
  const [retryAfter, setRetryAfter] =
    useState<string | undefined>();
  const [submitting, setSubmitting] =
    useState(false);
  const nativeUnlock =
    isDesktopShell() &&
    phase !== "bootstrap" &&
    lastUser?.loginName ===
      "local-admin";

  const retryLabel = useMemo(() => {
    if (!retryAfter) return "";
    const timestamp =
      Date.parse(retryAfter);
    if (!Number.isFinite(timestamp)) {
      return "";
    }
    return new Date(
      timestamp
    ).toLocaleTimeString(
      currentLocale()
    );
  }, [retryAfter]);

  async function submit(): Promise<void> {
    if (
      !loginName.trim() ||
      (
        !nativeUnlock &&
        !password
      ) ||
      (
        phase === "bootstrap" &&
        !displayName.trim()
      )
    ) {
      return;
    }

    setSubmitting(true);
    setError("");
    setRetryAfter(undefined);

    try {
      const result =
        phase === "bootstrap"
          ? await bootstrapAdmin({
              loginName,
              displayName,
              password
            })
          : await login({
              loginName,
              password:
                nativeUnlock
                  ? "__LEX_NATIVE_LOGIN__"
                  : password
            });

      setPassword("");
      onAuthenticated({
        user: result.user,
        session: result.session
      });
    } catch (failure) {
      setPassword("");
      if (
        failure instanceof ApiError &&
        failure.code ===
          "AUTH_BACKOFF_ACTIVE"
      ) {
        setError(
          t("Zbyt wiele nieudanych prób. Logowanie jest chwilowo wstrzymane.")
        );
        setRetryAfter(
          failure.retryAfter
        );
      } else if (
        failure instanceof ApiError &&
        failure.code ===
          "ACCOUNT_DOMAIN_BLOCKED"
      ) {
        setError(t("Konta w tej domenie nie mogą korzystać z aplikacji Lex Machina."));
      } else if (
        failure instanceof ApiError &&
        failure.code ===
          "INVALID_BOOTSTRAP_REQUEST"
      ) {
        setError(
          t("Sprawdź login, nazwę użytkownika i hasło. Nowe hasło musi mieć co najmniej 10 znaków.")
        );
      } else if (
        failure instanceof ApiError &&
        failure.code ===
          "TEMPORARY_ADMIN_LOCAL_ONLY"
      ) {
        // A server open to the internet: the first password of "admin" is replaced on the server itself.
        setError(
          t("Konto admin z pierwszym hasłem można zabezpieczyć tylko na serwerze: administrator ustawia hasło poleceniem create-admin, potem logowanie działa stąd.")
        );
      } else if (
        failure instanceof ApiError &&
        failure.code ===
          "NOT_AVAILABLE_IN_BROWSER" &&
        phase === "bootstrap"
      ) {
        setError(
          t("Pierwsze konto zakłada się na samym serwerze (polecenie create-admin), nie przez internet.")
        );
      } else if (!(failure instanceof ApiError)) {
        // The request never reached the runtime (zgłoszenie 2026-10-09, macOS: this
        // showed as a wrong password).
        setError(
          t("Brak połączenia z lokalnym silnikiem Lex Machina — logowanie nie zostało sprawdzone. Uruchom aplikację ponownie; jeśli to się powtarza, zgłoś błąd.")
        );
      } else if (
        failure instanceof ApiError &&
        failure.code === "AUTH_BUSY"
      ) {
        setError(
          t("Silnik Lex Machina jest teraz zajęty i nie sprawdził hasła. Spróbuj ponownie za chwilę.")
        );
      } else if (
        phase !== "bootstrap" &&
        failure instanceof ApiError &&
        failure.code !== "INVALID_CREDENTIALS" &&
        failure.status !== 401
      ) {
        // A failure of the runtime is not a wrong password (zgłoszenie 2026-12-15: after a long
        // wait the correct password showed as wrong).
        setError(
          t("Logowanie nie zostało sprawdzone: błąd silnika Lex Machina ({code}, HTTP {status}). Hasło nie zostało odrzucone. Spróbuj ponownie; jeśli to się powtarza, uruchom aplikację ponownie i dołącz plik runtime.log do zgłoszenia.", { code: failure.code, status: String(failure.status) })
        );
      } else {
        setError(
          phase === "bootstrap"
            ? t("Nie udało się utworzyć konta właściciela.")
            : t("Nieprawidłowa nazwa użytkownika lub hasło.")
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      sideBrand
      titleId="auth-title"
      title={phase === "bootstrap"
        ? t("Utwórz konto właściciela")
        : phase === "locked"
          ? t("Lex Machina jest zablokowana")
          : t("Zaloguj się")}
      titleAside={
        <InfoTip>
          {phase === "bootstrap"
            ? t("Pierwsze konto administruje aplikacją; dostęp do spraw nadaje się osobno.")
            : t("Sesja i odblokowane klucze są tylko w pamięci lokalnej usługi aplikacji.")}
        </InfoTip>
      }
    >
      {phase !== "bootstrap" && runtimeUnreachable && (
        <div className="auth-onboarding-note" role="alert">
          <strong>{t("Brak połączenia z lokalnym silnikiem")}</strong>
          <span>
            {t("Aplikacja nie otrzymała odpowiedzi od lokalnej usługi aplikacji, więc nie może sprawdzić logowania ani danych pierwszego logowania. Uruchom aplikację ponownie.")}
          </span>
          {runtimeStatus?.error && (
            <span>
              {t("Przyczyna:")} <code>{runtimeStatus.error}</code>
            </span>
          )}
          {runtimeStatus?.logPath && (
            <span>
              {t("Dziennik błędów:")} <code>{runtimeStatus.logPath}</code>
            </span>
          )}
          {runtimeStatus?.repairAvailable && (
            <Button variant="secondary"
              type="button"
              onClick={() => {
                setRepairMessage("");
                repairDesktopRuntime()
                  .then(() => window.dispatchEvent(new Event(runtimeRepairStarted)))
                  .catch((failure) => setRepairMessage(failure instanceof ApiError ? failure.code : String(failure)));
              }}
            >
              {t("Napraw instalację (pobierz brakujące komponenty)")}
            </Button>
          )}
          {repairMessage && <span>{repairMessage}</span>}
        </div>
      )}

      {/* Shown until the admin's password is changed, whoever signed in last
          (zgłoszenie 2026-10-09: znikało po pierwszej próbie logowania). */}
      {phase !== "bootstrap" &&
        temporaryAdminCredentialsActive && (
        <div
          className="auth-onboarding-note"
          role="status"
        >
          <strong>{t("Pierwsze logowanie")}</strong>
          <span>
            {t("Login: admin, hasło: admin. Dane są tymczasowe i znikną z tego ekranu po ustawieniu własnego hasła.")}
          </span>
        </div>
      )}

      <form onSubmit={(event) => {
        event.preventDefault();
        if (!submitting) void submit();
      }}>
        {phase === "bootstrap" && (
          <label>
            {t("Nazwa wyświetlana")}
            <TextInput
              value={displayName}
              autoComplete="name"
              maxLength={120}
              onChange={(event) =>
                setDisplayName(
                  event.target.value
                )
              }
            />
          </label>
        )}

        <label>
          {serverLogin ? t("Adres e-mail lub login") : t("Login")}
          <TextInput
            value={loginName}
            autoComplete="username"
            maxLength={serverLogin ? 254 : 64}
            disabled={
              phase === "locked" &&
              Boolean(lastUser)
            }
            onChange={(event) =>
              setLoginName(
                event.target.value
              )
            }
          />
        </label>

        {nativeUnlock ? (
          <p className="auth-copy">
            {t("Konto odblokowuje systemowy magazyn poświadczeń; hasło aplikacji nie jest potrzebne.")}
            <InfoTip>{t("Windows: Menedżer poświadczeń, macOS i Linux: pęk kluczy.")}</InfoTip>
          </p>
        ) : (
          <label>
            {t("Hasło")}
            <TextInput
              type="password"
              value={password}
              autoComplete={
                phase === "bootstrap"
                  ? "new-password"
                  : "current-password"
              }
              maxLength={128}
              onChange={(event) =>
                setPassword(
                  event.target.value
                )
              }
            />
          </label>
        )}

        {error && (
          <div className="alert alert-error auth-alert" role="alert">
            {error}
            {retryLabel
              ? t(" {value}", { value: t("Ponowna próba po {time}.", { time: retryLabel }) })
              : ""}
          </div>
        )}

        <Button variant="primary"
          type="submit"
          className="auth-submit"
          disabled={
            submitting ||
            !loginName.trim() ||
            (
              !nativeUnlock &&
              !password
            ) ||
            (
              phase === "bootstrap" &&
              !displayName.trim()
            )
          }
        >
          {submitting
            ? t("Weryfikuję…")
            : phase === "bootstrap"
              ? t("Utwórz konto")
              : t("Zaloguj")}
        </Button>
      </form>

      <div className="auth-workspace-actions">
        {phase !== "bootstrap" && (
          <Button variant="secondary"
            type="button"
            className="auth-change-user"
            onClick={onRecover}
          >
            {t("Odzyskaj konto kodem odzyskiwania")}
          </Button>
        )}

        {/* Tryb serwerowy: rejestracja i reset hasła przez e-mail. */}
        {phase === "login" && serverLogin && serverMode?.registration && (
          <>
            <Button variant="secondary"
              type="button"
              className="auth-change-user"
              onClick={onForgotPassword}
            >
              {t("Nie pamiętam hasła")}
            </Button>
            <Button variant="secondary"
              type="button"
              className="auth-change-user"
              onClick={onRegister}
            >
              {t("Załóż konto")}
            </Button>
          </>
        )}

        {phase === "locked" && (
          <Button variant="secondary"
            type="button"
            className="auth-change-user"
            onClick={onChangeUser}
          >
            {t("Zmień użytkownika")}
          </Button>
        )}
      </div>

      <p className="auth-footnote">
        {t("Hasło nie jest zapisywane. Zamknięcie procesu aplikacji unieważnia wszystkie sesje.")}
      </p>
    </AuthLayout>
  );
}

export default function AuthenticatedApp() {
  const [phase, setPhase] =
    useState<AuthPhase>(
      "checking"
    );
  const [auth, setAuth] =
    useState<AuthMeResponse | null>(
      null
    );
  const [lastUser, setLastUser] =
    useState<
      AuthMeResponse["user"] | undefined
    >();
  // The application of the last signed-in user, kept mounted across a lock.
  const [retained, setRetained] =
    useState<{
      user: AuthMeResponse["user"];
      key: string;
    } | null>(null);
  useEffect(() => {
    if (!auth) {
      return;
    }
    setRetained((current) =>
      current &&
      current.user.userId ===
        auth.user.userId
        ? { ...current, user: auth.user }
        : {
            user: auth.user,
            key: `${auth.user.userId}:${auth.session.sessionId}`
          }
    );
  }, [auth]);
  const [now, setNow] =
    useState(() => Date.now());
  const [
    settingsRequest,
    setSettingsRequest
  ] = useState<SettingsRequest | null>(
    null
  );
  const changedAuth = useRef<AuthMeResponse | null>(null);
  const [
    temporaryAdminCredentialsActive,
    setTemporaryAdminCredentialsActive
  ] = useState(false);
  const [runtimeUnreachable, setRuntimeUnreachable] =
    useState(false);
  const [runtimeStatus, setRuntimeStatus] =
    useState<DesktopRuntimeStatus | null>(null);
  const [serverMode, setServerMode] =
    useState<ServerModeStatus | null>(null);
  const [emailLink, setEmailLink] =
    useState<EmailLinkAction | null>(null);
  useEffect(() => {
    let cancelled = false;

    const initialize =
      async () => {
        try {
          const [, status, server] =
            await Promise.all([
              getHealth(),
              getAuthStatus(),
              getServerModeStatus()
            ]);
          if (cancelled) {
            return;
          }
          setServerMode(server);
          // A link from an e-mail (server mode): verification or password reset.
          const link =
            server.serverMode
              ? emailLinkFromHash(window.location.hash)
              : null;
          if (link) {
            setEmailLink(link);
            setPhase("email-link");
            return;
          }

          setTemporaryAdminCredentialsActive(
            status.temporaryAdminCredentialsActive ===
              true
          );

          if (isDesktopShell()) {
            try {
              const current =
                await getAuthMe();
              if (cancelled) {
                return;
              }
              setAuth(current);
              setLastUser(
                current.user
              );
              setNow(Date.now());
              setPhase(
                "authenticated"
              );
              return;
            } catch {
              // Native managed identity can fall back to manual multi-user login.
            }
          }

          setPhase(
            status.requiresBootstrap
              ? "bootstrap"
              : "login"
          );
        } catch {
          if (!cancelled) {
            setRuntimeUnreachable(true);
            void desktopRuntimeStatus().then((status) => {
              if (!cancelled) setRuntimeStatus(status);
            });
            setPhase("login");
          }
        }
      };

    void initialize();

    return () => {
      cancelled = true;
    };
  }, []);

  // The sign-in and lock screens ask the runtime again: the admin/admin notice stays
  // until the password is changed (also by another session) and not a moment longer.
  useEffect(() => {
    if (phase !== "login" && phase !== "locked") return;
    let cancelled = false;
    void getAuthStatus()
      .then((status) => {
        if (cancelled) return;
        setRuntimeUnreachable(false);
        setTemporaryAdminCredentialsActive(status.temporaryAdminCredentialsActive === true);
      })
      .catch(() => {
        if (!cancelled) setRuntimeUnreachable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [phase]);

  useEffect(() => {
    setAuthenticationFailureHandler(
      () => {
        clearAuthSession();
        setAuth((current) => {
          if (current) {
            setLastUser(
              current.user
            );
          }
          return null;
        });
        setPhase("locked");
      }
    );

    return () => {
      setAuthenticationFailureHandler(
        null
      );
    };
  }, []);

  useEffect(() => {
    if (
      phase !== "authenticated" ||
      !auth
    ) {
      return;
    }

    const sync = async () => {
      setNow(Date.now());
      try {
        const current =
          await getAuthMe();
        setAuth(current);
      } catch {
        // A 401 is handled by the central auth failure handler.
      }
    };

    const interval =
      window.setInterval(
        () => {
          void sync();
        },
        15_000
      );

    return () => {
      window.clearInterval(
        interval
      );
    };
  }, [
    phase,
    auth?.user.userId
  ]);

  // Typing, clicking or scrolling in the window is user activity: extend the
  // idle deadline at most once per minute instead of locking a working user.
  useEffect(() => {
    if (
      phase !== "authenticated" ||
      !auth
    ) {
      return;
    }

    let lastReported = 0;
    const onActivity = () => {
      const current = Date.now();
      if (
        current - lastReported <
        USER_ACTIVITY_REPORT_INTERVAL_MS
      ) {
        return;
      }
      lastReported = current;
      void reportUserActivity();
    };
    // Moving the mouse (reading a document) is activity too; reports stay at
    // most one per minute.
    const events = [
      "keydown",
      "pointerdown",
      "pointermove",
      "wheel",
      "scroll",
      "touchstart"
    ] as const;
    for (const name of events) {
      window.addEventListener(
        name,
        onActivity,
        { passive: true }
      );
    }
    return () => {
      for (const name of events) {
        window.removeEventListener(
          name,
          onActivity
        );
      }
    };
  }, [
    phase,
    auth?.user.userId
  ]);

  const idleRemaining =
    auth
      ? Date.parse(
          auth.session
            .idleExpiresAt
        ) - now
      : Number.POSITIVE_INFINITY;

  async function lock():
    Promise<void> {
    const currentUser =
      auth?.user;
    try {
      await lockAuth();
    } finally {
      if (currentUser) {
        setLastUser(
          currentUser
        );
      }
      setAuth(null);
      setPhase("locked");
    }
  }

  async function logout():
    Promise<void> {
    try {
      await logoutAuth();
    } finally {
      setRetained(null);
      setLastUser(undefined);
      setAuth(null);
      setPhase("login");
    }
  }

  // The lock, sign-in and recovery screens; null once signed in.
  const renderPanel = (): ReactNode => {
    if (phase === "checking") {
      return <AuthLayout status title={t("Uruchamianie lokalnej usługi aplikacji…")} />;
    }

    if (phase === "register") {
      return <RegisterPanel onBack={() => setPhase("login")} />;
    }

    if (phase === "forgot") {
      return <ForgotPasswordPanel onBack={() => setPhase("login")} />;
    }

    if (phase === "email-link" && emailLink) {
      const back = () => {
        setEmailLink(null);
        setPhase("login");
      };
      return emailLink.kind === "verify"
        ? <VerifyEmailPanel token={emailLink.token} onBack={back} />
        : <ResetPasswordPanel token={emailLink.token} onBack={back} />;
    }

    if (phase === "recover") {
      return (
        <RecoveryAuthPanel
          {...(lastUser
            ? {
                initialLoginName:
                  lastUser.loginName
              }
            : {})}
          onCancel={() => {
            clearAuthSession();
            setPhase("login");
          }}
          onAuthenticated={(value) => {
            setAuth(value);
            setLastUser(
              value.user
            );
            setNow(Date.now());
            setPhase(
              "authenticated"
            );
          }}
        />
      );
    }

    if (
      phase !== "authenticated" ||
      !auth
    ) {
      const panelPhase:
        "bootstrap" | "login" | "locked" =
          phase === "bootstrap" || phase === "locked"
            ? phase
            : "login";
      return (
        <AuthPanel
          key={
            panelPhase +
            ":" +
            (
              lastUser?.userId ??
              "none"
            )
          }
          phase={panelPhase}
          {...(lastUser
            ? { lastUser }
            : {})}
          onChangeUser={() => {
            clearAuthSession();
            setRetained(null);
            setLastUser(undefined);
            setPhase("login");
          }}
          onRecover={() => {
            clearAuthSession();
            setPhase("recover");
          }}
          temporaryAdminCredentialsActive={
            temporaryAdminCredentialsActive
          }
          runtimeUnreachable={
            runtimeUnreachable
          }
          runtimeStatus={
            runtimeStatus
          }
          serverMode={serverMode}
          onRegister={() => setPhase("register")}
          onForgotPassword={() => setPhase("forgot")}
          onAuthenticated={(value) => {
            setAuth(value);
            setLastUser(value.user);
            setNow(Date.now());
            // The kept application reloads what failed while the session was over.
            window.setTimeout(notifyAuthRestored, 0);
            const passwordSetupPending =
              value.user
                .passwordSetupPending ===
                true;
            if (
              value.user.loginName ===
                "admin" &&
              !passwordSetupPending
            ) {
              setTemporaryAdminCredentialsActive(
                false
              );
            }
            setPhase(
              "authenticated"
            );
          }}
        />
      );
    }
    return null;
  };

  // A lock (manual, idle or a failed session check) keeps the application of the
  // same user mounted, hidden and inert, behind the lock screen: unsent text in
  // every field, open panels and scroll survive until that user signs in again.
  // Another user, an explicit sign-out or "change user" starts a fresh application.
  const authenticated =
    phase === "authenticated" &&
    Boolean(auth);
  const passwordSetupPending =
    auth?.user
      .passwordSetupPending === true;

  const changeFirst = auth?.user.passwordChangeRequired === true || publicFirstPassword(auth?.user);

  return (
    <>
      {renderPanel()}
      {retained && (
        <div
          className="retained-application"
          hidden={!authenticated}
          inert={!authenticated}
          aria-hidden={!authenticated}
        >
        <AuthenticatedShell
          passwordSetupPending={
            passwordSetupPending && !changeFirst
          }
        >
          {passwordSetupPending && !changeFirst && (
            <div
              className="password-setup-banner"
              data-lex-banner="true"
              role="alert"
            >
              <span>
                {t("Konto korzysta jeszcze z hasła początkowego. Możesz pracować, ale ustaw własne hasło mające co najmniej 10 znaków.")}
              </span>
              <Button variant="secondary"
                type="button"
                onClick={() =>
                  setSettingsRequest({
                    section: "security",
                    nonce: Date.now()
                  })
                }
              >
                {t("Zmień hasło")}
              </Button>
            </div>
          )}

          {authenticated && idleRemaining <= 120_000 && (
            <div
              className="session-warning"
              role="status"
            >
              {t("Sesja zbliża się do blokady z powodu bezczynności. O czasie wygaśnięcia rozstrzyga usługa aplikacji.")}
            </div>
          )}

          {auth && changeFirst && (
            // One-time password from the administrator, or the publicly known first one: only the password change until it is done
            // (the server refuses everything else with PASSWORD_CHANGE_REQUIRED).
            <main className="password-change-required">
              <AccountSecurityPanel
                user={auth.user}
                onAuthUpdated={(value) => { changedAuth.current = value; }}
                // The new recovery code is shown once: the application opens when the user has kept it.
                onContinue={() => {
                  const value = changedAuth.current;
                  if (!value) return;
                  changedAuth.current = null;
                  setAuth(value);
                  setLastUser(value.user);
                  setNow(Date.now());
                  setTemporaryAdminCredentialsActive(false);
                }}
              />
              <Button variant="secondary" type="button" onClick={() => { void logout(); }}>
                {t("Wyloguj")}
              </Button>
            </main>
          )}
          {!changeFirst && (
            <Suspense fallback={<main className="password-change-required" role="status">{t("Ładowanie przestrzeni roboczej…")}</main>}>
              <App
                key={
                  retained.key
                }
                user={retained.user}
                serverMode={serverMode?.serverMode === true}
                onServerModeChanged={(enabled) =>
                  setServerMode((current) => ({
                    serverMode: enabled,
                    registration: current?.registration ?? false
                  }))
                }
                settingsRequest={
                  settingsRequest
                }
                onLock={() => {
                  void lock();
                }}
                onLogout={() => {
                  void logout();
                }}
                onAuthUpdated={(value) => {
                  setAuth(value);
                  setLastUser(
                    value.user
                  );
                  setNow(Date.now());
                  if (
                    value.user.loginName ===
                      "admin" &&
                    value.user
                      .passwordSetupPending !==
                      true
                  ) {
                    setTemporaryAdminCredentialsActive(
                      false
                    );
                  }
                }}
              />
            </Suspense>
          )}
        </AuthenticatedShell>
        </div>
      )}
    </>
  );
}

/**
 * Publish the height of the optional first-run banner. Sticky application
 * chrome (including the chat model dock) can then sit directly below it
 * without relying on a hard-coded offset.
 */
function AuthenticatedShell(
  props: {
    passwordSetupPending: boolean;
    children: ReactNode;
  }
): ReactElement {
  const rootRef =
    useRef<HTMLDivElement | null>(
      null
    );

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    const style =
      document.documentElement
        .style;

    const measure = (): void => {
      const banner =
        root.querySelector<HTMLElement>(
          "[data-lex-banner='true']"
        );
      const bannerHeight =
        banner
          ? banner
              .getBoundingClientRect()
              .height
          : 0;

      style.setProperty(
        "--lex-top-inset",
        `${Math.round(bannerHeight)}px`
      );
    };

    measure();

    const observer =
      typeof ResizeObserver ===
        "undefined"
        ? null
        : new ResizeObserver(measure);
    if (observer) {
      observer.observe(root);
    }
    window.addEventListener(
      "resize",
      measure
    );

    return () => {
      observer?.disconnect();
      window.removeEventListener(
        "resize",
        measure
      );
      style.removeProperty(
        "--lex-top-inset"
      );
    };
  }, [
    props.passwordSetupPending
  ]);

  return (
    <div
      ref={rootRef}
      className="authenticated-shell"
    >
      {props.children}
    </div>
  );
}
