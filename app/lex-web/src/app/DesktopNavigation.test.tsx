import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DesktopNavigation from "./DesktopNavigation";

const render = (activeTab: "home" | "calendar" | "chat" | "settings", individual = false) => renderToStaticMarkup(
  <DesktopNavigation activeTab={activeTab} individual={individual} onNavigate={() => {}} brandIcon="/brand.svg" context={<div>Przełącznik spraw</div>} account={<div>Moje konto</div>} settingsContext={<div>Panel ustawień</div>} />,
);

describe("DesktopNavigation", () => {
  it("exposes the demo rail with search and preserves account actions", () => {
    const html = render("home");
    expect(html).toContain('title="Dom"');
    expect(html).toContain('title="Szukaj"');
    expect(html).toContain('title="Ustawienia"');
    expect(html).toContain('class="lex-desktop-nav-account-popover"');
  });
  it("only exposes administration when available", () => {
    const base = { activeTab: "settings" as const, individual: false, onNavigate: () => {}, brandIcon: "/brand.svg", context: null };
    const user = renderToStaticMarkup(<DesktopNavigation {...base} />);
    const admin = renderToStaticMarkup(<DesktopNavigation {...base} admin adminActive onOpenAdmin={() => {}} adminContext={<span>Użytkownicy</span>} />);
    expect(user).not.toContain('title="Administracja"');
    expect(admin).toContain('title="Administracja"');
    expect(admin).toContain('Użytkownicy');
  });
  it("shows the case switcher and case list shortcut on the dashboard", () => {
    const html = render("home");
    expect(html).toContain("Przełącznik spraw");
    expect(html).toContain("Lista spraw");
    expect(html).toContain("Moje konto");
  });
  it("does not show unrelated dashboard links in standalone sections", () => {
    const html = render("calendar");
    expect(html).not.toContain("Lista spraw");
    expect(html).toContain("Moje konto");
    expect(html).not.toContain("Przełącznik spraw");
  });
  it("places the actual settings navigation in its context", () => {
    const html = render("settings");
    expect(html).toContain("Panel ustawień");
    expect(html).not.toContain("Przełącznik spraw");
  });
  it("limits individual navigation and exposes one collapsible context", () => {
    const html = render("chat", true);
    expect(html).toContain("Przełącznik spraw");
    expect(html).not.toContain("Lista spraw");
    expect(html.match(/id="workspace-context"/g)).toHaveLength(1);
    expect(html).toContain('aria-expanded="false"');
  });
});
