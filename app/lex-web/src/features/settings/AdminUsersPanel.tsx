import { DataTable } from "../../ui/layout/DataTable";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { PageHeader } from "../../ui/layout/PageHeader";
import { Button, TextInput } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import {
  useEffect,
  useRef,
  useState
} from "react";
import { UserAccountDialog } from "./UserAccountDialog.js";
import {
  ApiError,
  createAdminUser,
  listAdminUsers,
  type AccountKind,
  type AuthenticatedUser
} from "../../api.js";

function errorMessage(
  failure: unknown
): string {
  if (!(failure instanceof ApiError)) {
    return failure instanceof Error
      ? failure.message
      : String(failure);
  }
  if (
    failure.code ===
      "USER_DELETE_REQUIRES_DISABLE"
  ) {
    return "Najpierw dezaktywuj konto.";
  }
  if (
    failure.code ===
      "USER_DELETE_REQUIRES_CASE_CLEANUP"
  ) {
    return t("Konto ma powiązania ze sprawami. Najpierw usuń lub przenieś jego uprawnienia i wykonaj wymagane rotacje kluczy.");
  }
  if (
    failure.code ===
      "ACCOUNT_LOGIN_EXISTS"
  ) {
    return t("Taki login już istnieje.");
  }
  if (failure.code === "ACCOUNT_DOMAIN_BLOCKED") {
    return t("Konta w tej domenie nie mogą korzystać z aplikacji Lex Machina.");
  }
  if (
    failure.code ===
      "INVALID_USER_REQUEST"
  ) {
    return t("Sprawdź login, nazwę i hasło. Hasło musi spełniać politykę bezpieczeństwa.");
  }
  if (
    failure.code ===
      "SELF_ADMIN_MUTATION_DENIED"
  ) {
    return t("Nie można wyłączyć ani usunąć własnego konta administracyjnego.");
  }
  if (failure.code === "LAST_ADMIN_REQUIRED") {
    return t("Musi zostać co najmniej jeden aktywny administrator.");
  }
  return failure.code;
}

const ACCOUNT_KINDS: Array<[AccountKind, string]> = [
  ["PROFESSIONAL", t("Kancelaria (sprawy i narzędzia)")],
  ["INDIVIDUAL", t("Użytkownik indywidualny (sam czat)")]
];

function accountKindLabel(kind: AccountKind | undefined): string {
  return kind === "INDIVIDUAL" ? "indywidualny" : "kancelaria";
}

