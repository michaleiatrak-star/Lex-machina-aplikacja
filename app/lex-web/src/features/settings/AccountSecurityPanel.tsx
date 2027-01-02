import { PageHeader } from "../../ui/layout/PageHeader";
import { Checkbox, TextInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { InlineEdit } from "../documents/InlineEdit";
import { useEffect, useState } from "react";
import {
  ApiError,
  changePassword,
  createRecoveryCode,
  getAuthMe,
  getAuthorRecovery,
  setAuthorRecovery,
  setMyDisplayName,
  type AuthorRecoveryState,
  type AuthMeResponse,
  type AuthenticatedUser
} from "../../api.js";

/** Nothing in a build without the author's key. */
function AuthorRecoverySwitch() {
  const [state, setState] = useState<AuthorRecoveryState | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void getAuthorRecovery().then(setState, () => undefined);
  }, []);
  if (!state?.available) return null;
  return (
    <div className="author-recovery-setting">
      <h4>{t("Reset hasła z pomocą autora")}</h4>
      <label>
        <Checkbox
          checked={state.enabled}
          onChange={(event) => {
            setFailed(false);
            void setAuthorRecovery(event.target.checked).then(setState, () => setFailed(true));
          }}
        />
        {" "}{t("Pozwól autorowi aplikacji pomóc w resecie hasła tego konta")}
      </label>
      <p className="field-help">
        {t("Przydaje się, gdy zgubisz i hasło, i kod odzyskiwania. Autor wydaje jednorazową odpowiedź, która pozwala tylko ustawić nowe hasło na tym komputerze. Nie może się nią zalogować ani odczytać akt.")}
      </p>
      {failed && <div className="alert alert-error">{t("Nie udało się zapisać ustawienia.")}</div>}
    </div>
  );
}

