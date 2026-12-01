import { Panel } from "../../ui/layout/Panel";
import { useEffect, useId, useRef, useState } from "react";
import { ApiError, grantCaseAccess, listCaseAccessCandidates, type AuthenticatedUser, type CaseListItem, type CaseRole } from "../../api";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { N_, t } from "../../i18n";
import { Button, Checkbox } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";

type GrantableRole = Exclude<CaseRole, "OWNER">;
const GRANTABLE: Array<[GrantableRole, string]> = [
  ["EDITOR", N_("Edytor: dokumenty i analiza")],
  ["ANALYST", N_("Analityk: odczyt i analiza")],
  ["VIEWER", N_("Odczyt")]
];

function grantErrorText(failure: unknown): string {
  if (failure instanceof ApiError) {
    if (failure.code === "TARGET_CRYPTO_NOT_READY") return t("użytkownik nie ma jeszcze kluczy (musi zalogować się co najmniej raz)");
    if (failure.code === "TARGET_USER_NOT_FOUND") return t("użytkownik nie istnieje albo jest wyłączony");
    if (failure.code === "CASE_ACCESS_DENIED") return t("nie jesteś właścicielem");
    return failure.code;
  }
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * Assigning the selected cases to one person: the person is picked from the users
 * who can still be added to at least one of the cases, with the role and re-identification.
 */
export function AssignCasesForm({ cases, onBack, onDone }: { cases: CaseListItem[]; onBack: () => void; onDone: (message: string) => void }) {
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const owned = cases.filter((item) => item.role === "OWNER");
  const [users, setUsers] = useState<AuthenticatedUser[] | null>(null);
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<GrantableRole>("EDITOR");
  const [canReidentify, setCanReidentify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [candidatesByCase, setCandidatesByCase] = useState<Map<string, Set<string>>>(new Map());
  useEffect(() => {
    let alive = true;
    Promise.all(owned.map((item) => listCaseAccessCandidates(item.caseId).then((result) => [item.caseId, result.users] as const, () => [item.caseId, []] as const)))
      .then((results) => {
        if (!alive) return;
        const all = new Map<string, AuthenticatedUser>();
        const byCase = new Map<string, Set<string>>();
        for (const [caseId, list] of results) {
          byCase.set(caseId, new Set(list.map((user) => user.userId)));
          for (const user of list) all.set(user.userId, user);
        }
        const sorted = [...all.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, "pl"));
        setUsers(sorted);
        setCandidatesByCase(byCase);
        setUserId(sorted[0]?.userId ?? "");
      })
      .catch((failure) => alive && setError(grantErrorText(failure)));
    return () => {
      alive = false;
    };
    // The selected cases are fixed while this form is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    title.current?.focus();
  }, []);

  const targets = owned.filter((item) => candidatesByCase.get(item.caseId)?.has(userId));
  const skippedRole = cases.length - owned.length;
  const already = owned.length - targets.length;

  const assign = async () => {
    if (!userId || !targets.length) return;
    setBusy(true);
    setError("");
    const failed: string[] = [];
    const completed = new Set<string>();
    for (const item of targets) {
      try {
        await grantCaseAccess(item.caseId, { userId, role, canReidentify });
        completed.add(item.caseId);
      } catch (failure) {
        failed.push(`${item.displayName || t("Sprawa bez nazwy")}: ${grantErrorText(failure)}`);
      }
    }
    setBusy(false);
    const person = users?.find((user) => user.userId === userId);
    const summary = t("Nadano dostęp ({person}) w sprawach: {count}.", { person: person ? person.displayName : "", count: String(completed.size) });
    if (failed.length) {
      setCandidatesByCase((previous) => {
        const remaining = new Map(previous);
        for (const caseId of completed) {
          remaining.set(caseId, new Set([...previous.get(caseId) ?? []].filter((id) => id !== userId)));
        }
        return remaining;
      });
      setError(`${summary} ${t("Nie udało się:")} ${failed.join("; ")}`);
    } else {
      onDone(summary);
    }
  };

  return (
    <Panel className="lx-workspace-page case-list-task" aria-labelledby={titleId}>
      <div className="matter-section-dialog-head">
        <div>
          <p className="eyebrow">{t("Zaznaczone sprawy: {count}", { count: String(cases.length) })}</p>
          <h2 id={titleId} ref={title} tabIndex={-1}>{t("Przydziel sprawy użytkownikowi")}</h2>
        </div>
        <Button type="button" disabled={busy} onClick={onBack}>
          {t("Wróć")}
        </Button>
      </div>
      {users === null && !error ? <p>{t("ładowanie…")}</p> : null}
      {users && users.length === 0 ? <p className="field-help">{t("Wszyscy aktywni użytkownicy mają już dostęp do zaznaczonych spraw albo nie jesteś ich właścicielem.")}</p> : null}
      {users && users.length > 0 ? (
        <div className="case-assign-form">
          <ChoiceSelect
            label={t("Użytkownik")}
            value={userId}
            disabled={busy}
            options={users.map((user) => ({ value: user.userId, label: `${user.displayName} · @${user.loginName}` }))}
            onValueChange={setUserId}
          />
          <ChoiceSelect
            label={t("Rola")}
            value={role}
            disabled={busy}
            options={GRANTABLE.map(([value, label]) => ({ value, label: t(label) }))}
            onValueChange={(value) => setRole(value as GrantableRole)}
          />
          <InfoTip label={t("Uprawnienia ról")}>
            {t("Edycja pozwala zmieniać dokumenty i uruchamiać analizy. Analiza pozwala czytać dokumenty i uruchamiać analizy. Podgląd umożliwia odczyt akt i rozmów.")}
          </InfoTip>
          <label className="case-reidentify-toggle">
            <Checkbox checked={canReidentify} disabled={busy} onChange={(event) => setCanReidentify(event.target.checked)} />
            {t("Może reidentyfikować")}
          </label>
          <p className="field-help">
            {t("Dostęp zostanie nadany w sprawach: {count}.", { count: String(targets.length) })}
            {already > 0 ? ` ${t("Pominięte, bo osoba już ma dostęp: {count}.", { count: String(already) })}` : ""}
            {skippedRole > 0 ? ` ${t("Pominięte, bo nie jesteś właścicielem: {count}.", { count: String(skippedRole) })}` : ""}
          </p>
          <div className="case-assign-actions">
            <Button type="button" variant="primary" disabled={busy || !targets.length} onClick={() => void assign()}>
              {busy ? t("Przydzielanie…") : t("Przydziel ({count})", { count: String(targets.length) })}
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <p className="chat-inline-error" role="alert">{error}</p> : null}
    </Panel>
  );
}
