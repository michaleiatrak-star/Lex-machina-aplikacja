import { Panel } from "../../ui/layout/Panel";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  listCaseTeamAssignments,
  setCaseTeamAssignment,
  type CaseListItem,
  type CaseTeamAssignments
} from "../../api.js";
import { currentLocale, t } from "../../i18n";
import { Button, Checkbox } from "../../ui/primitives/controls";
import { InfoTip } from "../../ui/feedback/InfoTip";

export function useCaseTeamAssignments(cases: readonly CaseListItem[], revision: number) {
  const enabled = cases.some((item) => item.role === "OWNER");
  const [data, setData] = useState<CaseTeamAssignments | null>(null);
  const [groupId, setGroupId] = useState("");
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const loadVersion = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setGroupId("");
      setFailed(false);
      return;
    }

    const version = ++loadVersion.current;
    setFailed(false);
    listCaseTeamAssignments()
      .then((result) => {
        if (version !== loadVersion.current) return;
        setData(result);
        setGroupId((active) => result.teams.some((team) => team.groupId === active) ? active : "");
      })
      .catch(() => {
        if (version === loadVersion.current) setFailed(true);
      });
    return () => {
      loadVersion.current++;
    };
  }, [cases, enabled, revision, reload]);

  const groups = useMemo(
    () => [...data?.teams ?? []].sort((a, b) => a.name.localeCompare(b.name, currentLocale())),
    [data]
  );
  const assignedByCase = useMemo(() => {
    const result = new Map<string, Set<string>>();
    for (const { caseId, groupId } of data?.assignments ?? []) {
      const assigned = result.get(caseId) ?? new Set<string>();
      assigned.add(groupId);
      result.set(caseId, assigned);
    }
    return result;
  }, [data]);
  const matchingCaseIds = useMemo(() => {
    if (!enabled || !groupId) return null;
    const owners = new Set(cases.filter((item) => item.role === "OWNER").map((item) => item.caseId));
    return new Set(
      (data?.assignments ?? [])
        .filter((assignment) => assignment.groupId === groupId && owners.has(assignment.caseId))
        .map((assignment) => assignment.caseId)
    );
  }, [enabled, cases, data, groupId]);

  return {
    groups, groupId, setGroupId, matchingCaseIds, assignedByCase, failed, enabled,
    refresh: () => setReload((attempt) => attempt + 1)
  };
}

type Teams = ReturnType<typeof useCaseTeamAssignments>;

export function CaseTeamFilter({ teams, onChange }: { teams: Teams; onChange: () => void }) {
  if (!teams.enabled) return null;

  if (teams.failed) return (
    <Button type="button" variant="ghost" onClick={teams.refresh}>
      {t("Wczytaj zespoły ponownie")}
    </Button>
  );

  if (!teams.groups.length) return null;

  return (
    <ChoiceSelect
      label={t("Przypisany zespół")}
      value={teams.groupId}
      options={[{ value: "", label: t("Wszystkie") }, ...teams.groups.map(({ groupId, name }) => ({ value: groupId, label: name }))]}
      onValueChange={(value) => {
        teams.setGroupId(value);
        onChange();
      }}
    />
  );
}

export function CaseTeamAssignmentForm({ item, teams, onBack }: {
  item: CaseListItem;
  teams: Teams;
  onBack: () => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const assigned = teams.assignedByCase.get(item.caseId);

  useEffect(() => {
    title.current?.focus();
  }, []);

  async function change(groupId: string, next: boolean) {
    const previous = changed[groupId] ?? assigned?.has(groupId) ?? false;
    setBusy(true);
    setError("");
    setChanged((current) => ({ ...current, [groupId]: next }));
    try {
      await setCaseTeamAssignment(item.caseId, groupId, next);
      teams.refresh();
    } catch {
      setChanged((current) => ({ ...current, [groupId]: previous }));
      setError(t("Nie udało się zmienić przypisania zespołu."));
      teams.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="case-list-page case-list-task" aria-labelledby={titleId}>
      <div className="matter-section-dialog-head">
        <div>
          <div className="case-heading-label">
            <h2 id={titleId} ref={title} tabIndex={-1}>{t("Przypisane zespoły")}</h2>
            <InfoTip label={t("Jak działa przypisanie zespołu")}>
              {t("Przypisanie służy do organizacji i filtrowania spraw. Dostęp do akt właściciel ustawia w panelu uczestników.")}
            </InfoTip>
          </div>
          <p>{item.displayName || t("Sprawa bez nazwy")}</p>
        </div>
        <Button type="button" disabled={busy} onClick={onBack}>
          {t("Wróć")}
        </Button>
      </div>
      <div className="case-team-assignment-options" aria-busy={busy}>
        {teams.groups.map(({ groupId, name }) => (
          <label key={groupId}>
            <Checkbox
              checked={changed[groupId] ?? assigned?.has(groupId) ?? false}
              disabled={busy}
              onChange={(event) => void change(groupId, event.target.checked)}
            />
            <span>{name}</span>
          </label>
        ))}
      </div>
      {error ? <p className="chat-inline-error" role="alert">{error}</p> : null}
    </Panel>
  );
}
