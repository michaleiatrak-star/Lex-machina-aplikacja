import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeDashboard } from "./HomeDashboard.js";

const user = { userId: "u1", loginName: "jan", displayName: "Jan", appRole: "ADMIN" } as never;
const item = (caseId: string, displayName: string, role: string) =>
  ({ caseId, displayName, role, caseKind: "MATTER", createdAt: "2026-11-04T10:00:00.000Z", updatedAt: "2026-11-04T11:00:00.000Z", archivedAt: null }) as never;
const props = {
  user,
  cases: [item("c1", "Najem lokalu", "OWNER"), item("c2", "Spadek", "VIEWER")],
  modelLabel: "",
  modelStatus: "",
  refreshToken: 0,
  conversationDraft: { task: "", caseId: "", topic: "" },
  onConversationDraftChange: () => undefined,
  onStartConversation: () => undefined,
  navigationBusy: false,
  onOpenCase: () => undefined,
  onOpenCalendar: () => undefined,
  onOpenFirm: () => undefined,
  onOpenModels: () => undefined,
  onNewCase: () => undefined
};

describe("Start: sprawy od najnowszych", () => {
  it("pokazuje wybór modelu tylko gdy wywołujący udostępnia tryb dewelopera", () => {
    const regular = renderToStaticMarkup(
      <HomeDashboard {...props} modelLabel="Model testowy" onOpenModels={undefined} onOpenSearchSettings={() => undefined} />
    );
    expect(regular).not.toContain("Model testowy");
    expect(regular).not.toContain("Zmień model");
    expect(regular).toContain("Ustawienia wyszukiwania");
    const developer = renderToStaticMarkup(<HomeDashboard {...props} modelLabel="Model testowy" />);
    expect(developer).toContain("Model testowy");
    expect(developer).toContain("Zmień model");
  });

  it("właściciel sprawy zmienia jej nazwę z karty startowej; inne role nie", () => {
    const html = renderToStaticMarkup(<HomeDashboard {...props} onRenameCase={async () => undefined} />);
    expect(html).toContain('aria-label="Zmień nazwę sprawy Najem lokalu"');
    expect(html).not.toContain("Zmień nazwę sprawy Spadek");
  });

  it("bez obsługi zmiany nazwy - bez przycisku", () => {
    expect(renderToStaticMarkup(<HomeDashboard {...props} />)).not.toContain("Zmień nazwę sprawy");
  });

  it("wymaga istniejącej sprawy albo tematu nowej przed przekazaniem szkicu", () => {
    const render = (caseId: string, topic: string) => renderToStaticMarkup(
      <HomeDashboard {...props} conversationDraft={{ task: "Zadanie testowe.", caseId, topic }} />
    );
    expect(render("", "")).toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>Rozpocznij rozmowę<\/button>/);
    expect(render("c2", "")).toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>Rozpocznij rozmowę<\/button>/);
    expect(render("c1", "")).not.toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>Rozpocznij rozmowę<\/button>/);
  });

  it("pokazuje szkic i temat nowej sprawy, a na liście docelowej tylko sprawy z prawem zapisu", () => {
    const html = renderToStaticMarkup(
      <HomeDashboard {...props} conversationDraft={{ task: "Przeanalizuj warunki.", caseId: "", topic: "Rozliczenie robót" }} />
    );
    expect(html).toContain("Przeanalizuj warunki.");
    expect(html).toContain('<details class="lex-home-composer-context lx-disclosure"><summary class="lx-disclosure-summary lx-button lx-button--secondary lx-disclosure-control">Rozliczenie robót<svg');
    expect(html).toContain('aria-label="Szukaj sprawy"');
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Rozpocznij rozmowę<\/button>/);
    expect(html).toContain('value="Rozliczenie robót"');
    expect(html).toContain('<option value="c1">Najem lokalu</option>');
    expect(html).not.toContain('<option value="c2">Spadek</option>');
  });

});
