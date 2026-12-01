import { Disclosure, DisclosureSummary } from "../ui/primitives/Disclosure";
import { useEffect, useState, type ReactNode } from "react";
import { t, N_ } from "../i18n";
import "./styles/desktop-navigation.css";
import { Button, TextInput } from "../ui/primitives/controls";

export type DesktopNavigationTab = "home" | "cases" | "calendar" | "chat" | "case" | "firm" | "search" | "invoices" | "settings" | "help";
type Section = "home" | "cases" | "calendar" | "invoices" | "firm" | "search" | "settings" | "chat" | "help";

export interface DesktopNavigationProps {
  activeTab: DesktopNavigationTab;
  onNavigate: (tab: DesktopNavigationTab) => void;
  individual: boolean;
  /** Existing case/conversation switcher, including its own actions and permissions. */
  context: ReactNode;
  settingsContext?: ReactNode;
  sectionContext?: ReactNode;
  onInvoiceSettings?: () => void;
  onNewConversation?: () => void;
  navigationBusy?: boolean;
  admin?: boolean;
  adminActive?: boolean;
  onOpenAdmin?: () => void;
  onOpenSettings?: () => void;
  adminContext?: ReactNode;
  accountName?: string;
  caseSearch?: string;
  onCaseSearchChange?: (value: string) => void;
  /** Existing account controls and optional runtime/developer status. */
  account?: ReactNode;
  status?: ReactNode;
  brandIcon: string;
  pendingDocuments?: number;
}

const paths: Record<Section | "case" | "brand" | "plus" | "account" | "admin", ReactNode> = {
  help: <><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1-1.5 2.5M12 17h.01"/></>,
  admin: <><path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6z"/><path d="m9 12 2 2 4-4"/></>,
  brand: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  plus: <path d="M12 4v16M4 12h16"/>,
  account: <><circle cx="12" cy="8" r="3"/><path d="M5 20a7 7 0 0 1 14 0"/></>,
  home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9M9 20v-6h6v6"/></>,
  cases: <><path d="M3 7h7l2 2h9v10H3z"/><path d="M3 7V5h7l2 2"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M7 14h2M12 14h2M17 14h1M7 18h2M12 18h2"/></>,
  invoices: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/></>,
  firm: <><path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4zM20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.3 1a7 7 0 0 0-1.7-1L14.5 3h-5L9 6.1a7 7 0 0 0-1.7 1l-2.3-1-2 3.4L5 11a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 1.7 1l.5 3.1h5l.5-3.1a7 7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5a7 7 0 0 0 .1-1z"/></>,
  chat: <path d="M4 4h16v12H9l-5 4z"/>,
  case: <><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 12h7M9 16h7"/></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
};