export function AccountSecurityPanel({
  user,
  onAuthUpdated,
  onContinue
}: {
  user: AuthenticatedUser;
  /** The password change required before work: the panel stays until the new recovery code is kept. */
  onContinue?: () => void;
  onAuthUpdated: (
    value: AuthMeResponse
  ) => void;
}) {
  const [editingName, setEditingName] = useState(false);
  const [setupPassword, setSetupPassword] =
    useState("");
  const [currentPassword, setCurrentPassword] =
    useState("");
  const [newPassword, setNewPassword] =
    useState("");
  const [recoveryCode, setRecoveryCode] =
    useState("");
  const [message, setMessage] =
    useState("");
  const [error, setError] =
    useState("");
  const [busy, setBusy] =
    useState(false);

  async function createCode():
    Promise<void> {
    if (!setupPassword || busy) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result =
        await createRecoveryCode(
          setupPassword
        );
      setSetupPassword("");
      setRecoveryCode(
        result.recoveryCode
      );
      setMessage(
        t("Nowy kod odzyskiwania został utworzony. Poprzedni kod odzyskiwania, jeśli istniał, został unieważniony.")
      );
    } catch (failure) {
      setSetupPassword("");
      setError(
        failure instanceof ApiError &&
        failure.code ===
          "INVALID_CREDENTIALS"
          ? t("Bieżące hasło jest nieprawidłowe.")
          : t("Nie udało się utworzyć kodu odzyskiwania.")
      );
    } finally {
      setBusy(false);
    }
  }

  async function updatePassword():
    Promise<void> {
    if (
      !currentPassword ||
      !newPassword ||
      busy
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result =
        await changePassword({
          currentPassword,
          newPassword
        });
      setCurrentPassword("");
      setNewPassword("");
      onAuthUpdated({
        user: result.user,
        session:
          result.session
      });
      if (result.recoveryCode) {
        setRecoveryCode(
          result.recoveryCode
        );
      } else onContinue?.();
      setMessage(
        user.passwordSetupPending
          ? user.passwordChangeRequired === true
            ? t("Hasło zostało ustawione. Hasło jednorazowe przestało działać, a nowy kod odzyskiwania został wygenerowany: zapisz go.")
            : t("Hasło zostało zmienione. Początkowe hasło admin przestało działać, a nowy kod odzyskiwania został wygenerowany.")
          : t("Hasło zostało zmienione. Pozostałe sesje zostały unieważnione; sprawy zachowały te same klucze danych.")
      );
    } catch (failure) {
      setCurrentPassword("");
      setNewPassword("");
      if (
        failure instanceof ApiError &&
        failure.code ===
          "INVALID_PASSWORD_CHANGE"
      ) {
        setError(
          t("Nowe hasło nie spełnia polityki: co najmniej 10 znaków, maksymalnie 128.")
        );
      } else if (
        failure instanceof ApiError &&
        failure.code ===
          "INVALID_CREDENTIALS"
      ) {
        setError(
          t("Bieżące hasło jest nieprawidłowe.")
        );
      } else {
        setError(
          t("Nie udało się zmienić hasła.")
        );
      }
    } finally {
      setBusy(false);
    }
  }

  if (onContinue && recoveryCode) {
    return (
      <section className="account-security-panel">
        <h3>{t("Zapisz nowy kod odzyskiwania")}</h3>
        {message && <div className="alert account-security-message" role="status">{message}</div>}
        <div className="recovery-code-box">
          <code>{recoveryCode}</code>
          <p>{t("Przechowuj go poza tym komputerem. Po przejściu dalej aplikacja nie będzie mogła ponownie go wyświetlić.")}</p>
        </div>
        <Button variant="primary" type="button" onClick={onContinue}>
          {t("Zapisałem kod — przejdź do aplikacji")}
        </Button>
      </section>
    );
  }

  return (
    <>
    {/* Profile first, as in Patron's settings: who is signed in, the name shown in the app. */}
    <section className="account-security-panel account-profile">
      <PageHeader as="h2" variant="plain" title={t("Profil")} />
      <dl className="account-profile-list">
        <dt>{t("Nazwa wyświetlana")}</dt>
        <dd>
          {editingName ? (
            <InlineEdit
              value={user.displayName}
              label={t("Nazwa wyświetlana")}
              onCancel={() => setEditingName(false)}
              onSave={async (next) => {
                try {
                  await setMyDisplayName(next);
                  onAuthUpdated(await getAuthMe());
                  setEditingName(false);
                  return true;
                } catch {
                  setError(t("Nie udało się zmienić nazwy (od 1 do 120 znaków)."));
                  return false;
                }
              }}
            />
          ) : (
            <>
              {user.displayName}{" "}
              <Button variant="custom"
                type="button"
                className="matter-thread-edit"
                title={t("Zmień nazwę wyświetlaną")}
                aria-label={t("Zmień nazwę wyświetlaną")}
                onClick={() => setEditingName(true)}
              >
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                  <path d="M11.3 1.9a1.5 1.5 0 0 1 2.1 0l.7.7a1.5 1.5 0 0 1 0 2.1l-8 8-3.3.9.9-3.3 7.6-8.4zM10 4.3l1.7 1.7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                </svg>
              </Button>
            </>
          )}
        </dd>
        <dt>{t("Login")}</dt>
        <dd>{user.loginName}</dd>
        <dt>{t("Rola")}</dt>
        <dd>{user.appRole === "ADMIN" ? t("Administrator") : t("Użytkownik")}</dd>
        {user.email ? (
          <>
            <dt>{t("E-mail")}</dt>
            <dd>{user.email}</dd>
          </>
        ) : null}
      </dl>
    </section>
    <section className="account-security-panel">
      <div>
        <p className="eyebrow">
          {t("Bezpieczeństwo konta")}
        </p>
        <h3>
          {user.passwordSetupPending
            ? t("Zmień początkowe hasło")
            : t("Hasło i odzyskiwanie")}
        </h3>
        {user.passwordChangeRequired === true && (
          <div className="alert">
            {t("Administrator ustawił hasło jednorazowe. Przed dalszą pracą ustaw własne hasło (co najmniej 10 znaków); w polu poniżej wpisz hasło jednorazowe.")}
          </div>
        )}
        {user.passwordSetupPending && user.passwordChangeRequired !== true && (
          <div className="alert">
            {t("Hasło początkowe admin jest znane publicznie, dlatego przed rozpoczęciem pracy ustaw własne. Nowe hasło musi mieć co najmniej 10 znaków. Po zmianie zapisz kod odzyskiwania.")}
          </div>
        )}
        <p className="field-help">
          {t("Kod odzyskiwania odblokowuje ten sam lokalny klucz użytkownika. Nie przechowuj go razem z komputerem.")}
        </p>
      </div>

      <div className="account-security-grid">
        {!user.passwordSetupPending && (
        <div>
          <h4>{t("Kod odzyskiwania")}</h4>
          <label>
            {t("Potwierdź bieżące hasło")}
            <TextInput
              type="password"
              autoComplete="current-password"
              value={
                setupPassword
              }
              maxLength={128}
              onChange={(event) =>
                setSetupPassword(
                  event.target.value
                )
              }
            />
          </label>
          <Button
            type="button"
            disabled={
              busy ||
              !setupPassword
            }
            onClick={() => {
              void createCode();
            }}
          >
            {t("Wygeneruj nowy kod odzyskiwania")}
          </Button>

          {recoveryCode && (
            <div className="recovery-code-box">
              <strong>
                {t("Zapisz ten kod teraz")}
              </strong>
              <code>
                {recoveryCode}
              </code>
              <p>
                {t("Kod jest pokazany tylko w pamięci tej sesji UI. Wygenerowanie kolejnego kodu unieważni ten.")}
              </p>
              <Button
                type="button"
                onClick={() =>
                  setRecoveryCode("")
                }
              >
                {t("Ukryj kod")}
              </Button>
            </div>
          )}
        </div>
        )}

        <div>
          <h4>
            {user.passwordSetupPending
              ? t("Ustaw hasło")
              : t("Zmiana hasła")}
          </h4>
          <label>
            {user.passwordChangeRequired === true
              ? t("Hasło jednorazowe")
              : user.passwordSetupPending
                ? t("Początkowe hasło")
                : t("Bieżące hasło")}
            <TextInput
              type="password"
              autoComplete="current-password"
              value={
                currentPassword
              }
              maxLength={128}
              onChange={(event) =>
                setCurrentPassword(
                  event.target.value
                )
              }
            />
          </label>
          <label>
            {t("Nowe hasło")}
            <TextInput
              type="password"
              autoComplete="new-password"
              value={newPassword}
              maxLength={128}
              onChange={(event) =>
                setNewPassword(
                  event.target.value
                )
              }
            />
          </label>
          <Button variant="primary"
            type="button"
            disabled={
              busy ||
              !currentPassword ||
              !newPassword
            }
            onClick={() => {
              void updatePassword();
            }}
          >
            {t("Zmień hasło")}
          </Button>
        </div>
      </div>

      {!user.passwordSetupPending && user.passwordChangeRequired !== true && <AuthorRecoverySwitch />}

      {message && (
        <div className="alert account-security-message">
          {message}
        </div>
      )}
      {error && (
        <div className="alert alert-error">
          {error}
        </div>
      )}
    </section>
    </>
  );
}
