import { TextInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { AuthLayout } from "./AuthLayout";
import { InfoTip } from "../../ui/feedback/InfoTip";
import {
  useState
} from "react";
import {
  ApiError,
  recoverAccount,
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
        await recoverAccount({
          loginName,
          recoveryCode,
          newPassword
        });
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
          t("Nieprawidłowy login lub kod odzyskiwania.")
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
      title={t("Użyj kodu odzyskiwania")}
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
          onChange={(event) =>
            setLoginName(
              event.target.value
            )
          }
        />
      </label>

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
          ? "Odzyskuję…"
          : t("Odzyskaj konto")}
      </Button>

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
