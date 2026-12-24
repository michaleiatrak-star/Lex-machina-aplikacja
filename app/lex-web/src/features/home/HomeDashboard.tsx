import { DataTable } from "../../ui/layout/DataTable";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import "../../app/styles/office-panels.css";
import "./home-dashboard.css";
import { Button, TextInput } from "../../ui/primitives/controls";
import { HomeComposer, type HomeConversationDraft } from "./HomeComposer";
import { PageHeader } from "../../ui/layout/PageHeader";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { CaseRename } from "../cases/CaseRename";
import { currentLocale, t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { CASE_ROLE_LABEL } from "../../api";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  listInvoices,
  listUpcomingEvents,
  type AuthenticatedUser,
  type CaseListItem,
  type InvoiceView,
  type UpcomingCaseEvent
} from "../../api.js";
import { greeting, homeAttention } from "./home-attention.js";
import { caseListView } from "../cases/case-list-view.js";
import {
  casesNewestFirst,
  caseScheduleKindLabel,
  dayLabel
} from "../cases/case-calendar.js";

const UPCOMING_LIMIT = 8;
const RECENT_CASES = 3;
const AGENDA_LIMIT = 3;

export type { HomeConversationDraft } from "./HomeComposer";

/** Start screen: who is signed in, the model, the nearest events and cases. */
export function HomeDashboard({
  user,
  cases,
  modelLabel,
  modelStatus,
  assistantSetup,
  refreshToken,
  conversationDraft,
  onConversationDraftChange,
  onStartConversation,
  navigationBusy,
  onOpenSearchSettings,
  onDismissSearchSetup,
  onOpenCase,
  onOpenCalendar,
  onOpenFirm,
  onOpenModels,
  onOpenInvoices,
  onNewCase,
  onRenameCase,
  onOpenAllCases
}: {
  user: AuthenticatedUser;
  cases: readonly CaseListItem[];
  // The full list with its filters is the "Sprawy" tab; Start shows the most recent ones.
  onOpenAllCases?: () => void;
  modelLabel: string;
  modelStatus: string;
  assistantSetup?: ReactNode;
  refreshToken: number;
  conversationDraft: HomeConversationDraft;
  onConversationDraftChange: (draft: HomeConversationDraft) => void;
  onStartConversation: (draft: HomeConversationDraft) => void;
  navigationBusy: boolean;
  onOpenSearchSettings?: () => void;
  onDismissSearchSetup?: () => void;
  onOpenCase: (caseId: string) => void;
  onOpenCalendar: () => void;
  onOpenFirm: () => void;
  onOpenModels?: (() => void) | undefined;
  onOpenInvoices?: () => void;
  onNewCase: () => void;
  // The case's owner renames it here too (as in the case list of the chat).
  onRenameCase?: (caseId: string, displayName: string) => Promise<void>;
}) {
  const titleId = useId();
  const caseSearch = useRef<HTMLInputElement>(null);
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  useEffect(() => {
    let cancelled = false;
    // Invoices are optional on Start (no access, no module): nothing to show then.
    void listInvoices("", "date-desc")
      .then((result) => {
        if (!cancelled) setInvoices(result.invoices);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);
  const [events, setEvents] = useState<UpcomingCaseEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [caseQuery, setCaseQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    void listUpcomingEvents({ limit: UPCOMING_LIMIT })
      .then((result) => {
        if (!cancelled) setEvents(result.events);
      })
      .catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const now = new Date();
  const all = casesNewestFirst(cases.filter((item) => item.caseKind === "MATTER" && !item.archivedAt));
  const recent = caseListView(all, {
    query: caseQuery,
    scope: "ACTIVE",
    period: "ANY",
    sort: "updated",
    direction: "desc"
  }).slice(0, RECENT_CASES);
  const attention = homeAttention(loading ? [] : events, invoices, now);
  const monthFormat = new Intl.DateTimeFormat(currentLocale(), { month: "short" });

  return (
    <WorkspacePage className="lex-home lex-office" aria-labelledby={titleId}>
      <PageHeader title={`${greeting(now)}, ${user.displayName}.`} titleId={titleId} variant="plain" />
      {assistantSetup}
      <HomeComposer
        cases={all}
        draft={conversationDraft}
        navigationBusy={navigationBusy}
        onDraftChange={onConversationDraftChange}
        onStart={onStartConversation}
      />

      <div className="lex-home-columns">
        <div className="lex-home-overview">
          <article className="lex-home-recent">
            <PageHeader className="lex-home-card-head" as="h2" title={t("Sprawy pod ręką")}>
              <Button type="button" variant="secondary" onClick={onNewCase}>
                {t("Nowa sprawa")}
              </Button>
            </PageHeader>
            <div className="lex-home-filter">
              <label className="lex-home-search">
                <span className="lex-home-search-icon" aria-hidden="true">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg>
                </span>
                <TextInput type="search" ref={caseSearch} aria-label={t("Szukaj sprawy")} placeholder={t("Szukaj sprawy")} value={caseQuery} onChange={(event) => setCaseQuery(event.target.value)} />
              </label>
              <small aria-live="polite">{recent.length} {t("z")} {all.length}</small>
            </div>
            {recent.length === 0 ? (
              <p>{caseQuery.trim() ? t("Brak pasujących spraw.") : t("Brak spraw.")}</p>
            ) : (
              // A table as in Patron's case list: name, state, last change; the row opens the case.
              <div className="lex-office-scroll">
                <DataTable className="lex-case-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Sprawa")}</th>
                      <th scope="col">{t("Rola")}</th>
                      <th scope="col">{t("Zmieniona")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((item) => (
                        <tr key={item.caseId} className="lex-case-row">
                          <td>
                            <CaseRename
                              name={item.displayName}
                              disabled={navigationBusy}
                              onFocusFallback={() => caseSearch.current?.focus()}
                              onRename={onRenameCase && item.role === "OWNER" ? (name) => onRenameCase(item.caseId, name) : undefined}
                            >
                              {(renameTrigger) => <div className="lex-case-name">
                              <Button type="button" variant="ghost" className="lex-case-open" onClick={() => onOpenCase(item.caseId)}>
                                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
                                <span>{item.displayName || t("Sprawa bez nazwy")}</span>
                              </Button>
                                {renameTrigger}
                              </div>}
                            </CaseRename>
                          </td>
                          <td><span className="lex-home-role">{CASE_ROLE_LABEL[item.role]}</span></td>
                          <td>
                            {new Date(item.updatedAt || item.createdAt).toLocaleDateString(currentLocale(), { day: "numeric", month: "short", year: "numeric" })}
                          </td>
                        </tr>
                    ))}
                  </tbody>
                </DataTable>
              </div>
            )}
            {onOpenAllCases ? (
              <Button type="button" variant="ghost" className="lex-home-text-action" onClick={onOpenAllCases}>
                {t("Wszystkie sprawy ({count}) →", { count: String(cases.filter((item) => item.caseKind === "MATTER").length) })}
              </Button>
            ) : null}
          </article>

        </div>
        <div className="lex-home-sidebar">
          <article className="lex-home-agenda">
            <PageHeader
              className="lex-home-card-head"
              as="h2"
              title={<>{t("Najbliższe terminy")}<InfoTip label={t("Jak otworzyć sprawę z terminu?")}>{t("Kliknij termin, aby przejść do powiązanej sprawy.")}</InfoTip></>}
            >
              <Button type="button" variant="secondary" onClick={onOpenCalendar}>
                {t("Kalendarz")}
              </Button>
            </PageHeader>
            {loading ? (
              <p>{t("Ładuję zdarzenia…")}</p>
            ) : error ? (
              <p className="chat-error">{error}</p>
            ) : events.length === 0 ? (
              <p>{t("Brak zaplanowanych zdarzeń.")}</p>
            ) : (
              <div className="matter-schedule-list">
                {events.slice(0, AGENDA_LIMIT).map((event) => (
                  <Button
                    type="button"
                    key={event.eventId}
                    variant="ghost"
                    className="matter-schedule-item lex-home-item"
                    onClick={() => onOpenCase(event.caseId)}
                  >
                    <time className="lex-home-event-day" dateTime={event.startsAt} aria-label={dayLabel(event.startsAt.slice(0, 10))}>
                      <strong>{Number(event.startsAt.slice(8, 10))}</strong>
                      <span>{monthFormat.format(new Date(event.startsAt))}</span>
                    </time>
                    <span className="matter-schedule-item-main">
                      <small>{event.startsAt.slice(11, 16)} · {caseScheduleKindLabel(event.kind)}</small>
                      <strong>{event.title}</strong>
                      <small>
                        {event.caseDisplayName || t("Sprawa bez nazwy")}
                        {event.location ? ` · ${event.location}` : ""}
                      </small>
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </article>
          {attention.length > 0 ? (
            <article className="lex-home-attention" aria-label={t("Do dopilnowania")}>
              <PageHeader className="lex-home-card-head" as="h2" title={t("Do dopilnowania")} />
              <ul>
                {attention.map((item) => {
                  const open = item.key === "events" ? onOpenCalendar : onOpenInvoices;
                  return (
                    <li key={item.key}>
                      <span>{item.text}</span>
                      {open ? (
                        <Button type="button" variant="secondary" onClick={open}>
                          {item.key === "events" ? t("Kalendarz") : t("Faktury")} →
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </article>
          ) : null}
        </div>
      </div>

      <div className="lex-home-utilities">
        <div className="lex-home-library-shortcut">
          <Button type="button" variant="ghost" onClick={onOpenFirm}>{t("Otwórz bibliotekę")}</Button>
          <InfoTip label={t("Co znajdę w bibliotece?")}>{t("Wiedza kancelarii, wzory pism i materiały wspólne.")}</InfoTip>
        </div>
        {onOpenModels || onOpenSearchSettings ? (
          <Disclosure className="lex-home-configuration">
            <DisclosureSummary>{t("Ustawienia rozmowy")}</DisclosureSummary>
            {onOpenModels ? (
              <div className="lex-home-configuration-row">
                <p>
                  {t("Model domyślny")}<InfoTip>{t("Ostatnio używany model; nowe rozmowy startują z nim.")}</InfoTip>
                  <strong>{modelLabel || t("nie wybrano")}</strong>
                  <small>{modelStatus}</small>
                </p>
                <Button type="button" variant="secondary" onClick={onOpenModels}>
                  {t("Zmień model")}
                </Button>
              </div>
            ) : null}
            {onOpenSearchSettings ? (
              <div className="lex-home-configuration-row">
                <Button type="button" variant="secondary" onClick={onOpenSearchSettings}>{t("Ustawienia wyszukiwania")}</Button>
                {onDismissSearchSetup ? (
                  <Button type="button" variant="ghost" className="lex-home-text-action" onClick={onDismissSearchSetup}>{t("Pomiń")}</Button>
                ) : null}
              </div>
            ) : null}
          </Disclosure>
        ) : null}
      </div>
    </WorkspacePage>
  );
}