export function AdminUsersPanel({
  currentUserId,
  serverMode = false
}: {
  currentUserId: string;
  serverMode?: boolean;
}) {
  // Account dialog opened by clicking the user's name.
  const accountOpener = useRef<HTMLButtonElement>(null);
  const accountSearch = useRef<HTMLInputElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const [creating, setCreating] = useState(false);
  const [openUserId, setOpenUserId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [users, setUsers] =
    useState<AuthenticatedUser[]>([]);
  const [loginName, setLoginName] =
    useState("");
  const [displayName, setDisplayName] =
    useState("");
  const [password, setPassword] =
    useState("");
  // Account kind, set by the administrator: a firm's account or an individual user's chat.
  const [accountKind, setNewAccountKind] =
    useState<AccountKind>("PROFESSIONAL");
  const [busy, setBusy] =
    useState(false);
  const [error, setError] =
    useState("");
  const [message, setMessage] =
    useState("");

  const openUser = users.find((user) => user.userId === openUserId) ?? null;

  async function refresh():
    Promise<void> {
    const result =
      await listAdminUsers();
    setUsers(result.users);
  }

  useEffect(() => {
    void refresh()
      .catch((failure) => {
        setError(
          errorMessage(failure)
        );
      });
  }, []);

  async function createUser():
    Promise<void> {
    if (
      busy || !loginName.trim() ||
      !displayName.trim() ||
      !password
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await createAdminUser({
        loginName,
        displayName,
        password,
        accountKind
      });
      setLoginName("");
      setDisplayName("");
      setPassword("");
      closeCreateForm();
      setMessage(t("Użytkownik został utworzony."));
      await refresh();
    } catch (failure) {
      setError(
        errorMessage(failure)
      );
    } finally {
      setBusy(false);
    }
  }





  const words = query.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/u).filter(Boolean);
  const shownUsers = users
    .filter((user) => {
      const text = `${user.displayName} ${user.loginName} ${user.email ?? ""}`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "pl"));

  const closeCreateForm = () => {
    setCreating(false);
    setPassword("");
    requestAnimationFrame(() => createButton.current?.focus());
  };

  const showAccount = (userId: string, button: HTMLButtonElement) => {
    accountOpener.current = button;
    setCreating(false);
    setPassword("");
    setError("");
    setMessage("");
    setOpenUserId(userId);
  };

  const closeAccount = () => {
    setOpenUserId(null);
    requestAnimationFrame(() => {
      if (accountOpener.current?.isConnected) accountOpener.current.focus();
      else accountSearch.current?.focus();
    });
  };

  return (
    <section className={openUser ? "admin-users-panel settings-admin-editor-shell" : "admin-users-panel"}>
      <div className="settings-admin-user-list" hidden={Boolean(openUser)}>
        <PageHeader
          as="h2"
          variant="plain"
          title={t("Użytkownicy")}
          description={t("Typ konta określa dostępne funkcje. Rola określa uprawnienia.")}
        >
          {!creating && <Button ref={createButton} type="button" variant="primary" onClick={() => {
            setError("");
            setMessage("");
            setCreating(true);
          }}>
            {t("Dodaj użytkownika")}
          </Button>}
        </PageHeader>
        {creating ? (
          <form className="settings-admin-create-form" onSubmit={(event) => {
            event.preventDefault();
            void createUser();
          }}>
            <fieldset className="admin-user-create" disabled={busy}>
              <legend>{t("Nowe konto")}</legend>
              <label>
                {t("Login")}
                <TextInput
                  autoFocus
                  value={loginName}
                  maxLength={64}
                  autoComplete="off"
                  onChange={(event) =>
                    setLoginName(
                      event.target.value
                    )
                  }
                />
              </label>
              <label>
                {t("Imię i nazwisko")}
                <TextInput
                  value={displayName}
                  maxLength={160}
                  autoComplete="off"
                  onChange={(event) =>
                    setDisplayName(
                      event.target.value
                    )
                  }
                />
              </label>
              <label>
                {t("Hasło początkowe")}
                <TextInput
                  type="password"
                  value={password}
                  maxLength={128}
                  autoComplete="new-password"
                  onChange={(event) =>
                    setPassword(
                      event.target.value
                    )
                  }
                />
              </label>
              <ChoiceSelect
                label={t("Typ konta")}
                 value={accountKind}
                 options={ACCOUNT_KINDS.map(([value, label]) => ({ value, label }))}
                 onValueChange={(value) => setNewAccountKind(value as AccountKind)}
              />
              <small className="admin-user-create-help">
                {t("Hasło przekaż osobie — po zalogowaniu ustawi własne.")}
              </small>
            </fieldset>
            <div className="settings-form-actions">
              <Button type="button" variant="secondary" disabled={busy} onClick={closeCreateForm}>
                {t("Anuluj")}
              </Button>
              <Button type="submit" variant="primary" disabled={busy || !loginName.trim() || !displayName.trim() || !password}>
                {t("Utwórz konto")}
              </Button>
            </div>
          </form>
        ) : null}

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <div className="alert" role="status">
            {message}
          </div>
        )}

        {!creating && (
          <>
            <div className="settings-user-list-controls">
              <div className="case-list-filters admin-users-filters">
                <TextInput
                  type="search"
                  ref={accountSearch}
                  value={query}
                  placeholder={t("Imię i nazwisko, login lub e-mail")}
                  aria-label={t("Szukaj użytkownika")}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="case-list-status">
                <small role="status">{t("Użytkowników: {count}", { count: String(shownUsers.length) })}</small>
              </div>
            </div>
            <div className="settings-team-table-wrap">
              <DataTable className="settings-team-table">
                <thead>
                  <tr>
                    <th scope="col">{t("Osoba")}</th>
                    <th scope="col">{t("Rodzaj konta")}</th>
                    <th scope="col">{t("Rola")}</th>
                    <th scope="col">{t("Status")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("Działania")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shownUsers.map((user) => (
                    <tr key={user.userId} className="lex-case-row">
                      <td>
                        <Button
                          type="button"
                          variant="ghost"
                          className="settings-team-person"
                          title={t("Ustawienia konta: dane, typ, uprawnienia, hasło, blokada, usunięcie")}
                          onClick={(event) => showAccount(user.userId, event.currentTarget)}
                        >
                          {user.displayName}
                        </Button>
                        <small title={user.email || undefined}>@{user.loginName}{user.userId === currentUserId && ` · ${t("Twoje konto")}`}</small>
                      </td>
                      <td>{accountKindLabel(user.accountKind)}</td>
                      <td>{user.appRole === "ADMIN" ? t("Administrator") : t("Użytkownik")}</td>
                      <td><span className="settings-account-state">{user.status === "ACTIVE" ? t("aktywne") : t("zablokowane")}</span></td>
                      <td>
                        <Button type="button" variant="secondary" aria-label={t("Ustawienia konta: {name}", { name: user.displayName })} onClick={(event) => showAccount(user.userId, event.currentTarget)}>
                          {t("Zmień")}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          </>
        )}
      </div>
      {openUser && (
        <UserAccountDialog
          user={openUser}
          currentUserId={currentUserId}
          serverMode={serverMode}
          message={message}
          onClose={closeAccount}
          onChanged={(text, removed) => {
            setError("");
            setMessage(text);
            if (removed) closeAccount();
            void refresh().catch((failure) => setError(errorMessage(failure)));
          }}
        />
      )}
    </section>
  );
}
