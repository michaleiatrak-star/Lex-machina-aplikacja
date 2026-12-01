import { DataTable } from "../../ui/layout/DataTable";
import { Panel } from "../../ui/layout/Panel";
import { PageHeader } from "../../ui/layout/PageHeader";
import "../cases/case-access.css";
import { t } from "../../i18n";
import { useEffect, useRef, useState } from "react";
import {
  ApiError,
  createUserGroup,
  deleteUserGroup,
  listAdminUsers,
  listUserGroups,
  updateUserGroup,
  type AuthenticatedUser,
  type GroupShareResult,
  type UserGroup
} from "../../api.js";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { Button, Checkbox, TextInput } from "../../ui/primitives/controls";

const ERRORS: Record<string, string> = {
  USER_GROUP_NAME_TAKEN: t("Grupa o tej nazwie już istnieje."),
  USER_GROUP_NAME_INVALID: t("Nazwa grupy: od 1 do 80 znaków."),
  USER_GROUP_MEMBERS_INVALID: t("Lista członków zawiera nieznanego użytkownika."),
  USER_GROUP_NOT_FOUND: t("Grupa już nie istnieje."),
  AUTHORIZATION_DENIED: t("Grupami zarządza administrator.")
};

export function groupErrorText(error: unknown): string {
  const code = error instanceof ApiError ? error.code : error instanceof Error ? error.message : String(error);
  return ERRORS[code] ?? code;
}

const SKIP_REASONS: Record<string, string> = {
  ALREADY_HAS_ACCESS: t("ma już dostęp"),
  TARGET_CRYPTO_NOT_READY: t("nie zalogował się jeszcze ani razu (brak kluczy szyfrowania)"),
  TARGET_USER_NOT_FOUND: "konto nieaktywne"
};

/** "Dodano 3 osoby; pominięto: @jan (ma już dostęp)". */
export function groupShareSummary(result: GroupShareResult, names: Map<string, string>): string {
  const name = (userId: string) => names.get(userId) ?? userId;
  const added = result.granted.length ? t("Dodano do sprawy: {value}.", { value: result.granted.map(name).join(", ") }) : t("Nikt nowy nie został dodany.");
  const skipped = result.skipped.map((item) => `${name(item.userId)} (${SKIP_REASONS[item.reason] ?? item.reason})`);
  return skipped.length ? t("{added} Pominięto: {value}.", { added: added, value: skipped.join(", ") }) : added;
}

/** Ustawienia -> Użytkownicy (administrator): grupy do udostępniania spraw jednym kliknięciem. */
export function UserGroupsPanel() {
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [users, setUsers] = useState<AuthenticatedUser[]>([]);
  const [editing, setEditing] = useState<{ groupId?: string; name: string; members: Set<string> } | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  const focusedEditor = useRef(false);
  const editingOpen = editing !== null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (editingOpen && !focusedEditor.current) {
      nameInput.current?.focus();
      focusedEditor.current = true;
    } else if (!editingOpen && focusedEditor.current && !busy) {
      const opener = editButton.current;
      if (opener?.isConnected) opener.focus();
      else createButton.current?.focus();
      focusedEditor.current = false;
    }
  }, [editingOpen, busy]);

  async function refresh(): Promise<void> {
    const [groupList, userList] = await Promise.all([listUserGroups(), listAdminUsers()]);
    setGroups(groupList.groups);
    setUsers(userList.users.filter((user) => user.status === "ACTIVE"));
  }

  useEffect(() => {
    void refresh().catch((error) => setMessage(groupErrorText(error)));
  }, []);

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setMessage("");
    try {
      await action();
      await refresh();
    } catch (error) {
      setMessage(groupErrorText(error));
    } finally {
      setBusy(false);
    }
  }

  const label = (userId: string) => {
    const user = users.find((item) => item.userId === userId);
    return user ? `${user.displayName} (@${user.loginName})` : userId;
  };

  return (
    <Panel as="article" className="user-groups-panel">
      <PageHeader
        as="h2"
        variant="plain"
        title={t("Grupy")}
        titleAside={
          <InfoTip label={t("Jak działa udostępnianie grupie")}>
            {t("Udostępnienie nadaje dostęp osobno każdemu aktualnemu członkowi grupy. Po dodaniu nowej osoby udostępnij sprawę ponownie, aby też uzyskała dostęp.")}
          </InfoTip>
        }
      >
        {!editing && (
          <Button
            ref={createButton}
            type="button"
            variant="primary"
            disabled={busy}
            onClick={() => {
              editButton.current = null;
              setEditing({ name: "", members: new Set() });
            }}
          >
            {t("Nowa grupa")}
          </Button>
        )}
      </PageHeader>
      <div className="settings-team-table-wrap" hidden={Boolean(editing)}>
        <DataTable className="settings-team-table">
          <thead>
            <tr>
              <th scope="col">{t("Grupa")}</th>
              <th scope="col">{t("Członkowie")}</th>
              <th scope="col"><span className="sr-only">{t("Działania")}</span></th>
            </tr>
          </thead>
          <tbody>
            {groups.map((group) => (
              <tr key={group.groupId}>
                <td><strong>{group.name}</strong></td>
                <td>{group.memberUserIds.length ? group.memberUserIds.map(label).join(", ") : t("Brak członków")}</td>
                <td>
                  <div className="settings-group-actions">
                    <Button type="button" disabled={busy} onClick={(event) => {
                      editButton.current = event.currentTarget;
                      setEditing({ groupId: group.groupId, name: group.name, members: new Set(group.memberUserIds) });
                    }}>
                      {t("Edytuj")}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(t("Usunąć grupę „{name}”? Dostęp do spraw już nadany zostaje.", { name: group.name }))) void run(() => deleteUserGroup(group.groupId));
                      }}
                    >
                      {t("Usuń")}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
            {!groups.length && <tr><td colSpan={3}>{t("Brak grup.")}</td></tr>}
          </tbody>
        </DataTable>
      </div>
      {editing ? (
        <form
          className="user-groups-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !editing.name.trim()) return;
            const input = { name: editing.name, memberUserIds: [...editing.members] };
            void run(async () => {
              if (editing.groupId) await updateUserGroup(editing.groupId, input);
              else await createUserGroup(input);
              setEditing(null);
            });
          }}
        >
          <label>
            {t("Nazwa")}
            <TextInput ref={nameInput} value={editing.name} maxLength={80} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
          </label>
          <fieldset>
            <legend>{t("Członkowie")}</legend>
            {users.map((user) => (
              <label key={user.userId}>
                <Checkbox
                  checked={editing.members.has(user.userId)}
                  onChange={(event) => {
                    const members = new Set(editing.members);
                    if (event.target.checked) members.add(user.userId);
                    else members.delete(user.userId);
                    setEditing({ ...editing, members });
                  }}
                />
                {user.displayName} (@{user.loginName})
              </label>
            ))}
          </fieldset>
          <div className="google-import-actions">
            <Button type="button" disabled={busy} onClick={() => setEditing(null)}>
              {t("Anuluj")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !editing.name.trim()}>
              {t("Zapisz grupę")}
            </Button>
          </div>
        </form>
      ) : null}
      {message ? <p role="alert">{message}</p> : null}
    </Panel>
  );
}
