import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DesktopNavigation from "../../app/DesktopNavigation";

const source = readFileSync(
  new URL("./MatterChatApp.tsx", import.meta.url),
  "utf8"
);

describe("MatterChatApp case documents UI", () => {
  it("keeps case documents in one tab (Akta i dokumenty) without a duplicate Akta tab", () => {
    const navigation = renderToStaticMarkup(createElement(DesktopNavigation, {
      activeTab: "case",
      onNavigate: () => {},
      individual: false,
      context: null,
      brandIcon: "/brand.svg"
    }));
    expect(navigation.match(/<span>Akta i dokumenty<\/span>/gu)).toHaveLength(1);
    expect(navigation).not.toContain("<span>Akta</span>");
    expect(source).not.toContain('["files", "Akta"]');
    expect(source).not.toContain('activeTab === "files"');
    const appTabs = source.match(/type TabId =([\s\S]*?);/u)?.[1];
    expect(appTabs).toContain('| "case"');
    expect(appTabs).not.toContain('| "files"');
  });

  it("renders exactly one case document WorkspaceManager", () => {
    const marker =
      'title={`Dokumenty sprawy — ${selectedCase.displayName || "Sprawa bez nazwy"}`}';
    expect(source.split(marker)).toHaveLength(2);
    expect(source).toContain("canWrite={canWriteCase(selectedCase)}");
  });

  it("keeps the case workspace mounted and offers a return when a background review is ready", () => {
    expect(source).toContain('hidden={activeTab !== "case"}');
    expect(source).toContain("onReadDocument={canReadCaseOriginals || canAnalyzeCase ? openCaseDocument : undefined}");
    expect(source).toContain("onPendingReviewChange={setPendingReviewCaseId}");
    expect(source).toContain('activeTab === "chat" && canReadCaseOriginals && caseId && pendingReviewCaseId === caseId');
  });

  it("keeps upload controls inside the merged Sprawa view", () => {
    expect(source).toContain('<strong>{t("Dokumenty sprawy")}</strong>');
    expect(source).toContain("przeciągnij pliki tutaj");
    expect(source).toContain("onDrop={handleDrop}");
    // "+" next to the message box opens the checklist of case files to send; adding files is inside it.
    expect(source).toContain("Dodaj pliki do sprawy");
    expect(source).toContain('onClick={() => openFilePicker("case")}');
    expect(source).not.toContain("onClick={() => fileInputRef.current?.click()}\n                >\n                  📎 Pliki");
  });
});
