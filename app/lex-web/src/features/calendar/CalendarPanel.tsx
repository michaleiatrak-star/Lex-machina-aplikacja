import { Panel } from "../../ui/layout/Panel";
import { CalendarMonth } from "./CalendarMonth";
import { PageHeader } from "../../ui/layout/PageHeader";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { Button, SelectField, TextArea, TextInput } from "../../ui/primitives/controls";
import "../../app/styles/office-panels.css";
import "../../app/styles/office-calendar-invoices.css";
import { t } from "../../i18n";
import { guideSignal } from "../help/guide-catalog";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  addCaseScheduleEvent,
  deleteCaseScheduleEvent,
  updateCaseScheduleEvent,
  listUpcomingEvents,
  type CaseListItem,
  type CaseScheduleKind,
  type UpcomingCaseEvent
} from "../../api.js";
import {
  CASE_SCHEDULE_KINDS,
  canWriteCase,
  casesNewestFirst,
  caseScheduleKindLabel,
  dayKey,
  dayLabel,
  relativeDayText,
  groupByDay,
  monthGrid
} from "../cases/case-calendar.js";

const AGENDA_DAYS = 14;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Month calendar of all the user's cases. A new event always belongs to a
 * case: the user has to pick it before saving.
 */
export function CalendarPanel({
  cases,
  refreshToken,
  onOpenCase,
  onChanged
}: {
  cases: readonly CaseListItem[];
  refreshToken: number;
  onOpenCase: (caseId: string) => void;
  onChanged: (caseId: string) => void;
}) {
  const today = dayKey(new Date());
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDay, setSelectedDay] = useState(today);
  const [events, setEvents] = useState<UpcomingCaseEvent[]>([]);
  const [agenda, setAgenda] = useState<UpcomingCaseEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const dayHeading = useRef<HTMLHeadingElement>(null);
  const focusDay = useRef(false);
  const [editing, setEditing] = useState<UpcomingCaseEvent | null>(null);
  const [draft, setDraft] = useState({
    caseId: "",
    kind: "COURT_HEARING" as CaseScheduleKind,
    title: "",
    day: today,
    time: "09:00",
    location: "",
    notes: ""
  });
  const dayTitleId = useId();

  const weeks = useMemo(() => monthGrid(cursor.year, cursor.month), [cursor]);
  const byDay = useMemo(() => groupByDay(events), [events]);
  const writableCases = useMemo(
    () => casesNewestFirst(cases).filter((item) => canWriteCase(item)),
    [cases]
  );
  const canWrite = (caseId: string) => canWriteCase(cases.find((item) => item.caseId === caseId));
  const firstKey = weeks[0]?.[0]?.key;
  const lastKey = weeks.at(-1)?.at(-1)?.key;

  useEffect(() => {
    if (!firstKey || !lastKey) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    void listUpcomingEvents({ from: `${firstKey}T00:00`, until: `${lastKey}T23:59`, limit: 500 })
      .then((result) => {
        if (!cancelled) setEvents(result.events);
      })
      .catch((failure) => {
        if (!cancelled) {
          setEvents([]);
          setError(errorText(failure));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [firstKey, lastKey, refreshToken, reload]);

  // Najbliższe terminy niezależnie od oglądanego miesiąca.
  useEffect(() => {
    let cancelled = false;
    const until = new Date();
    until.setDate(until.getDate() + AGENDA_DAYS);
    void listUpcomingEvents({ from: `${today}T00:00`, until: `${dayKey(until)}T23:59`, limit: 30 })
      .then((result) => {
        if (!cancelled) setAgenda(result.events);
      })
      .catch(() => {
        if (!cancelled) setAgenda([]);
      });
    return () => {
      cancelled = true;
    };
  }, [today, refreshToken, reload]);

  function selectDay(key: string): void {
    setSelectedDay(key);
    const [year, month] = key.split("-").map(Number);
    if (year && month && (year !== cursor.year || month - 1 !== cursor.month)) {
      setCursor({ year, month: month - 1 });
    }
  }

  useEffect(() => {
    if (!showForm && focusDay.current) {
      dayHeading.current?.focus();
      focusDay.current = false;
    }
  }, [showForm]);

  function openDay(key: string, moveFocus = false): void {
    selectDay(key);
    if (moveFocus) requestAnimationFrame(() => dayHeading.current?.focus());
  }

  function closeForm(): void {
    setError("");
    focusDay.current = true;
    setShowForm(false);
  }

  function openAdd(day: string): void {
    setEditing(null);
    setError("");
    setDraft((current) => ({ ...current, title: "", location: "", notes: "", day }));
    setShowForm(true);
  }

  function openEdit(event: UpcomingCaseEvent): void {
    setEditing(event);
    setError("");
    setDraft({
      caseId: event.caseId,
      kind: event.kind,
      title: event.title,
      day: event.startsAt.slice(0, 10),
      time: event.startsAt.slice(11, 16),
      location: event.location ?? "",
      notes: event.notes ?? ""
    });
    setShowForm(true);
  }

  async function remove(event: UpcomingCaseEvent): Promise<void> {
    if (busy || !window.confirm(t("Usunąć zdarzenie „{title}” ({value})?", { title: event.title, value: dayLabel(event.startsAt.slice(0, 10)) }))) return;
    setBusy(true);
    setError("");
    try {
      await deleteCaseScheduleEvent(event.caseId, event.eventId);
      setReload((value) => value + 1);
      onChanged(event.caseId);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  function shiftMonth(delta: number): void {
    selectDay(dayKey(new Date(cursor.year, cursor.month + delta, 1)));
  }

  async function save(): Promise<void> {
    if (
      busy ||
      !draft.caseId ||
      !draft.title.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(draft.day) ||
      !/^\d{2}:\d{2}$/.test(draft.time)
    ) return;
    setBusy(true);
    setError("");
    const input = {
      kind: draft.kind,
      title: draft.title.trim(),
      startsAt: `${draft.day}T${draft.time}`,
      ...(draft.location.trim() ? { location: draft.location.trim() } : {}),
      ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {})
    };
    try {
      if (editing) await updateCaseScheduleEvent(editing.caseId, editing.eventId, input);
      else {
        await addCaseScheduleEvent(draft.caseId, input);
        guideSignal("calendar-saved");
      }
      setReload((value) => value + 1);
      onChanged(draft.caseId);
      selectDay(draft.day);
      setEditing(null);
      closeForm();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  if (showForm) {
    return (
      <WorkspacePage className="lex-office office-month-page">
        <PageHeader title={editing ? t("Edytuj zdarzenie") : t("Dodaj termin")}>
          {editing ? (
            <InfoTip label={t("Dlaczego sprawa jest zablokowana?")}>
              {t("Możesz zmienić datę i opis zdarzenia. Aby przypisać je innej sprawie, dodaj termin w tamtej sprawie, a następnie usuń poprzedni wpis.")}
            </InfoTip>
          ) : null}
        </PageHeader>
        <Panel as="article" className="lex-calendar-editor">
          {error ? <p className="chat-error" role="alert">{error}</p> : null}
          <form
            className="matter-schedule-form"
            onKeyDown={(event) => {
              if (event.key === "Escape" && !busy && !event.defaultPrevented) {
                event.preventDefault();
                closeForm();
              }
            }}
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label>
              {t("Sprawa")}
              <SelectField
                value={draft.caseId}
                disabled={busy || Boolean(editing)}
                onChange={(event) => setDraft((current) => ({ ...current, caseId: event.target.value }))}
              >
                <option value="">{t("Wskaż sprawę (wymagane)")}</option>
                {(editing && !writableCases.some((item) => item.caseId === editing.caseId)
                  ? [...writableCases, ...cases.filter((item) => item.caseId === editing.caseId)]
                  : writableCases
                ).map((item) => (
                  <option key={item.caseId} value={item.caseId}>
                    {item.displayName || t("Sprawa bez nazwy")}
                  </option>
                ))}
              </SelectField>
            </label>
            <div className="chat-form-row">
              <label>
                {t("Rodzaj zdarzenia")}
                <SelectField
                  value={draft.kind}
                  disabled={busy}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, kind: event.target.value as CaseScheduleKind }))
                  }
                >
                  {CASE_SCHEDULE_KINDS.map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </SelectField>
              </label>
              <label>
                {t("Data")}
                <TextInput
                  type="date"
                  value={draft.day}
                  disabled={busy}
                  onChange={(event) => setDraft((current) => ({ ...current, day: event.target.value }))}
                />
              </label>
              <label>
                {t("Godzina")}
                <TextInput
                  type="time"
                  value={draft.time}
                  disabled={busy}
                  onChange={(event) => setDraft((current) => ({ ...current, time: event.target.value }))}
                />
              </label>
            </div>
            <label>
              {t("Opis")}
              <TextInput
                maxLength={180}
                placeholder={t("Opis, np. rozprawa apelacyjna")}
                value={draft.title}
                disabled={busy}
                autoFocus
                onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))}
              />
            </label>
            <label>
              {t("Miejsce")}
              <TextInput
                maxLength={180}
                placeholder={t("Miejsce / sala / adres (opcjonalnie)")}
                value={draft.location}
                disabled={busy}
                onChange={(event) => setDraft((current) => ({ ...current, location: event.target.value }))}
              />
            </label>
            <label>
              {t("Notatka")}
              <TextArea
                maxLength={2000}
                placeholder={t("Notatka (opcjonalnie)")}
                value={draft.notes}
                disabled={busy}
                onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))}
              />
            </label>
            <div className="chat-form-row">
              <Button
                type="submit"
                variant="primary"
                disabled={busy || !draft.caseId || !draft.title.trim() || !draft.time || !draft.day}
              >
                {editing ? t("Zapisz") : t("Dodaj zdarzenie")}
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={closeForm}>
                {t("Anuluj")}
              </Button>
            </div>
          </form>
        </Panel>
      </WorkspacePage>
    );
  }

  const dayEvents = byDay.get(selectedDay) ?? [];

  return (
    <WorkspacePage className="lex-office office-month-page">
      <PageHeader title={t("Kalendarz")}>
        {writableCases.length > 0 ? (
          <div className="office-control-help">
            <Button type="button" variant="primary" data-help-target="calendar-add" data-help-text={t("Otwórz formularz terminu dla wybranego dnia.")} onClick={() => openAdd(selectedDay)}>
              <span aria-hidden="true">+</span> {t("Dodaj termin")}
            </Button>
            <InfoTip label={t("Jak dodać termin do sprawy?")}>
              {t("Formularz podpowie datę wybraną w kalendarzu. Termin zapisze się także w wybranej sprawie. Na liście są tylko sprawy, w których możesz zapisywać zmiany.")}
            </InfoTip>
          </div>
        ) : null}
      </PageHeader>
      <CalendarMonth
        cursor={cursor}
        weeks={weeks}
        byDay={byDay}
        today={today}
        selectedDay={selectedDay}
        error={error}
        onShiftMonth={shiftMonth}
        onSelectDay={(key) => openDay(key, true)}
        onToday={() => selectDay(today)}
      />

      <Panel className="lex-calendar-detail" aria-labelledby={dayTitleId}>
        <div className="lex-office-heading">
          <h2 id={dayTitleId} ref={dayHeading} tabIndex={-1}>{dayLabel(selectedDay)}</h2>
          {writableCases.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              aria-label={t("Dodaj zdarzenie w dniu {value}", { value: dayLabel(selectedDay) })}
              title={t("Dodaj zdarzenie w dniu {value}", { value: dayLabel(selectedDay) })}
              onClick={() => openAdd(selectedDay)}
            >
              <span aria-hidden="true">+</span> {t("Dodaj")}
            </Button>
          ) : null}
        </div>
        {loading ? <p role="status">{t("Ładuję zdarzenia…")}</p> : null}
        {!loading ? (
          <div className="matter-schedule-list">
            {dayEvents.length === 0 ? (
              <p>{t("Brak zdarzeń tego dnia.")}</p>
            ) : (
              dayEvents.map((event) => (
                <div className="matter-schedule-item" key={event.eventId}>
                  <div className="matter-schedule-item-main">
                    <span className="matter-schedule-kind">{caseScheduleKindLabel(event.kind)}</span>
                    <strong>
                      {event.startsAt.slice(11)} · {event.title}
                    </strong>
                    <small>
                      {event.caseDisplayName || t("Sprawa bez nazwy")}
                      {event.location ? ` · ${event.location}` : ""}
                    </small>
                    {event.notes ? <p>{event.notes}</p> : null}
                  </div>
                  <div className="matter-schedule-item-actions">
                    {canWrite(event.caseId) ? (
                      <Button
                        type="button"
                        variant="secondary"
                        aria-label={t("Edytuj zdarzenie")}
                        title={t("Edytuj zdarzenie")}
                        disabled={busy}
                        onClick={() => openEdit(event)}
                      >
                        ✎ {t("Edytuj")}
                      </Button>
                    ) : null}
                    <Button type="button" variant="secondary" onClick={() => onOpenCase(event.caseId)}>
                      {t("Otwórz sprawę")}
                    </Button>
                    {canWrite(event.caseId) ? (
                      <Button
                        type="button"
                        variant="danger"
                        disabled={busy}
                        onClick={() => void remove(event)}
                      >
                        {t("Usuń")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : null}
      </Panel>

      <Panel as="article" id="calendar-agenda" className="matter-schedule-card">
        <p className="eyebrow">{t("Najbliższe")} {AGENDA_DAYS} {t("dni")}</p>
        <h2>{t("Nadchodzące terminy")}</h2>
        {agenda.length === 0 ? (
          <p>{t("Brak zdarzeń w najbliższych")} {AGENDA_DAYS} {t("dniach.")}</p>
        ) : (
          <ul className="lex-calendar-agenda">
            {agenda.map((event) => {
              const key = event.startsAt.slice(0, 10);
              return (
                <li key={event.eventId} className={event.kind === "DEADLINE" ? "deadline" : undefined}>
                  <Button type="button" variant="ghost" className="lex-calendar-agenda-day" onClick={() => openDay(key, true)}>
                    <strong>{relativeDayText(key, today)}</strong>
                    <small>
                      {dayLabel(key)} · {event.startsAt.slice(11)}
                    </small>
                  </Button>
                  <span>
                    <span className="matter-schedule-kind">{caseScheduleKindLabel(event.kind)}</span> {event.title}
                    <small> · {event.caseDisplayName || t("Sprawa bez nazwy")}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {writableCases.length === 0 ? (
        <p className="matter-collapsible-hint">{t("Brak spraw z prawem zapisu: najpierw załóż sprawę.")}</p>
      ) : null}
    </WorkspacePage>
  );
}
