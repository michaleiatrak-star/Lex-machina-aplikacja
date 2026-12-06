import type { UpcomingCaseEvent } from "../../api.js";
import { CASE_SCHEDULE_KINDS, MONTH_NAMES, caseScheduleKindLabel, dayLabel, type CalendarDay } from "../cases/case-calendar.js";
import { t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";

const WEEKDAYS = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Niedz"];

interface CalendarMonthProps {
  cursor: { year: number; month: number };
  weeks: readonly (readonly CalendarDay[])[];
  byDay: ReadonlyMap<string, readonly UpcomingCaseEvent[]>;
  today: string;
  selectedDay: string;
  error: string;
  onShiftMonth: (delta: number) => void;
  onSelectDay: (key: string) => void;
  onToday: () => void;
}

export function CalendarMonth({
  cursor, weeks, byDay, today, selectedDay, error, onShiftMonth, onSelectDay, onToday
}: CalendarMonthProps) {
  return (
    <article id="calendar-month" className="lex-calendar-month">
      <div className="lex-calendar-head">
        <Button type="button" variant="secondary" onClick={() => onShiftMonth(-1)} aria-label={t("Poprzedni miesiąc")}>
          <span aria-hidden="true">‹</span> {t("Poprzedni")}
        </Button>
        <h2>{MONTH_NAMES[cursor.month]} {cursor.year}</h2>
        <Button type="button" variant="secondary" onClick={() => onShiftMonth(1)} aria-label={t("Następny miesiąc")}>
          {t("Następny")} <span aria-hidden="true">›</span>
        </Button>
      </div>
      <div className="office-calendar-scroll" tabIndex={0} role="region" aria-label={t("Widok miesiąca")}>
        <div className="lex-calendar-grid" role="group" aria-label={t("Kalendarz spraw")}>
          {WEEKDAYS.map((name) => (
            <span key={name} className="lex-calendar-weekday">{name}</span>
          ))}
          {weeks.flat().map((day) => {
            const items = byDay.get(day.key) ?? [];
            const count = items.length;
            return (
              <Button
                key={day.key}
                type="button"
                variant="ghost"
                aria-pressed={day.key === selectedDay}
                aria-current={day.key === today ? "date" : undefined}
                title={items.map((item) => `${item.startsAt.slice(11)} ${caseScheduleKindLabel(item.kind)}: ${item.title}`).join("\n") || undefined}
                aria-label={`${dayLabel(day.key)}${count ? t(", zdarzeń: {count}", { count: count }) : ""}`}
                className={[
                  "lex-calendar-day",
                  day.inMonth ? "" : "outside",
                  day.key === today ? "today" : "",
                  day.key === selectedDay ? "selected" : ""
                ].join(" ").trim()}
                onClick={() => onSelectDay(day.key)}
              >
                <span className="lex-calendar-day-number">
                  <span className="office-calendar-date-number">{day.day}</span>
                  {count > 2 ? <span className="lex-calendar-day-overflow" aria-hidden="true">+{count - 2}</span> : null}
                </span>
                {count ? (
                  <span className="lex-calendar-previews" aria-hidden="true">
                    {items.slice(0, 2).map((item) => (
                      <span key={item.eventId} className="lex-calendar-preview">
                        <time dateTime={item.startsAt}>
                          <i className={`lex-calendar-kind kind-${item.kind.toLowerCase()}`} />
                          {item.startsAt.slice(11, 16)}
                        </time>
                        <span>{item.title}</span>
                      </span>
                    ))}
                  </span>
                ) : null}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="office-calendar-under-grid">
        <Button type="button" variant="secondary" onClick={onToday}>
          {t("Dziś")}
        </Button>
        <div className="lex-calendar-legend" aria-hidden="true">
          {CASE_SCHEDULE_KINDS.map(([id, label]) => (
            <span key={id}>
              <i className={`lex-calendar-kind kind-${id.toLowerCase()}`} /> {label}
            </span>
          ))}
        </div>
      </div>
      {error ? <p className="chat-error" role="alert">{error}</p> : null}
    </article>
  );
}