const label: Record<Section, string> = { help: N_("Pomoc"), home: N_("Pulpit"), cases: N_("Sprawy"), calendar: N_("Kalendarz"), invoices: N_("Faktury"), firm: N_("Biblioteka"), search: N_("Szukaj"), settings: N_("Ustawienia"), chat: N_("Rozmowy") };
function sectionFor(tab: DesktopNavigationTab): Section {
  if (tab === "chat" || tab === "case" || tab === "cases") return "cases";
  return tab;
}
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export default function DesktopNavigation({ activeTab, onNavigate, individual, context, settingsContext, sectionContext, onInvoiceSettings, onNewConversation, navigationBusy, admin, adminActive, onOpenAdmin, onOpenSettings, adminContext, accountName, caseSearch, onCaseSearchChange, account, status, pendingDocuments = 0 }: DesktopNavigationProps) {
  const [expanded, setExpanded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [availableAnchors, setAvailableAnchors] = useState<string[]>([]);
  useEffect(() => {
    const ids = activeTab === "calendar" ? ["calendar-month", "calendar-agenda"] : activeTab === "invoices" ? ["invoice-register", "invoice-templates"] : [];
    if (ids.length === 0) { setAvailableAnchors([]); return; }
    const main = document.querySelector(".chat-main");
    if (!main) return;
    const update = () => setAvailableAnchors((previous) => {
      const next = ids.filter((id) => Boolean(document.getElementById(id)));
      return previous.length === next.length && previous.every((id, index) => id === next[index]) ? previous : next;
    });
    update();
    const observer = new MutationObserver(update);
    observer.observe(main, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [activeTab]);
  const section: Section = individual ? (activeTab === "settings" || activeTab === "help" ? activeTab : "chat") : sectionFor(activeTab);
  const sections: Section[] = individual ? ["chat"] : ["home", "calendar", "invoices", "firm", "search"];
  const railActive: Section = !individual && section === "cases" ? "home" : section;
  const initials = accountName?.trim().split(/\s+/u).filter(Boolean).slice(0, 2).map((word) => Array.from(word)[0]).join("").toLocaleUpperCase();
  const destinations: Record<Section, DesktopNavigationTab> = { help: "help", home: "home", cases: "cases", calendar: "calendar", invoices: "invoices", firm: "firm", search: "search", settings: "settings", chat: "chat" };
  const links: Partial<Record<Section, Array<[DesktopNavigationTab, string, keyof typeof paths]>>> = {
    home: [["home", N_("Pulpit"), "home"], ["cases", N_("Lista spraw"), "cases"]],
    cases: [["cases", N_("Lista spraw"), "cases"], ["chat", N_("Rozmowa"), "chat"], ["case", N_("Akta i dokumenty"), "case"]],
    search: [["search", N_("Wyszukiwanie"), "search"]],

  };
  return <aside className="lex-desktop-nav" aria-label={t("Sekcje aplikacji")}>
    <nav className="lex-desktop-nav-rail" aria-label={t("Sekcje aplikacji")}>
      <div className="lex-desktop-nav-mark" role="img" aria-label="Lex Machina"><Icon name="brand" /></div>
      <div className="lex-desktop-nav-rail-items">
        {sections.map((item) => <Button variant="custom" key={item} type="button" className={railActive === item ? "is-active" : ""} aria-current={railActive === item ? "page" : undefined} onClick={() => { onNavigate(destinations[item]); setExpanded(false); }} title={t(item === "home" ? N_("Dom") : label[item])} aria-label={t(item === "home" ? N_("Dom") : label[item])}><Icon name={item}/><span>{t(item === "home" ? N_("Dom") : label[item])}</span></Button>)}
      </div>
      <div className="lex-desktop-nav-rail-bottom">
        <Button variant="ghost" id="workspace-help-trigger" className={section === "help" ? "is-active" : ""} aria-current={section === "help" ? "page" : undefined} title={t(label.help)} aria-label={t(label.help)} onClick={() => { onNavigate("help"); setExpanded(false); }}><Icon name="help"/><span>{t(label.help)}</span></Button>
        {admin && onOpenAdmin && <Button variant="custom" type="button" className={adminActive ? "is-active" : ""} aria-current={adminActive ? "page" : undefined} onClick={() => { onOpenAdmin(); setExpanded(false); }} title={t("Administracja")} aria-label={t("Administracja")}><Icon name="admin"/><span>{t("Admin")}</span></Button>}
        <Button variant="custom" type="button" className={section === "settings" && !adminActive ? "is-active" : ""} aria-current={section === "settings" && !adminActive ? "page" : undefined} onClick={() => { if (onOpenSettings) onOpenSettings(); else onNavigate("settings"); setExpanded(false); }} title={t(label.settings)} aria-label={t(label.settings)}><Icon name="settings"/><span>{t(label.settings)}</span></Button>
        {account && <Disclosure className="lex-desktop-nav-account"><DisclosureSummary variant="plain" aria-label={accountName ? t("Konto {value}", { value: accountName }) : t("Moje konto")} title={t("Moje konto")}>{initials || <Icon name="account" />}</DisclosureSummary><div className="lex-desktop-nav-account-popover">{account}</div></Disclosure>}
      </div>
    </nav>
    {section !== "help" && <Button variant="custom" type="button" className="lex-desktop-nav-toggle" aria-expanded={expanded} aria-controls="workspace-context" onClick={() => setExpanded(!expanded)}>{t(label[section])} <span aria-hidden="true">{expanded ? "↑" : "↓"}</span></Button>}
    {section !== "help" && <div id="workspace-context" className={expanded ? "lex-desktop-nav-context is-expanded" : "lex-desktop-nav-context"}>
      <header><strong>{adminActive ? t("Administracja") : section === "home" || section === "cases" ? "Lex Machina" : t(label[section])}</strong>{!individual && (section === "home" || section === "cases") && onCaseSearchChange && <Button variant="custom" type="button" className="lex-desktop-nav-search-toggle" aria-label={t("Szukaj sprawy")} aria-expanded={searchOpen} aria-controls="lex-sidebar-case-search" onClick={() => { if (searchOpen) onCaseSearchChange(""); setSearchOpen(!searchOpen); }}><Icon name="search"/></Button>}</header>
      <div className="lex-desktop-nav-content">
        {!individual && (section === "home" || section === "cases") && searchOpen && onCaseSearchChange && <TextInput id="lex-sidebar-case-search" className="lex-desktop-nav-search" type="search" autoFocus value={caseSearch ?? ""} onChange={(event) => onCaseSearchChange(event.target.value)} placeholder={t("Szukaj sprawy…")} aria-label={t("Szukaj sprawy")} />}
        {!individual && (section === "home" || section === "cases") && onNewConversation && <Button variant="custom" type="button" className="lex-desktop-nav-new" disabled={navigationBusy} onClick={() => { onNewConversation(); setExpanded(false); }}><Icon name="plus"/><span>{t("Nowa rozmowa")}</span></Button>}
        {links[section]?.map(([tab, text, icon]) => <Button variant="custom" type="button" key={tab} className={activeTab === tab ? "lex-desktop-nav-link is-active" : "lex-desktop-nav-link"} aria-current={activeTab === tab ? "page" : undefined} onClick={() => { onNavigate(tab); setExpanded(false); }}><Icon name={icon}/><span>{t(text)}</span>{tab === "case" && pendingDocuments > 0 ? <span className="lex-desktop-nav-badge" title={t("Pliki czekające na odczyt lub zapis (nie dokumenty sprawy)")}>{pendingDocuments}</span> : null}</Button>)}
        {section === "calendar" && ([
          ["calendar-month", N_("Kalendarz")], ["calendar-agenda", N_("Nadchodzące terminy")]
        ] as const).filter(([id]) => availableAnchors.includes(id)).map(([id, text]) => <a key={id} className="lex-desktop-nav-link" href={`#${id}`} onClick={() => setExpanded(false)}><Icon name="calendar"/><span>{t(text)}</span></a>)}
        {section === "invoices" && ([
          ["invoice-register", N_("Faktury")], ["invoice-templates", N_("Wzory faktur")]
        ] as const).filter(([id]) => availableAnchors.includes(id)).map(([id, text]) => <a key={id} className="lex-desktop-nav-link" href={`#${id}`} onClick={() => setExpanded(false)}><Icon name="invoices"/><span>{t(text)}</span></a>)}
        {section === "invoices" && availableAnchors.includes("invoice-register") && onInvoiceSettings && <Button variant="custom" type="button" className="lex-desktop-nav-link" onClick={() => { onInvoiceSettings(); setExpanded(false); }}><Icon name="settings"/><span>{t("Ustawienia KSeF")}</span></Button>}
        {sectionContext && <div className="lex-desktop-nav-sections">{sectionContext}</div>}
        {section === "settings" && <div className="lex-desktop-nav-settings" onClick={() => setExpanded(false)}>{adminActive ? adminContext : settingsContext}</div>}
        {(section === "home" || section === "cases" || section === "chat") && <div className="lex-desktop-nav-switcher" onClick={(event) => { if ((event.target as Element).closest(".matter-thread, .conversation-item, .case-switcher-all")) setExpanded(false); }}>{context}</div>}
      </div>
      {status && <footer>{status}</footer>}
    </div>}
  </aside>;
}
