import { useState, type ReactNode } from "react";
import type { DesktopNavigationTab } from "./DesktopNavigation";
import { N_, t } from "../i18n";
import { PageHeader } from "../ui/layout/PageHeader";
import { Button } from "../ui/primitives/controls";

const sections = {
  home: N_("Pulpit"), cases: N_("Lista spraw"), calendar: N_("Kalendarz"), invoices: N_("Faktury"),
  firm: N_("Biblioteka"), search: N_("Wyszukiwanie w źródłach prawa"), case: N_("Sprawa"),
  help: N_("Pomoc"), chat: N_("Rozmowa"), settings: N_("Ustawienia")
} satisfies Record<DesktopNavigationTab, string>;

function Symbol({ children }: { children: ReactNode }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{children}</svg>;
}

type WorkspaceVisit = { section: DesktopNavigationTab; caseId?: string };

interface ToolbarProps {
  section: DesktopNavigationTab;
  onNavigate: (section: DesktopNavigationTab, caseId?: string) => void;
  caseId: string;
  canReturnToCase: (caseId: string) => boolean;
  caseName?: string | null;
  settingsTitle?: string;
  help?: ReactNode;
  collapsed: boolean;
  onToggleSidebar: () => void;
  filesOpen: boolean;
  onToggleFiles?: () => void;
}

// Keep the actual case with a conversation or its files. Other sections are shared across cases.
export function WorkspaceToolbar({ section, onNavigate, caseId, canReturnToCase, caseName, settingsTitle, help, collapsed, onToggleSidebar, filesOpen, onToggleFiles }: ToolbarProps) {
  const visit: WorkspaceVisit = { section, caseId: section === "case" || section === "chat" ? caseId : undefined };
  const [history, setHistory] = useState({ entries: [visit], index: 0 });
  const current = history.entries[history.index];
  if (current.section !== visit.section || current.caseId !== visit.caseId) {
    const entries = [...history.entries.slice(0, history.index + 1), visit].slice(-50);
    setHistory({ entries, index: entries.length - 1 });
  }
  function nextIndex(direction: number) {
    for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
      const target = history.entries[index];
      if (target.caseId === undefined || target.caseId === caseId || canReturnToCase(target.caseId)) return index;
    }
    return -1;
  }
  const previous = nextIndex(-1);
  const next = nextIndex(1);
  function move(index: number) {
    if (index < 0) return;
    const target = history.entries[index];
    setHistory({ ...history, index });
    onNavigate(target.section, target.caseId);
  }
  const inCase = Boolean(caseName) && (section === "case" || section === "chat");
  const title = section === "settings" && settingsTitle ? t(settingsTitle) : t(sections[section]);
  return <header className="workspace-windowbar">
    <div className="workspace-window-controls">
      <Button variant="ghost" disabled={previous < 0} title={t("Poprzednia sekcja")} aria-label={t("Poprzednia sekcja")} onClick={() => move(previous)}>
        <Symbol><path d="m13 6-6 6 6 6M7 12h13" /></Symbol>
      </Button>
      <Button variant="ghost" disabled={next < 0} title={t("Następna sekcja")} aria-label={t("Następna sekcja")} onClick={() => move(next)}>
        <Symbol><path d="m11 6 6 6-6 6M17 12H4" /></Symbol>
      </Button>
      {section !== "help" && <Button variant="ghost" aria-controls="workspace-context" aria-expanded={!collapsed} title={t("Panel boczny")} aria-label={t("Panel boczny")} onClick={onToggleSidebar}>
        <Symbol><rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M10 5v14" /></Symbol>
      </Button>}
    </div>
    <div className="workspace-window-location">
      {inCase && <><Symbol><path d="M3 8V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z" /></Symbol><strong>{caseName}</strong><span aria-hidden="true">/</span></>}
      <span>{title}</span>
    </div>
    <div className="workspace-window-controls workspace-window-end">{help}
    {onToggleFiles && <Button variant="ghost" className="workspace-window-files" aria-label={t("Pliki sprawy")} title={t("Pliki sprawy")} aria-expanded={filesOpen} onClick={onToggleFiles}>
      <Symbol><rect x="3" y="4.5" width="18" height="15" rx="3" /><path d="M15 5v14" /></Symbol>
    </Button>}
    </div>
  </header>;
}

export function WorkspaceFrame({ section, caseName, libraryDocuments, children }: {
  section: DesktopNavigationTab; caseName?: string | null; libraryDocuments: boolean; children: ReactNode;
}) {
  const heading = section === "chat" || (section === "firm" && !libraryDocuments);
  return <main className="chat-main">
    {heading && <PageHeader variant="plain" className={section === "chat" && caseName ? "chat-page-header workspace-current-thread" : "chat-page-header"} title={section === "chat" ? caseName || t("Nowa rozmowa") : t(sections[section])} />}
    {children}
  </main>;
}
