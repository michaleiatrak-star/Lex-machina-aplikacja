import { DataTable } from "../../ui/layout/DataTable";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { PageHeader } from "../../ui/layout/PageHeader";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { AssignCasesForm } from "./AssignCasesForm";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  CASE_ROLE_LABEL,
  getCasesOverview,
  listCaseFilterPeople,
  type CaseFilterPerson,
  type CaseListItem,
  type CaseOverviewEntry
} from "../../api.js";
import { caseListView, visibleSelection, type CaseListFilters, type CaseListPeriod, type CaseListScope, type CaseListSortKey } from "./case-list-view.js";
import { currentLocale, t, N_ } from "../../i18n";
import { CaseRename } from "./CaseRename";
import { pageOf } from "./CaseAccessAdminPanel";
import { CaseCollaborationPanel } from "./CaseCollaborationPanel";
import { CaseTeamAssignmentForm, CaseTeamFilter, useCaseTeamAssignments } from "./CaseTeamAssignment";
import { Button, Checkbox, TextInput } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { InfoTip } from "../../ui/feedback/InfoTip";
import "./case-list.css";

const CASES_PER_PAGE = 25;

const SCOPES: Array<[CaseListScope, string]> = [
  ["ACTIVE", N_("Aktywne")],
  ["MINE", N_("Moje")],
  ["SHARED", N_("Udostępnione mi")],
  ["ARCHIVED", N_("Archiwalne")],
  ["ALL", N_("Wszystkie")]
];
const PERIODS: Array<[CaseListPeriod, string]> = [
  ["ANY", N_("Dowolny czas")],
  ["7", N_("Ostatnie 7 dni")],
  ["30", N_("Ostatnie 30 dni")],
  ["365", N_("Ostatni rok")],
  ["CUSTOM", N_("Własny zakres")]
];

const DEFAULT_FILTERS: CaseListFilters = { query: "", scope: "ACTIVE", period: "ANY", sort: "updated", direction: "desc" };
const SORT_KEYS: Array<[CaseListSortKey, string]> = [
  ["updated", N_("Zmieniona")],
  ["created", N_("Utworzona")],
  ["name", N_("Nazwa")],
  ["role", N_("Twoja rola")]
];
const SORT_DIRECTIONS = ["desc", "asc"] as const;

const date = (iso: string) => new Date(iso).toLocaleDateString(currentLocale(), { day: "numeric", month: "short", year: "numeric" });

/**
 * All cases of the firm as one table (Patron's case list adapted): filters in one block, sortable
 * columns, selection of the shown cases with archiving in bulk. Deleting a case stays in its files
 * (it asks for the password).
 */
