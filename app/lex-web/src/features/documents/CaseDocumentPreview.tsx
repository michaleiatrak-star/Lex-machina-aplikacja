import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { PageHeader } from "../../ui/layout/PageHeader";
import { Button } from "../../ui/primitives/controls";
import { useEffect, useId, useRef, useState } from "react";
import { getAnonymizedVersion, getProtectedDocumentText, type AnonymizedVersion, type StoredUploadResponse } from "../../api";
import { t } from "../../i18n";
import "./case-document-preview.css";

export function caseDocumentPickerFiles(caseId: string, file: StoredUploadResponse, caseFiles: readonly StoredUploadResponse[]) {
  const available = caseFiles.filter((entry) => entry.caseId === caseId && entry.processing);
  return available.some((entry) => entry.uploadId === file.uploadId) ? available : [file, ...available];
}

export function CaseDocumentPreview({
  caseId,
  documentId,
  title,
  file,
  caseFiles,
  onSelect,
  clearText,
  protectedOnly = false,
  onBack,
  onClose,
  onAttach,
  attached,
  attachmentNotice
}: {
  caseId: string;
  documentId: string;
  title: string;
  file: StoredUploadResponse;
  caseFiles: readonly StoredUploadResponse[];
  onSelect: (file: StoredUploadResponse) => void;
  clearText: boolean;
  protectedOnly?: boolean;
  onBack: () => void;
  onClose: () => void;
  onAttach?: () => void;
  attached: boolean;
  attachmentNotice: string;
}) {
  const [version, setVersion] = useState<AnonymizedVersion | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const titleId = useId();
  const reader = useRef<HTMLElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const openedVersion = version?.documentId === documentId ? version : null;
  const files = caseDocumentPickerFiles(caseId, file, caseFiles).filter(
    (entry) => !protectedOnly || entry.processing?.shareableMaskedText === true
  );
  const protectionLabel = clearText ? t("Tekst jawny (bez anonimizacji)") : t("Wersja zanonimizowana");

  useEffect(() => {
    reader.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setVersion(null);
    setError("");
    scrollArea.current?.scrollTo({ top: 0 });
    (protectedOnly ? getProtectedDocumentText : getAnonymizedVersion)(caseId, documentId)
      .then((loaded) => {
        if (!cancelled) setVersion(loaded);
      })
      .catch((failure) => {
        if (!cancelled) setError(failure instanceof Error ? failure.message : String(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, documentId, file.uploadId, attempt, protectedOnly]);

  return (
    <section
      ref={reader}
      className="case-document-preview"
      aria-labelledby={titleId}
      tabIndex={-1}
    >
      <PageHeader
        as="h2"
        variant="plain"
        className="case-document-reader-header"
        title={title}
        headingClassName="sr-only"
        titleId={titleId}
      >
        <ChoiceSelect
          label={t("Dokument sprawy")}
           hideLabel
           className="case-document-picker"
           value={file.uploadId}
           options={files.map((entry) => ({ value: entry.uploadId, label: entry.filename }))}
           onValueChange={(value) => {
             const next = files.find((entry) => entry.uploadId === value);
             if (next) {
               setVersion(null);
               setError("");
               onSelect(next);
             }
           }}
        />
        <Disclosure className="case-document-file-details">
          <DisclosureSummary>{t("Dane pliku")}</DisclosureSummary>
          <div className="case-document-file-details-body">
            <strong>{title}</strong>
            <span>{file.mediaType} · {file.bytes.toLocaleString()} B</span>
            {openedVersion ? <span>{t("Strony")}: {openedVersion.totalPages}</span> : null}
          </div>
        </Disclosure>
        <Button variant="ghost" type="button" aria-label={t("Zamknij dokument")} title={t("Zamknij")} onClick={onClose}>×</Button>
      </PageHeader>
      <div ref={scrollArea} className="case-document-reader-scroll" tabIndex={0} role="region" aria-label={t("Treść dokumentu")}>
        {error ? (
          <>
            <p className="chat-inline-error" role="alert">{t("Nie udało się wczytać dokumentu:")} {error}</p>
            <Button variant="secondary" type="button" onClick={() => setAttempt((current) => current + 1)}>
              {t("Spróbuj ponownie")}
            </Button>
          </>
        ) : !openedVersion ? (
          <p role="status">{t("Wczytywanie dokumentu…")}</p>
        ) : openedVersion.chunks.length > 0 ? (
          <div className="case-document-preview-body">
            {openedVersion.chunks.map((chunk) => (
              <article key={chunk.index}>
                <small>
                  {t("Strona")} {chunk.pageStart}
                  {chunk.pageEnd !== chunk.pageStart ? `–${chunk.pageEnd}` : ""}
                </small>
                <p>{chunk.text.replace(/^\s*\[STRONA \d+[^\]\n]*\]\s*/u, "")}</p>
              </article>
            ))}
          </div>
        ) : (
          <p>{t("Dokument nie zawiera odczytanego tekstu.")}</p>
        )}
      </div>
      <footer className="case-document-reader-footer">
        {attachmentNotice ? <p className="chat-inline-error" role="status">{attachmentNotice}</p> : null}
        <span>{t("Odczytany tekst")} · {protectionLabel}</span>
        <div className="case-document-reader-navigation">
          <Button variant="link" type="button" onClick={onBack}>
            {t("← Pliki sprawy")}
          </Button>
          {onAttach ? (
            <Button variant="secondary" type="button" aria-pressed={attached} onClick={onAttach}>
              {attached ? t("Odłącz od wiadomości") : t("Dołącz do wiadomości")}
            </Button>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
