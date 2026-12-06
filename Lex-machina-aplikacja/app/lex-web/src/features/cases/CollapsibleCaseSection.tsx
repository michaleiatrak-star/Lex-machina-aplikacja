import { Panel } from "../../ui/layout/Panel";
import { Button } from "../../ui/primitives/controls";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";

/** Entries and forms expand inside the current case. */
export function CollapsibleCaseSection({
  eyebrow,
  title,
  count,
  loading,
  error,
  resetKey,
  addLabel,
  hint,
  addForm,
  children
}: {
  eyebrow: string;
  title: string;
  count: number;
  loading: boolean;
  error?: string;
  resetKey: string | null;
  addLabel: string;
  hint?: ReactNode;
  addForm?: ReactNode;
  children: ReactNode;
}) {
  const hasEntries = count > 0;
  const [view, setView] = useState<"" | "list" | "add">("");
  const titleId = useId();

  useEffect(() => {
    setView("");
  }, [resetKey]);

  const trigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => { if (view) heading.current?.focus(); }, [view]);

  function close() {
    setView("");
    trigger.current?.focus();
  }

  const countLabel = loading ? t("ładowanie…") : hasEntries ? String(count) : t("brak wpisów");

  return (
    <Panel as="div" className="matter-compact-row">
      <span className="matter-compact-heading" title={t(title)}>
        <strong>{t(eyebrow)}</strong>
        <span className={hasEntries ? "matter-compact-count has-entries" : "matter-compact-count"}>{countLabel}</span>
      </span>
      <span className="matter-compact-actions">
        {hasEntries ? (
          <Button type="button" aria-expanded={view === "list"} onClick={(event) => { trigger.current = event.currentTarget; setView("list"); }}>
            {t("Pokaż")}
          </Button>
        ) : null}
        {addForm ? (
          <Button type="button" aria-label={t(addLabel)} title={t(addLabel)} aria-expanded={view === "add"} onClick={(event) => { trigger.current = event.currentTarget; setView("add"); }}>
            {t("+ Dodaj")}
          </Button>
        ) : null}
      </span>
      {error ? <p className="chat-error matter-compact-error">{error}</p> : null}
      {view ? (
        <section className="case-inline-details" aria-labelledby={titleId} onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented) { event.stopPropagation(); close(); }
        }}>
            <div className="matter-section-dialog-head">
              <div>
                <p className="eyebrow">{t(eyebrow)}</p>
                <h2 ref={heading} tabIndex={-1} id={titleId}>{view === "add" ? t(addLabel) : t(title)}</h2>
              </div>
              <Button type="button" onClick={close}>
                {t("Zamknij")}
              </Button>
            </div>
            {view === "list" ? (
              <>
                <div className="matter-schedule-list">{children}</div>
                {addForm ? (
                  <Button type="button" className="matter-section-dialog-add" onClick={() => setView("add")}>
                    {t("+ Dodaj")}
                  </Button>
                ) : null}
              </>
            ) : (
              <div className="matter-add-entry">
                {hint ? <p className="matter-collapsible-hint">{typeof hint === "string" ? t(hint) : hint}</p> : null}
                {addForm}
                {hasEntries ? (
                  <Button type="button" className="matter-section-dialog-add" onClick={() => setView("list")}>
                    {t("Pokaż wpisy ({count})", { count })}
                  </Button>
                ) : null}
              </div>
            )}
        </section>
      ) : null}
    </Panel>
  );
}
