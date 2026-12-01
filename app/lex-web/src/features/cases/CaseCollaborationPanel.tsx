import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Panel } from "../../ui/layout/Panel";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import "./case-access.css";
import { Checkbox, SelectField, TextInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { listUserGroups, shareCaseWithGroup, type UserGroup } from "../../api.js";
import { groupErrorText, groupShareSummary } from "../settings/UserGroupsPanel.js";
import { InfoTip } from "../../ui/feedback/InfoTip";
import {
  useCallback,
  useEffect,
  useId,
  useState
} from "react";
import {
  grantCaseAccess,
  listCaseAccess,
  listCaseAccessCandidates,
  revokeCaseAccess,
  transferCaseOwnership,
  type AuthenticatedUser,
  type CaseAccessEntry,
  type CaseRole
} from "../../api.js";

function sharedRoleOptions() {
  return [
    { value: "EDITOR", label: t("Edytor") },
    { value: "ANALYST", label: t("Analityk") },
    { value: "VIEWER", label: t("Odczyt") }
  ];
}

type SharedRole =
  Exclude<
    CaseRole,
    "OWNER"
  >;

const ROLE_LABELS:
  Record<
    CaseRole,
    string
  > = {
    OWNER: t("Właściciel"),
    EDITOR: t("Edytor"),
    ANALYST: t("Analityk"),
    VIEWER: t("Odczyt")
  };

const ROLE_HELP:
  Record<
    SharedRole,
    string
  > = {
    EDITOR:
      t("odczyt, dodawanie dokumentów i analiza"),
    ANALYST:
      t("odczyt i analiza bez modyfikacji akt"),
    VIEWER:
      t("wyłącznie odczyt akt")
  };

function ParticipantRow({
  entry,
  busy,
  onSave,
  onRevoke
}: {
  entry: CaseAccessEntry;
  busy: boolean;
  onSave: (
    entry: CaseAccessEntry,
    role: SharedRole,
    canReidentify: boolean
  ) => Promise<void>;
  onRevoke: (
    entry: CaseAccessEntry
  ) => Promise<void>;
}) {
  const editable =
    entry.role !== "OWNER";
  const [role, setRole] =
    useState<SharedRole>(
      entry.role === "OWNER"
        ? "VIEWER"
        : entry.role
    );
  const [
    canReidentify,
    setCanReidentify
  ] = useState(
    entry.canReidentify
  );

  useEffect(() => {
    if (
      entry.role !== "OWNER"
    ) {
      setRole(
        entry.role
      );
    }
    setCanReidentify(
      entry.canReidentify
    );
  }, [
    entry.role,
    entry.canReidentify
  ]);

  async function save():
    Promise<void> {
    if (!editable) return;
    await onSave(
      entry,
      role,
      canReidentify
    );
  }

  async function revoke():
    Promise<void> {
    if (!editable) return;
    if (
      !window.confirm(
        t("Odebrać @{loginName} dostęp do tej sprawy? Klucz sprawy zostanie obrócony dla pozostałych uczestników.", { loginName: entry.user.loginName })
      )
    ) {
      return;
    }
    await onRevoke(
      entry
    );
  }

  return (
    <article className="case-collaborator-row">
      <div className="case-collaborator-person">
        <strong>
          {entry.user.displayName}
        </strong>
        <span>
          @{entry.user.loginName}
          {" · "}
          {ROLE_LABELS[
            entry.role
          ]}
        </span>
        <small>
          {entry.role ===
          "OWNER"
            ? t("pełna kontrola sprawy")
            : ROLE_HELP[
                entry.role
              ]}
          {entry.canReidentify
            ? " · reidentyfikacja dozwolona"
            : " · bez reidentyfikacji"}
        </small>
      </div>

      {editable && (
        <div className="case-collaborator-controls">
          <ChoiceSelect
            label={`Rola ${entry.user.loginName}`}
            hideLabel
            value={role}
            disabled={busy}
            options={sharedRoleOptions()}
            onValueChange={(value) => setRole(value as SharedRole)}
          />

          <label className="case-reidentify-toggle">
            <Checkbox
              checked={
                canReidentify
              }
              disabled={busy}
              onChange={(event) =>
                setCanReidentify(
                  event.target
                    .checked
                )
              }
            />
            {t("Reidentyfikacja")}
          </label>

          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              void save();
            }}
          >
            {t("Zapisz")}
          </Button>
          <Button variant="custom"
            type="button"
            className="danger-button"
            disabled={busy}
            onClick={() => {
              void revoke();
            }}
          >
            {t("Odbierz")}
          </Button>
        </div>
      )}
    </article>
  );
}

