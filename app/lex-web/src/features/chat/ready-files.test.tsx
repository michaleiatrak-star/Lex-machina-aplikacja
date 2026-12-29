import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CaseArtifact } from "../../api.js";
import { ComposerFoldButton } from "./ComposerFold";
import { hasNewFile, ReadyFiles, readyFiles } from "./ReadyFiles";

const file = (artifactId: string, day: number, extra: Partial<CaseArtifact> = {}): CaseArtifact => ({
  artifactId, filename: `${artifactId}.docx`, mediaType: "application/docx", bytes: 10, createdAt: `2026-05-0${day}T10:00:00Z`, sensitivity: "CLEAR_PII", ...extra
});
const card = (artifactId: string, stage?: "DRAFT" | "FINAL") => ({ generatedDocument: { artifactId, filename: "x", format: "docx" as const, tokenized: false, ...(stage ? { stage } : {}) } });

describe("finished files in the side panel", () => {
  const list = [file("szkic", 1), file("symbole", 2, { sensitivity: "PROTECTED" }), file("dane", 3, { sourceArtifactId: "symbole" })];
  it("newest first, the version with the data in place of the one with symbols", () => {
    const shown = readyFiles(list, [card("szkic", "DRAFT"), card("symbole", "FINAL")], true);
    expect(shown.map((item) => [item.artifactId, item.stage, item.inThread])).toEqual([["dane", "FINAL", false], ["szkic", "DRAFT", true]]);
  });
  it("without access to the data only the version with symbols", () => {
    expect(readyFiles(list, [], false).map((item) => item.artifactId)).toEqual(["symbole"]);
  });
  it("a new file only within the same case", () => {
    const before = { caseId: "A", ids: new Set(["szkic"]) };
    expect(hasNewFile(before, "A", list)).toBe(true);
    expect(hasNewFile(before, "A", [list[0]!])).toBe(false);
    expect(hasNewFile(before, "B", list)).toBe(false);
    expect(hasNewFile(null, "A", list)).toBe(false);
  });
  it("shows five, the rest on demand; nothing for a case without files", () => {
    const seven = Array.from({ length: 7 }, (_item, index) => ({ ...file(`p${index}`, 1), inThread: false }));
    const html = renderToStaticMarkup(createElement(ReadyFiles, { caseId: "A", files: seven, canReadOriginals: true }));
    expect(html.match(/<li/gu)).toHaveLength(5);
    expect(html).toContain("Gotowe pliki (7)");
    expect(html).toContain("Pokaż wszystkie (7)");
    expect(renderToStaticMarkup(createElement(ReadyFiles, { caseId: "A", files: [], canReadOriginals: true }))).toBe("");
  });
  it("the message box says whether it is folded", () => {
    expect(renderToStaticMarkup(createElement(ComposerFoldButton, { folded: true, onToggle: () => {} }))).toContain('aria-expanded="false"');
  });
});
