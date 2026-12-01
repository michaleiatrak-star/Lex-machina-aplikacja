import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  LibraryDocumentsPanel,
  libraryItemPick,
} from "./LibraryDocumentsPanel";
import type { AuthenticatedUser, CaseFilesResponse } from "../../api";
import type { WorkspaceItem } from "../../app/services/workspace-client";

const item: WorkspaceItem = {
  kind: "UPLOAD",
  itemId: "firm-upload",
  filename: "Realny dokument.pdf",
  mediaType: "application/pdf",
  bytes: 12,
  createdAt: "2026-11-22",
  archive: false,
};
const files: CaseFilesResponse = {
  caseId: "firm-workspace",
  uploads: [
    {
      caseId: "firm-workspace",
      uploadId: "firm-upload",
      filename: item.filename,
      mediaType: item.mediaType,
      sha256: "test",
      bytes: 12,
      storedAt: item.createdAt,
      archive: false,
      extracted: [],
      processing: {
        documentId: "firm-processed-document",
        complete: true,
        totalPages: 2,
        digitalPages: 2,
        ocrPages: 0,
        blankPages: 0,
        chunkIndices: [0, 1],
      },
    },
  ],
};

describe("firm library documents", () => {
  it("uses the processed document id and chunks from the firm's upload", () => {
    expect(libraryItemPick(item, files)).toEqual({
      kind: "document",
      documentId: "firm-processed-document",
      chunkIndices: [0, 1],
    });
    expect(
      libraryItemPick({ ...item, itemId: "different-upload" }, files),
    ).toBeNull();
    expect(
      libraryItemPick(item, { caseId: files.caseId, uploads: [] }),
    ).toBeNull();
  });
  it("only offers approved protected uploads without access to originals", () => {
    expect(libraryItemPick(item, files, false)).toBeNull();
    const upload = files.uploads[0]!;
    expect(libraryItemPick(item, {
      ...files,
      uploads: [{ ...upload, processing: { ...upload.processing!, shareableMaskedText: true } }],
    }, false)).toMatchObject({ kind: "document", shareableMaskedText: true });
    expect(libraryItemPick({ ...item, kind: "TEMPLATE" }, files, false)).toMatchObject({ kind: "template" });
  });

  it("keeps templates distinct from document attachments", () => {
    expect(
      libraryItemPick(
        { ...item, kind: "TEMPLATE", itemId: "firm-template" },
        files,
      ),
    ).toEqual({ kind: "template", templateId: "firm-template" });
    expect(libraryItemPick({ ...item, kind: "ARTIFACT" }, files)).toBeNull();
  });
  it("shows an honest empty flow without sample documents", () => {
    const user = { appRole: "USER" } as AuthenticatedUser;
    const html = renderToStaticMarkup(
      createElement(LibraryDocumentsPanel, {
        workspace: null,
        user,
        currentCase: undefined,
        onWorkspaceChange: () => {},
        onManage: () => {},
        onUse: () => {},
      }),
    );
    expect(html).toContain("Poproś administratora kancelarii o dostęp.");
    expect(html).toContain("<h1>Dokumenty kancelarii</h1>");
    expect(html).toContain('aria-label="Zakres biblioteki"');
    expect(html).toContain('class="lx-page-title"');
    expect(html).toContain('class="lx-workspace-page library-documents"');
    expect(html).toContain('class="library-documents-body"');
    expect(html).not.toContain('class="lx-panel');
    expect(html).not.toContain("Wzór umowy o poufności");
    expect(html).not.toContain("Realny dokument.pdf");
  });
});
