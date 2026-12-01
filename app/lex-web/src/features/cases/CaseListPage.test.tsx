import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaseListItem } from "../../api.js";
import { CaseListPage } from "./CaseListPage.js";

function matter(caseId: string, displayName: string, role: CaseListItem["role"]): CaseListItem {
  return {
    caseId, displayName, role, caseKind: "MATTER",
    createdAt: "2026-11-04T10:00:00Z", updatedAt: "2026-11-05T10:00:00Z",
    createdByUserId: "owner", keyVersion: 1, canReidentify: role === "OWNER"
  };
}

function page() {
  return renderToStaticMarkup(
    <CaseListPage
      cases={[matter("mine", "Najem lokalu", "OWNER"), matter("shared", "Spadek", "VIEWER")]}
      currentCaseId="mine"
      navigationBusy={false}
      onOpenCase={() => undefined}
      onNewCase={() => undefined}
      onRenameCase={async () => undefined}
      onArchive={async () => undefined}
      onOwnershipTransferred={async () => undefined}
    />
  );
}

describe("Case list workspace", () => {
  it("groups case identity, status, ownership, sharing and permissions into separate columns", () => {
    const html = page();
    expect(html).toMatch(/<header[^>]*>[\s\S]*?<h1\b[^>]*>Lista spraw<\/h1>[\s\S]*?<\/header>/);
    for (const label of ["Stan", "Właściciel", "Osoby z dostępem", "Uprawnienia"]) {
      expect(html).toContain(`<th scope="col">${label}</th>`);
    }
    expect(html).toContain('<th scope="row" class="case-list-matter">');
    expect(html).toContain('class="case-list-metadata case-list-dates"');
  });

  it("renders each main filter as a shared combobox and keeps access management owner-only", () => {
    const html = page();
    expect(html.split('<details class="case-list-details lx-disclosure"')[0]?.match(/role="combobox"/g)).toHaveLength(3);
    for (const label of ["Stan", "Osoba z dostępem", "Sortuj"]) {
      expect(html).toContain(`class="lx-choice-label">${label}</span>`);
    }
    expect(html).toContain("Aktywne");
    expect(html).toContain("Zmieniona ↓");
    expect(html).toContain('aria-label="Zarządzaj dostępem: Najem lokalu"');
    expect(html).not.toContain('aria-label="Zarządzaj dostępem: Spadek"');
  });
});