export function CaseCollaborationPanel({
  caseId,
  caseRole,
  onOwnershipTransferred,
  inline
}: {
  caseId: string;
  caseRole:
    | CaseRole
    | undefined;
  onOwnershipTransferred?:
    () => Promise<void> | void;
  inline?: { caseName: string; onBack: () => void };
}) {
  const [access, setAccess] =
    useState<CaseAccessEntry[]>(
      []
    );
  const [
    candidates,
    setCandidates
  ] = useState<
    AuthenticatedUser[]
  >([]);
  const [
    selectedUserId,
    setSelectedUserId
  ] = useState("");
  const [role, setRole] =
    useState<SharedRole>(
      "EDITOR"
    );
  const [
    canReidentify,
    setCanReidentify
  ] = useState(false);
  const [busy, setBusy] =
    useState(false);
  const [error, setError] =
    useState("");
  const [message, setMessage] =
    useState("");
  const [
    transferUserId,
    setTransferUserId
  ] = useState("");
  const [
    transferPassword,
    setTransferPassword
  ] = useState("");



  const canManage =
    caseRole === "OWNER";
  // The team is one compact row (name, number of people, "Pokaż", "+ Dodaj"); the list and the
  // add form open in a window above the page, like the other case-card sections.
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const focusInlineHeading = useCallback((element: HTMLHeadingElement | null) => {
    element?.focus();
  }, []);
  useEffect(() => setOpen(false), [caseId]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  async function refresh():
    Promise<void> {
    if (
      !caseId ||
      !canManage
    ) {
      setAccess([]);
      setCandidates([]);
      return;
    }
    const [
      currentAccess,
      available
    ] = await Promise.all([
      listCaseAccess(caseId),
      listCaseAccessCandidates(
        caseId
      )
    ]);
    setAccess(
      currentAccess.access
    );
    setCandidates(
      available.users
    );
    setSelectedUserId(
      (current) =>
        available.users.some(
          (user) =>
            user.userId ===
              current
        )
          ? current
          : (
              available.users[0]
                ?.userId ?? ""
            )
    );
    const transferTargets = [
      ...currentAccess.access
        .filter(
          (entry) =>
            entry.role !==
              "OWNER" &&
            entry.user.status ===
              "ACTIVE"
        )
        .map(
          (entry) =>
            entry.user
        ),
      ...available.users
    ];
    setTransferUserId(
      (current) =>
        transferTargets.some(
          (user) =>
            user.userId ===
              current
        )
          ? current
          : (
              transferTargets[0]
                ?.userId ?? ""
            )
    );
  }

  useEffect(() => {
    setError("");
    setMessage("");
    void refresh().catch(
      (failure) => {
        setError(
          failure instanceof Error
            ? failure.message
            : String(failure)
        );
      }
    );
  }, [
    caseId,
    canManage
  ]);

  async function runChange(
    action:
      () => Promise<void>
  ): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : String(failure)
      );
    } finally {
      setBusy(false);
    }
  }

  async function transferOwner():
    Promise<void> {
    if (
      !transferUserId ||
      !transferPassword
    ) {
      return;
    }
    if (
      !window.confirm(
        t("Przekazać własność tej sprawy? Twoja rola zostanie zmieniona na EDITOR.")
      )
    ) {
      return;
    }
    await transferCaseOwnership(
      caseId,
      transferUserId,
      transferPassword
    );
    setTransferPassword("");
    setMessage(
      t("Własność sprawy została przekazana. Dotychczasowy właściciel pozostaje jako EDITOR.")
    );
    await onOwnershipTransferred?.();
  }

  // Groups (Ustawienia -> Użytkownicy): each member gets the case like one added by hand.
  const [groups, setGroups] = useState<UserGroup[]>([]);
  const [groupId, setGroupId] = useState("");
  useEffect(() => {
    let alive = true;
    listUserGroups().then(
      (result) => {
        if (!alive) return;
        setGroups(result.groups);
        setGroupId((current) => current || result.groups[0]?.groupId || "");
      },
      () => undefined
    );
    return () => {
      alive = false;
    };
  }, []);

  async function addGroup(): Promise<void> {
    if (!groupId) return;
    try {
      const result = await shareCaseWithGroup(caseId, { groupId, role, canReidentify });
      const names = new Map<string, string>([
        ...candidates.map((user) => [user.userId, `@${user.loginName}`] as [string, string]),
        ...access.map((entry) => [entry.user.userId, `@${entry.user.loginName}`] as [string, string])
      ]);
      setCanReidentify(false);
      await refresh();
      setMessage(groupShareSummary(result, names));
    } catch (failure) {
      throw new Error(groupErrorText(failure));
    }
  }

  async function add():
    Promise<void> {
    if (!selectedUserId) {
      return;
    }
    await grantCaseAccess(
      caseId,
      {
        userId:
          selectedUserId,
        role,
        canReidentify
      }
    );
    setCanReidentify(false);
    await refresh();
    setMessage(
      t("Użytkownik otrzymał szyfrowany dostęp do sprawy.")
    );
  }

  if (
    !caseId ||
    !canManage
  ) {
    return null;
  }

  const details = (
    <Panel className={inline ? "case-collaboration-panel case-list-collaboration" : "matter-section-dialog case-collaboration-panel"} aria-labelledby={titleId}>
      <div className="case-collaboration-head">
        <div>
          <p className="eyebrow">{inline ? inline.caseName : t("Zespół sprawy")}</p>
          <div className="case-heading-label">
            <h2 id={titleId} tabIndex={inline ? -1 : undefined} ref={inline ? focusInlineHeading : undefined}>
              {t("Uczestnicy i dostęp do akt")}
            </h2>
            <InfoTip label={t("Co oznacza odebranie dostępu")}>
              {t("Odebranie dostępu zmienia klucz sprawy. Osoba traci dostęp do akt w aplikacji, ale zachowuje wcześniej zapisane kopie dokumentów.")}
            </InfoTip>
          </div>
        </div>
        <Button type="button" disabled={busy} onClick={inline ? inline.onBack : () => setOpen(false)}>
          {inline ? t("Wróć do listy spraw") : t("Zamknij")}
        </Button>
      </div>

      <div className="case-collaboration-add">
        <ChoiceSelect
          label={t("Użytkownik")}
          value={selectedUserId}
          disabled={busy || candidates.length === 0}
          options={candidates.length === 0
            ? [{ value: "", label: t("Brak kolejnych aktywnych użytkowników") }]
            : candidates.map((user) => ({ value: user.userId, label: `${user.displayName} · @${user.loginName}` }))}
          onValueChange={setSelectedUserId}
        />
        <ChoiceSelect
          label={t("Rola")}
          value={role}
          disabled={busy}
          options={sharedRoleOptions()}
          onValueChange={(value) => setRole(value as SharedRole)}
        />

        <label className="case-reidentify-toggle">
          <Checkbox
            checked={
              canReidentify
            }
            disabled={busy}
            onChange={(event) =>
              setCanReidentify(
                event.target
                  .checked
              )
            }
          />
          {t("Może reidentyfikować")}
        </label>
        <InfoTip label={t("Uprawnienia ról")}>
          {t("Edycja pozwala zmieniać dokumenty i uruchamiać analizy. Analiza pozwala czytać dokumenty i uruchamiać analizy. Podgląd umożliwia odczyt akt i rozmów.")}
        </InfoTip>

        <Button variant="primary"
          type="button"
          disabled={
            busy ||
            !selectedUserId
          }
          onClick={() => {
            void runChange(
              add
            );
          }}
        >
          {t("Dodaj do sprawy")}
        </Button>
      </div>

      {groups.length ? (
        <div className="case-collaboration-add">
          <ChoiceSelect
            label={t("Grupa")}
            value={groupId}
            disabled={busy}
            options={groups.map((group) => ({
              value: group.groupId,
              label: `${group.name} (${group.memberUserIds.length} ${t("os.)")}`
            }))}
            onValueChange={setGroupId}
          />
          <Button variant="primary"
            type="button"
            disabled={busy || !groupId}
            onClick={() => {
              void runChange(addGroup);
            }}
          >
            {t("Udostępnij grupie")}
          </Button>
          <InfoTip label={t("Jak działa udostępnianie grupie")}>
            {t("Wybrana rola i uprawnienie do reidentyfikacji zostaną nadane aktualnym członkom grupy, którzy nie mają jeszcze dostępu.")}
          </InfoTip>
        </div>
      ) : null}

      {error && (
        <div className="alert alert-error">
          {error}
        </div>
      )}
      {message && (
        <div className="alert">
          {message}
        </div>
      )}

      <Disclosure className="case-owner-transfer">
        <DisclosureSummary>
          {t("Przekaż własność sprawy")}
        </DisclosureSummary>
        <p className="field-help">
          {t("Wymaga hasła. Nowy właściciel zarządza uczestnikami, a Ty zostajesz z rolą EDITOR.")}
        </p>
        <div className="case-owner-transfer-grid">
          <label>
            {t("Nowy właściciel")}
            <SelectField
              value={
                transferUserId
              }
              disabled={busy}
              onChange={(event) =>
                setTransferUserId(
                  event.target
                    .value
                )
              }
            >
              {[...access
                .filter(
                  (entry) =>
                    entry.role !==
                      "OWNER" &&
                    entry.user.status ===
                      "ACTIVE"
                )
                .map(
                  (entry) =>
                    entry.user
                ),
                ...candidates
              ].map((user) => (
                <option
                  key={
                    user.userId
                  }
                  value={
                    user.userId
                  }
                >
                  {user.displayName} · @{user.loginName}
                </option>
              ))}
            </SelectField>
          </label>
          <label>
            {t("Hasło właściciela")}
            <TextInput
              type="password"
              autoComplete="current-password"
              value={
                transferPassword
              }
              disabled={busy}
              onChange={(event) =>
                setTransferPassword(
                  event.target
                    .value
                )
              }
            />
          </label>
          <Button
            type="button"
            disabled={
              busy ||
              !transferUserId ||
              !transferPassword
            }
            onClick={() => {
              void runChange(
                transferOwner
              );
            }}
          >
            {t("Przekaż własność")}
          </Button>
        </div>
      </Disclosure>

      <div className="case-collaborator-list">
        {access.map(
          (entry) => (
            <ParticipantRow
              key={
                entry.user.userId
              }
              entry={entry}
              busy={busy}
              onSave={async (
                current,
                nextRole,
                nextCanReidentify
              ) => {
                await runChange(
                  async () => {
                    await grantCaseAccess(
                      caseId,
                      {
                        userId:
                          current.user
                            .userId,
                        role:
                          nextRole,
                        canReidentify:
                          nextCanReidentify
                      }
                    );
                    await refresh();
                    setMessage(
                      t("Zaktualizowano dostęp @{loginName}.", { loginName: current.user.loginName })
                    );
                  }
                );
              }}
              onRevoke={async (
                current
              ) => {
                await runChange(
                  async () => {
                    await revokeCaseAccess(
                      caseId,
                      current.user
                        .userId
                    );
                    await refresh();
                    setMessage(
                      t("Odebrano dostęp @{loginName} i obrócono klucz sprawy.", { loginName: current.user.loginName })
                    );
                  }
                );
              }}
            />
          )
        )}
      </div>
    </Panel>
  );
  if (inline) return details;

  const others = access.filter((entry) => entry.role !== "OWNER").length;
  return (
    <Panel as="div" className="matter-compact-row case-collaboration-row">
      <span className="matter-compact-heading" title={t("Uczestnicy i dostęp do akt")}>
        <strong>{t("Zespół sprawy")}</strong>
        <span className={others ? "matter-compact-count has-entries" : "matter-compact-count"}>
          {others ? t("osoby z dostępem: {count}", { count: String(others) }) : t("tylko właściciel")}
        </span>
      </span>
      <span className="matter-compact-actions">
        <Button type="button" onClick={() => setOpen(true)}>{t("Pokaż")}</Button>
        <Button type="button" title={t("Przydziel sprawę użytkownikowi")} onClick={() => setOpen(true)}>{t("+ Dodaj")}</Button>
      </span>
      {open ? (
        <div
          className="privacy-preview-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setOpen(false);
          }}
        >
          {details}
        </div>
      ) : null}
    </Panel>
  );
}
