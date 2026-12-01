import { Panel } from "../../ui/layout/Panel";
import { Button } from "../../ui/primitives/controls";
import { useId, useState, type ReactNode } from "react";
import { t } from "../../i18n";

export function CompactSettingRow({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const titleId = useId();
  return (
    <Panel as="div" className="matter-compact-row">
      <span className="matter-compact-heading">
        <strong id={titleId}>{title}</strong>
        <span className="matter-compact-count has-entries">{summary}</span>
      </span>
      <span className="matter-compact-actions">
        <Button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          {open ? t("Zamknij") : t("Zmień")}
        </Button>
      </span>
      <section hidden={!open} className="case-inline-details" id={panelId} aria-labelledby={titleId}>
        {open && children}
      </section>
    </Panel>
  );
}
