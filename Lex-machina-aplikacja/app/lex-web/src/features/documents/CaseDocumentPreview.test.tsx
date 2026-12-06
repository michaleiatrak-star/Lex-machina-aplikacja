import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CaseDocumentPreview, caseDocumentPickerFiles } from "./CaseDocumentPreview";
import type { StoredUploadResponse } from "../../api";

const file: StoredUploadResponse = {
  caseId: "case-a", uploadId: "upload-a", filename: "Umowa <robocza>.txt",
  mediaType: "text/plain", sha256: "digest-a", bytes: 100, storedAt: "", archive: false, extracted: [],
  processing: {
    documentId: "doc-a", complete: true, totalPages: 1, digitalPages: 1, ocrPages: 0,
    blankPages: 0, chunkIndices: [0]
  }
};

const baseProps = {
  caseId: "case-a",
  documentId: "doc-a",
  title: file.filename,
  file,
  caseFiles: [
    file,
    { ...file, uploadId: "upload-b", filename: "Drugi dokument.txt" },
    { ...file, caseId: "case-b", uploadId: "upload-c", filename: "Dokument z innej sprawy.txt" },
    { caseId: "case-a", uploadId: "upload-d", filename: "Bez odczytu.txt",
      mediaType: "text/plain", sha256: "digest-d", bytes: 100, storedAt: "", archive: false, extracted: [] }
  ],
  onSelect: () => {},
  attached: false,
  attachmentNotice: "",
  onBack: () => {},
  onClose: () => {}
};

describe("case document reader", () => {
  it("labels clear text and keeps a distinct route back to the file list", () => {
    const html = renderToStaticMarkup(<CaseDocumentPreview {...baseProps} clearText />);

    expect(html).toContain("Umowa &lt;robocza&gt;.txt");
    expect(html).toContain("Tekst jawny (bez anonimizacji)");
    expect(html).toContain("← Pliki sprawy");
    expect(html).toContain('aria-label="Zamknij dokument"');
    expect(html).toContain('<summary class="lx-disclosure-summary lx-button lx-button--secondary lx-disclosure-control">Dane pliku<svg');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('>Dokument sprawy</span>');
    expect(html).toContain('role="region" aria-label="Treść dokumentu"');
    expect(html).toContain('role="status">Wczytywanie dokumentu…');
    expect(html).not.toContain("Dołącz do wiadomości");
  });

  it("offers the processed documents of this case and preserves the open file while metadata is refreshed", () => {
    expect(caseDocumentPickerFiles(baseProps.caseId, file, baseProps.caseFiles).map((entry) => entry.uploadId))
      .toEqual(["upload-a", "upload-b"]);
    expect(caseDocumentPickerFiles(baseProps.caseId, file, []).map((entry) => entry.uploadId)).toEqual(["upload-a"]);
  });

  it("shows the draft's attachment state and any attachment error", () => {
    const html = renderToStaticMarkup(
      <CaseDocumentPreview
        {...baseProps}
        clearText={false}
        attached
        attachmentNotice="Limit dokumentów"
        onAttach={() => {}}
      />
    );

    expect(html).toContain("Wersja zanonimizowana");
    expect(html).toMatch(/<button[^>]*aria-pressed="true"[^>]*>Odłącz od wiadomości<\/button>/u);
    expect(html).toContain('role="status">Limit dokumentów');
  });
});
