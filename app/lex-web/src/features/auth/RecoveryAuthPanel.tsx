import { TextArea, TextInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { AuthLayout } from "./AuthLayout";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { useEffect, useState } from "react";
import {
  ApiError,
  getAuthStatus,
  recoverAccount,
  requestAuthorRecovery,
  resetWithAuthor,
  type AuthMeResponse
} from "../../api.js";

export function RecoveryAuthPanel({
  initialLoginName = "",
  onAuthenticated,
  onCancel
}: {
  initialLoginName?: string;
  onAuthenticated: (
    value: AuthMeResponse
  ) => void;
  onCancel: () => void;
}) {
  const [loginName, setLoginName] =
    useState(
      initialLoginName
    );
  const [recoveryCode, setRecoveryCode] =
    useState("");
  const [newPassword, setNewPassword] =
    useState("");
  const [replacementCode, setReplacementCode] =
    useState("");
  const [pendingAuth, setPendingAuth] =
    useState<AuthMeResponse | null>(
      null
    );
  const [error, setError] =
    useState("");
  const [busy, setBusy] =
    useState(false);

  // The author's help, for a user without the recovery code: only in a build with the author's key.
  const [authorHelp, setAuthorHelp] = useState(false);
  const [withAuthor, setWithAuthor] = useState(false);
  const [asked, setAsked] = useState<{ request: string; check: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    void getAuthStatus().then((status) => setAuthorHelp(status.authorRecovery === true), () => undefined);
  }, []);

  async function ask(): Promise<void> {
    setBusy(true);
    setError("");
    try {
      setAsked(await requestAuthorRecovery(loginName));
      setCopied(false);
    } catch {
      setError(t("Dla tego konta reset z pomocą autora nie jest dostępny. Użyj kodu odzyskiwania albo poproś administratora o hasło jednorazowe."));
    } finally {
      setBusy(false);
    }
  }

  async function recover():
    Promise<void> {
    if (
      !loginName.trim() ||
      !recoveryCode ||
      !newPassword ||
      busy
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result =
        withAuthor
          ? await resetWithAuthor({ loginName, answer: recoveryCode, newPassword })
          : await recoverAccount({ loginName, recoveryCode, newPassword });
      setRecoveryCode("");
      setNewPassword("");
      setReplacementCode(
        result.recoveryCode
      );
      setPendingAuth({
        user: result.user,
        session:
          result.session
      });
    } catch (failure) {
      setRecoveryCode("");
      setNewPassword("");
      if (
        failure instanceof ApiError &&
        failure.code ===
          "INVALID_RECOVERY_REQUEST"
      ) {
        setError(
          t("Sprawdź login oraz nowe hasło. Nowe hasło musi mieć co najmniej 10 znaków.")
        );
      } else {
        setError(
          !withAuthor
            ? t("Nieprawidłowy login lub kod odzyskiwania.")
            : failure instanceof ApiError && failure.code === "AUTHOR_RECOVERY_REQUEST_EXPIRED"
              ? t("Prośba wygasła albo odpowiedź została już użyta. Przygotuj nową prośbę.")
              : t("Ta odpowiedź nie pasuje do prośby z tego komputera. Wklej ją w całości albo przygotuj nową prośbę.")
        );
      }
    } finally {
      setBusy(false);
    }
  }

  if (
    pendingAuth &&
    replacementCode
  ) {
    return (
      <AuthLayout
        cardClassName="recovery-confirm-card"
        eyebrow={t("Odzyskiwanie konta zakończone")}
        title={t("Zapisz nowy kod odzyskiwania")}
      >
        <p className="auth-copy">
          {t("Poprzedni kod został unieważniony. Ten kod jest nową drogą odzyskania tego samego lokalnego klucza użytkownika.")}
        </p>
        <div className="recovery-code-box">
          <code>
            {replacementCode}
          </code>
          <p>
            {t("Przechowuj go poza tym komputerem. Po przejściu dalej aplikacja nie będzie mogła ponownie go wyświetlić.")}
          </p>
        </div>
        <Button variant="primary"
          type="button"
          className="auth-submit"
          onClick={() =>
            onAuthenticated(
              pendingAuth
            )
          }
        >
          {t("Zapisałem kod — przejdź do aplikacji")}
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={withAuthor ? t("Reset hasła z pomocą autora") : t("Użyj kodu odzyskiwania")}
      titleAside={
        <InfoTip label={t("Co zmieni odzyskanie konta?")}>
          {t("Odzyskasz dostęp do swoich dotychczasowych spraw i ustawisz nowe hasło. Zapisz nowy kod odzyskiwania. Poprzedni kod przestanie działać.")}
        </InfoTip>
      }
    >
      <label>
        {t("Login")}
        <TextInput
          value={loginName}
          autoComplete="username"
          maxLength={64}
          onChange={(event) => {
            setLoginName(event.target.value);
            setAsked(null);
          }}
        />
      </label>

      {withAuthor && (
        <div className="author-recovery">
          <p className="auth-copy">
            {t("Przygotuj prośbę i przekaż ją autorowi aplikacji. Autor zadzwoni i poprosi o numer kontrolny, a potem prześle odpowiedź ważną jeden raz. Prośba nie zawiera akt ani klucza do nich.")}
          </p>
          <Button type="button" disabled={busy || !loginName.trim()} onClick={() => { void ask(); }}>
            {t("Przygotuj prośbę")}
          </Button>
          {asked && (
            <div className="recovery-code-box">
              <code>{asked.request}</code>
              <p>{t("Numer kontrolny:")} <strong>{asked.check}</strong></p>
              <Button
                type="button"
                onClick={() => { void navigator.clipboard.writeText(asked.request).then(() => setCopied(true), () => undefined); }}
              >
                {copied ? t("Skopiowano") : t("Kopiuj prośbę")}
              </Button>
            </div>
          )}
        </div>
      )}

      {withAuthor ? (
        <label>
          {t("Odpowiedź autora")}
          <TextArea value={recoveryCode} rows={3} spellCheck={false} onChange={(event) => setRecoveryCode(event.target.value)} />
        </label>
      ) : (
      <label>
        {t("Kod odzyskiwania")}
        <TextInput
          type="password"
          value={recoveryCode}
          autoComplete="off"
          onChange={(event) =>
            setRecoveryCode(
              event.target.value
            )
          }
        />
      </label>
      )}

      <label>
        {t("Nowe hasło")}
        <TextInput
          type="password"
          value={newPassword}
          autoComplete="new-password"
          maxLength={128}
          onChange={(event) =>
            setNewPassword(
              event.target.value
            )
          }
        />
      </label>

      {error && (
        <div className="alert alert-error auth-alert">
          {error}
        </div>
      )}

      <Button variant="primary"
        type="button"
        className="auth-submit"
        disabled={
          busy ||
          !loginName.trim() ||
          !recoveryCode ||
          !newPassword
        }
        onClick={() => {
          void recover();
        }}
      >
        {busy
          ? t("Odzyskuję…")
          : withAuthor ? t("Ustaw nowe hasło") : t("Odzyskaj konto")}
      </Button>

      {authorHelp && (
        <Button
          type="button"
          className="auth-change-user"
          disabled={busy}
          onClick={() => {
            setWithAuthor(!withAuthor);
            setRecoveryCode("");
            setError("");
          }}
        >
          {withAuthor ? t("Mam kod odzyskiwania") : t("Nie mam kodu odzyskiwania")}
        </Button>
      )}

      <Button
        type="button"
        className="auth-change-user"
        disabled={busy}
        onClick={onCancel}
      >
        {t("Wróć do logowania")}
      </Button>
    </AuthLayout>
  );
}