export function CaseListPage({
  cases,
  currentCaseId,
  onOpenCase,
  onNewCase,
  onRenameCase,
  onArchive,
  onOwnershipTransferred,
  navigationBusy
}: {
  cases: readonly CaseListItem[];
  currentCaseId: string;
  onOpenCase: (caseId: string) => void;
  onNewCase: () => void;
  onRenameCase: (caseId: string, displayName: string) => Promise<void>;
  onArchive: (caseIds: string[], archive: boolean) => Promise<void>;
  onOwnershipTransferred: () => Promise<void>;
  navigationBusy: boolean;
}) {
  const [filters, setFilters] = useState<CaseListFilters>(DEFAULT_FILTERS);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [assigningCases, setAssigningCases] = useState<CaseListItem[] | null>(null);
  const [personId, setPersonId] = useState("");
  const [people, setPeople] = useState<CaseFilterPerson[]>([]);
  const [peopleStatus, setPeopleStatus] = useState<"loading" | "ready" | "error">("loading");
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [assignedTeamCaseId, setAssignedTeamCaseId] = useState<string | null>(null);
  const assignedTeamCase = cases.find((item) => item.caseId === assignedTeamCaseId && item.role === "OWNER");
  const teams = useCaseTeamAssignments(cases, overviewRevision);
  const matchingTeamCases = teams.matchingCaseIds;
  const selectedPerson = people.find((person) => person.userId === personId);
  const shown = useMemo(() => {
    const matching = matchingTeamCases ? cases.filter((item) => matchingTeamCases.has(item.caseId)) : cases;
    return caseListView(matching, {
      ...filters,
      personCaseIds: personId ? new Set(selectedPerson?.caseIds) : undefined
    });
  }, [cases, filters, personId, selectedPerson, matchingTeamCases]);
  const [page, setPage] = useState(0);
  const paged = pageOf(shown, page, CASES_PER_PAGE);
  const pageIds = paged.items.map((item) => item.caseId);
  const [teamCaseId, setTeamCaseId] = useState<string | null>(null);
  const teamCase = cases.find((item) => item.caseId === teamCaseId && item.role === "OWNER");
  const returnFocus = useRef<string | null>(null);
  const returnTeamFocus = useRef<string | null>(null);
  const returnBulkFocus = useRef(false);
  const [overview, setOverview] = useState<{ key: string; entries: Record<string, CaseOverviewEntry> }>({ key: "", entries: {} });
  const overviewIds = pageIds.join(",");
  const overviewKey = JSON.stringify([overviewRevision, paged.items.map(({ caseId, role, updatedAt }) => [caseId, role, updatedAt])]);
  const pageOverview = overview.key === overviewKey ? overview.entries : {};

  useEffect(() => {
    if (teamCase) return;
    let cancelled = false;
    setPeopleStatus("loading");
    listCaseFilterPeople()
      .then((result) => {
        if (cancelled) return;
        setPeople(result.people.sort((a, b) =>
          a.displayName.localeCompare(b.displayName, currentLocale()) || a.loginName.localeCompare(b.loginName)
        ));
        setPeopleStatus("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setPeople([]);
        setPeopleStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [cases, overviewRevision, teamCase]);

  // A bounded request for the current page. Discard replies for a page the user left.
  useEffect(() => {
    if (!overviewIds || teamCase) return;
    let cancelled = false;
    getCasesOverview(overviewIds.split(","))
      .then((result) => {
        if (!cancelled) setOverview({ key: overviewKey, entries: Object.fromEntries(result.cases.map((entry) => [entry.caseId, entry])) });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [overviewIds, overviewKey, teamCase]);
  useEffect(() => setPage(paged.page), [paged.page]);

  function backToCaseList() {
    returnFocus.current = teamCaseId;
    setTeamCaseId(null);
    setOverviewRevision((revision) => revision + 1);
  }

  // The selection never holds a case the filters hide.
  useEffect(() => setSelected((current) => visibleSelection(current, shown)), [shown]);
  const allBox = useRef<HTMLInputElement>(null);
  const selectedOnPage = pageIds.filter((id) => selected.has(id)).length;
  const allSelected = pageIds.length > 0 && selectedOnPage === pageIds.length;
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = selectedOnPage > 0 && !allSelected;
  }, [selectedOnPage, allSelected, teamCaseId]);

  const set = (patch: Partial<CaseListFilters>) => {
    setPage(0);
    setFilters((current) => ({ ...current, ...patch }));
  };
  const titleId = useId();
  const search = useRef<HTMLInputElement>(null);
  const availableCount = cases.filter((item) => item.caseKind === "MATTER").length;
  const filtersChanged = filters.query !== "" || filters.scope !== DEFAULT_FILTERS.scope
    || filters.period !== DEFAULT_FILTERS.period || filters.sort !== DEFAULT_FILTERS.sort
    || filters.direction !== DEFAULT_FILTERS.direction || Boolean(personId || teams.groupId);
  function resetFilters() {
    setFilters(DEFAULT_FILTERS);
    setPersonId("");
    teams.setGroupId("");
    setPage(0);
    search.current?.focus();
  }

  const chosen = shown.filter((item) => selected.has(item.caseId));
  const bulk = async (archive: boolean) => {
    const ids = chosen.filter((item) => item.role === "OWNER" && Boolean(item.archivedAt) !== archive).map((item) => item.caseId);
    if (!ids.length) {
      setError(t("Zaznaczone sprawy nie wymagają zmiany albo nie jesteś ich właścicielem."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onArchive(ids, archive);
      setSelected(new Set());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  if (teamCase) {
    return (
      <CaseCollaborationPanel
        key={teamCase.caseId}
        caseId={teamCase.caseId}
        caseRole={teamCase.role}
        inline={{ caseName: teamCase.displayName || t("Sprawa bez nazwy"), onBack: backToCaseList }}
        onOwnershipTransferred={async () => {
          await onOwnershipTransferred();
          backToCaseList();
        }}
      />
    );
  }

  if (assignedTeamCase) {
    return (
      <CaseTeamAssignmentForm
        key={assignedTeamCase.caseId}
        item={assignedTeamCase}
        teams={teams}
        onBack={() => {
          returnTeamFocus.current = assignedTeamCase.caseId;
          setAssignedTeamCaseId(null);
        }}
      />
    );
  }

  if (assigningCases) {
    const backFromAssignment = () => {
      returnBulkFocus.current = true;
      setAssigningCases(null);
      setOverviewRevision((revision) => revision + 1);
    };
    return (
      <AssignCasesForm
        cases={assigningCases}
        onBack={backFromAssignment}
        onDone={(message) => {
          setNotice(message);
          backFromAssignment();
        }}
      />
    );
  }

  return (
    <WorkspacePage className="case-list-index" aria-labelledby={titleId}>
      <PageHeader title={t("Lista spraw")} titleId={titleId}>
        <Button type="button" variant="primary" disabled={navigationBusy} onClick={onNewCase}>
          {t("+ Nowa sprawa")}
        </Button>
      </PageHeader>
      <div className="case-list-filters case-list-primary-filters">
        <label className="case-list-search">
          <span className="lx-choice-label">{t("Szukaj sprawy")}</span>
          <TextInput
            type="search"
            ref={search}
            value={filters.query}
            placeholder={t("Szukaj sprawy")}
            title={t("Szukaj po nazwie lub ID sprawy")}
            aria-label={t("Szukaj spraw")}
            onChange={(event) => set({ query: event.target.value })}
          />
        </label>
        <ChoiceSelect
          label={t("Stan")}
          value={filters.scope}
          options={SCOPES.map(([value, label]) => ({ value, label: t(label) }))}
          onValueChange={(value) => set({ scope: value as CaseListScope })}
        />
        <ChoiceSelect
          label={t("Osoba z dostępem")}
          value={personId}
          disabled={peopleStatus !== "ready" && !personId}
          options={[
            { value: "", label: peopleStatus === "loading" ? t("ładowanie…") : t("Dowolna osoba") },
            ...(personId && !selectedPerson ? [{ value: personId, label: t("Osoba niedostępna") }] : []),
            ...people.map((person) => ({ value: person.userId, label: `${person.displayName} · @${person.loginName}` }))
          ]}
          onValueChange={(value) => {
            setPersonId(value);
            setPage(0);
          }}
        />
        <ChoiceSelect
          label={t("Sortuj")}
          value={`${filters.sort}:${filters.direction}`}
          options={SORT_KEYS.flatMap(([key, label]) => SORT_DIRECTIONS.map((direction) => ({
            value: `${key}:${direction}`,
            label: key === "name" && direction === "asc" ? t("Nazwa A–Z") : `${t(label)} ${direction === "asc" ? "↑" : "↓"}`
          })))}
          onValueChange={(value) => {
            const [sort, direction] = value.split(":") as [CaseListSortKey, CaseListFilters["direction"]];
            set({ sort, direction });
          }}
        />
      </div>
      <Disclosure className="case-list-details" open={filters.period !== "ANY" || Boolean(teams.groupId) || undefined}>
        <DisclosureSummary variant="control">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M4 7h3m4 0h9M4 17h9m4 0h3" />
            <circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" />
          </svg>
          {t("Dodatkowe filtry")}
        </DisclosureSummary>
        <div className="case-list-filters case-list-extra-filters">
          <ChoiceSelect
            className="case-list-period-filter"
            label={t("Ostatnia zmiana")}
            value={filters.period}
            options={PERIODS.map(([value, label]) => ({ value, label: t(label) }))}
            onValueChange={(value) => set({ period: value as CaseListPeriod })}
          />
          <CaseTeamFilter teams={teams} onChange={() => setPage(0)} />
          {filters.period === "CUSTOM" ? (
            <>
              <label>
                <span>{t("Od")}</span>
                <TextInput type="date" value={filters.from ?? ""} onChange={(event) => set({ from: event.target.value || undefined })} />
              </label>
              <label>
                <span>{t("Do")}</span>
                <TextInput type="date" value={filters.to ?? ""} onChange={(event) => set({ to: event.target.value || undefined })} />
              </label>
            </>
          ) : null}
        </div>
      </Disclosure>

      <div className="case-list-status">
        <div className="case-list-results">
          <small role="status">{t("Spraw: {count}", { count: `${shown.length} / ${availableCount}` })}</small>
          <InfoTip label={t("Jak działają filtry spraw")}>
            {t("Filtr osoby pokazuje sprawy, do których ta osoba ma dostęp. Filtr zespołu korzysta z przypisań organizacyjnych.")}
          </InfoTip>
          {filtersChanged ? (
            <Button type="button" variant="ghost" onClick={resetFilters}>{t("Wyczyść filtry")}</Button>
          ) : null}
        </div>
        {chosen.length ? (
          <div className="case-list-bulk">
            <small>{t("Zaznaczone: {count}", { count: String(chosen.length) })}</small>
            {filters.scope === "ARCHIVED" || chosen.every((item) => item.archivedAt) ? (
              <Button type="button" disabled={busy} onClick={() => void bulk(false)}>
                {t("Przywróć z archiwum")}
              </Button>
            ) : (
              <Button type="button" disabled={busy} onClick={() => void bulk(true)}>
                {t("Archiwizuj")}
              </Button>
            )}
            <Button
              type="button"
              disabled={busy || !chosen.some((item) => item.role === "OWNER")}
              title={chosen.some((item) => item.role === "OWNER") ? undefined : t("Przydziela właściciel sprawy.")}
              ref={(element) => {
                if (element && returnBulkFocus.current) {
                  returnBulkFocus.current = false;
                  element.focus();
                }
              }}
              onClick={() => {
                setNotice("");
                setAssigningCases(chosen);
              }}
            >
              {t("Przydziel użytkownikowi…")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setSelected(new Set())}>
              {t("Odznacz")}
            </Button>
          </div>
        ) : null}
      </div>
      {peopleStatus === "error" ? (
        <div className="case-list-filter-error">
          <p className="chat-inline-error" role="status">{t("Nie udało się wczytać osób z dostępem do spraw.")}</p>
          <Button type="button" variant="ghost" onClick={() => setOverviewRevision((revision) => revision + 1)}>
            {t("Spróbuj ponownie")}
          </Button>
        </div>
      ) : null}
      {error ? <p className="chat-inline-error">{error}</p> : null}
      {notice ? <p className="alert" role="status">{notice}</p> : null}
      {shown.length === 0 ? (
        <p>{cases.some((item) => item.caseKind === "MATTER") ? t("Żadna sprawa nie pasuje do filtrów.") : t("Brak spraw.")}</p>
      ) : (
        <div className="case-list-scroll">
        <DataTable className="lex-case-table case-list-table">
          <thead>
            <tr>
              <th scope="col" className="case-list-check">
                <Checkbox
                  ref={allBox}
                  aria-label={t("Zaznacz sprawy na tej stronie")}
                  checked={allSelected}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((current) => {
                      const next = new Set(current);
                      for (const id of pageIds) {
                        if (checked) next.add(id);
                        else next.delete(id);
                      }
                      return next;
                    });
                  }}
                />
              </th>
              <th scope="col" className="case-list-matter">{t("Sprawa")}</th>
              <th scope="col">{t("Stan")}</th>
              <th scope="col">{t("Właściciel")}</th>
              <th scope="col">{t("Osoby z dostępem")}</th>
              <th scope="col">{t("Uprawnienia")}</th>
            </tr>
          </thead>
          <tbody>
            {paged.items.map((item) => {
              const caseName = item.displayName || t("Sprawa bez nazwy");
              const entry = pageOverview[item.caseId];
              const team = item.role === "OWNER" ? entry?.team : undefined;
              const assignedGroups = teams.assignedByCase.get(item.caseId);
              const teamNames = item.role === "OWNER" && assignedGroups
                ? teams.groups.filter(({ groupId }) => assignedGroups.has(groupId)).map(({ name }) => name).join(", ")
                : "";
              return (
                <tr key={item.caseId} className={item.caseId === currentCaseId ? "lex-case-row case-list-current" : "lex-case-row"}>
                  <td className="case-list-check">
                    <Checkbox
                      aria-label={t("Zaznacz sprawę {value}", { value: item.displayName || t("bez nazwy") })}
                      checked={selected.has(item.caseId)}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(item.caseId);
                          else next.delete(item.caseId);
                          return next;
                        })
                      }
                    />
                  </td>
                  <th scope="row" className="case-list-matter">
                    <CaseRename
                      name={item.displayName}
                      disabled={navigationBusy}
                      onFocusFallback={() => search.current?.focus()}
                      onRename={item.role === "OWNER" ? (name) => onRenameCase(item.caseId, name) : undefined}
                    >
                      {(renameTrigger) => (
                        <div className="lex-case-name">
                          <Button type="button" variant="ghost" className="lex-case-open" disabled={navigationBusy} onClick={() => onOpenCase(item.caseId)}>
                            {caseName}
                          </Button>
                          {renameTrigger}
                        </div>
                      )}
                    </CaseRename>
                    {entry?.signature ? (
                      <small className="case-list-metadata" title={entry.court ?? undefined}>
                        {t("Sygnatura")} {entry.signature}
                      </small>
                    ) : null}
                    <small className="case-list-metadata case-list-dates">
                      {entry?.files != null ? <span>{t("Pliki")} {entry.files}</span> : null}
                      <span>{t("Utworzona")} {date(item.createdAt)}</span>
                      <span>{t("Zmieniona")} {date(item.updatedAt || item.createdAt)}</span>
                    </small>
                  </th>
                  <td className="case-list-state">
                    <span className="case-list-state-badge" data-archived={Boolean(item.archivedAt)}>
                      {item.archivedAt ? t("archiwalna") : t("Aktywna")}
                    </span>
                    <small className="case-list-metadata">
                      <span className="sr-only">{t("Twoja rola")} </span>
                      {CASE_ROLE_LABEL[item.role]}
                    </small>
                  </td>
                  <td>{team?.owner ?? "—"}</td>
                  <td className="case-list-team">
                    {team ? <CaseTeamSummary team={team} /> : "—"}
                    {teamNames ? (
                      <small className="case-list-metadata case-list-assigned-teams">
                        {t("Przypisane zespoły")} · {teamNames}
                      </small>
                    ) : null}
                  </td>
                  <td>
                    <div className="case-list-row-actions">
                      {item.role === "OWNER" ? (
                        <Button
                          type="button"
                          title={t("Zarządzaj dostępem")}
                          aria-label={t("Zarządzaj dostępem: {name}", { name: caseName })}
                          ref={(element) => {
                            if (element && returnFocus.current === item.caseId) {
                              returnFocus.current = null;
                              element.focus();
                            }
                          }}
                          onClick={() => setTeamCaseId(item.caseId)}
                        >
                          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true">
                            <path d="M10 2.5 16 5v4c0 3.9-2.2 6.6-6 8.5C6.2 15.6 4 12.9 4 9V5l6-2.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                            <path d="m7.7 9.9 1.5 1.5 3-3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          <span>{t("Zarządzaj dostępem")}</span>
                        </Button>
                      ) : null}
                      {item.role === "OWNER" && teams.groups.length > 0 ? (
                        <Button
                          type="button"
                          className="case-list-team-action"
                          title={t("Przypisz zespół")}
                          aria-label={`${t("Przypisz zespół")} · ${caseName}`}
                          ref={(element) => {
                            if (element && returnTeamFocus.current === item.caseId) {
                              returnTeamFocus.current = null;
                              element.focus();
                            }
                          }}
                          onClick={() => setAssignedTeamCaseId(item.caseId)}
                        >
                          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true">
                            <path d="M11.7 15.5v-1.1a3 3 0 0 0-3-3H5.3a3 3 0 0 0-3 3v1.1m15.4 0v-1.1a3 3 0 0 0-2.3-2.9M11 6.8a2.4 2.4 0 0 1-4.8 0 2.4 2.4 0 0 1 4.8 0Zm2.5-2.4a2.4 2.4 0 0 1 0 4.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
        </div>
      )}
      {paged.pages > 1 ? (
        <nav className="case-list-pagination" aria-label={t("Strony listy spraw")}>
          <span role="status">{t("Sprawy {from}–{to} z {total}", { from: paged.from, to: paged.to, total: shown.length })}</span>
          <Button type="button" disabled={paged.page === 0} onClick={() => setPage(paged.page - 1)}>
            {t("Poprzednia")}
          </Button>
          <Button type="button" disabled={paged.page + 1 >= paged.pages} onClick={() => setPage(paged.page + 1)}>
            {t("Następna")}
          </Button>
        </nav>
      ) : null}
    </WorkspacePage>
  );
}

function CaseTeamSummary({ team }: { team: NonNullable<CaseOverviewEntry["team"]> }) {
  return (
    <>
      {team.people.map((person, index) => (
        <small key={index}>{person.name} · {CASE_ROLE_LABEL[person.role]}</small>
      ))}
      {team.sharedCount > team.people.length ? (
        <small>{t("i {count} więcej", { count: team.sharedCount - team.people.length })}</small>
      ) : !team.sharedCount ? <small>{t("Tylko właściciel")}</small> : null}
    </>
  );
}
