import { DocumentComponentsPanel } from "../settings/DocumentComponentsPanel.js";
import { isDesktopShell } from "../../api.js";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Checkbox, TextInput, NativeInput, Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import {
  useEffect,
  useRef,
  useState
} from "react";
import {
  ApiError,
  correctDocument,
  detectDocument,
  editDocumentPage,
  finalizeDocument,
  keepAllDirectives,
  reviewDocument,
  uploadCaseFile,
  type DocumentAttachmentSelection,
  type DocumentIngestionResponse,
  type DocumentReviewResponse,
  type PagePrivacyDirective,
  type ProcessingProgress,
  type StoredUploadResponse
} from "../../api.js";
import { progressLabel, progressPercent, trackProgress } from "../chat/processing-progress.js";
import { documentFailure, type DocumentFailure } from "../documents/document-errors.js";
import type { DocumentDropOutcome } from "../documents/document-drop-queue.js";
import { PrivacyPreview } from "./PrivacyPreview.js";
import { guideSignal } from "../help/guide-catalog";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { keepOpenReview, replaceOcrLine } from "../documents/ocr-line-fix.js";

/**
 * Whether a read file needs the preview: personal or health data found, a doubtful OCR line,
 * or a recognizer down during detection. Without any, "Przetwórz" confirms it at once
 * (nothing to decide; the test of 500 cases counted 3 clicks per such file).
 */
export function needsPrivacyReview(review: Pick<DocumentReviewResponse, "suggestions" | "healthData" | "recognizerWarnings" | "pages">): boolean {
  return (
    review.suggestions.length > 0 ||
    (review.healthData?.length ?? 0) > 0 ||
    (review.recognizerWarnings?.length ?? 0) > 0 ||
    review.pages.some((page) => (page.review?.length ?? 0) > 0)
  );
}

export type PrivacyDecisionMode =
  | "AUTO_PSEUDONYMIZE"
  | "MANUAL"
  | "KEEP_CLEAR";

export type DocumentPrivacyDraft = {
  file: File;
  fileName: string;
  review: DocumentReviewResponse;
  directives: PagePrivacyDirective[];
  privacyMode: PrivacyDecisionMode;
};

export type DocumentProcessingEvent = {
  fileName: string;
  stage:
    | "ANALYZING"
    | "OCR_COMPLETE"
    | "PRIVACY_REQUIRED"
    | "PRIVACY_STAGED"
    | "FINALIZED"
    | "ARCHIVE_STORED";
  documentId?: string;
  totalPages?: number;
  ocrPages?: number;
  suggestions?: number;
  privacyMode?: PrivacyDecisionMode;
};


type FinalizedBatchItem = {
  fileName: string;
  result: DocumentIngestionResponse;
  selectedChunkIndices: number[];
};

function rangesOverlap(
  a: { start: number; end: number },
  b: { start: number; end: number }
): boolean {
  return a.start < b.end && a.end > b.start;
}

function sourceText(
  review: DocumentReviewResponse,
  range: { page: number; start: number; end: number }
): string {
  const text = review.pages.find(
    (item) => item.page === range.page
  )?.text ?? "";
  return text.slice(range.start, range.end);
}

function decisionModeLabel(mode: PrivacyDecisionMode): string {
  if (mode === "AUTO_PSEUDONYMIZE") {
    return "Automatyczna anonimizacja / pseudonimizacja";
  }
  if (mode === "KEEP_CLEAR") {
    return "Bez anonimizacji (tekst jawny)";
  }
  return t("Wykrywanie automatyczne + Twoje decyzje w podglądzie");
}

function decisionLabel(directive: PagePrivacyDirective): string {
  if (directive.action === "KEEP") {
    return "POZOSTAW JAWNE";
  }
  if (directive.action === "LABEL") {
    return `ETYKIETA${directive.label ? `: ${directive.label}` : ""}`;
  }
  return `PSEUDONIMIZUJ${directive.kind ? ` · ${directive.kind}` : ""}${
    directive.label ? ` · ${directive.label}` : ""
  }`;
}

function finalDecisionForSuggestion(
  draft: DocumentPrivacyDraft,
  suggestion: DocumentReviewResponse["suggestions"][number]
): string {
  const override = draft.directives.find(
    (directive) =>
      directive.page === suggestion.page &&
      rangesOverlap(directive, suggestion)
  );
  if (override) {
    return decisionLabel(override);
  }
  return `PSEUDONIMIZUJ AUTOMATYCZNIE · ${suggestionKind(suggestion)}`;
}

// A firm's name is masked with a PERSON token (declined as a name) but shown as a firm.
export function suggestionKind(suggestion: { kind: string; firm?: "REGISTRY" | "TEXT" }): string {
  return suggestion.firm ? "FIRMA" : suggestion.kind;
}

export function DocumentPrivacyPanel({
  caseId,
  canInstallDocumentComponents = false,
  incomingFile,
  queuedFiles,
  onIncomingFileConsumed,
  onAttachmentSelectionChange,
  onCaseFilesChange,
  onProcessingEvent,
  processingOptionsFor,
  onFilesChosen
}: {
  caseId: string;
  canInstallDocumentComponents?: boolean;
  incomingFile?: File | null;
  // The whole queue (incomingFile first): read before the first preview.
  queuedFiles?: File[];
  // Per-file processing chosen before upload (AI personal-data check, AI OCR fix).
  processingOptionsFor?: (file: File) => { localAi?: boolean; ocrFix?: boolean } | undefined;
  onIncomingFileConsumed?: (outcome: DocumentDropOutcome) => void;
  onAttachmentSelectionChange?: (
    selection: DocumentAttachmentSelection | null
  ) => void;
  onCaseFilesChange?: () => void;
  onProcessingEvent?: (
    event: DocumentProcessingEvent
  ) => void;
  // Several files chosen at once go to the parent's queue (read one after another).
  onFilesChosen?: (files: File[]) => void;
}) {
  const autoStartedFiles =
    useRef<WeakSet<File>>(new WeakSet());
  const activeFileRef =
    useRef<File | null>(null);
  // The file each preview belongs to: "Zatwierdź plik" stages that file, whatever else
  // started in the meantime (the next file of the queue, a new case).
  const reviewFiles = useRef(new Map<string, File>());
  // Each read gets a number; a read overtaken by a newer one (or by a case change) is dropped.
  const openCall = useRef(0);
  const [activeFileName, setActiveFileName] =
    useState("");
  const [review, setReview] =
    useState<DocumentReviewResponse | null>(
      null
    );
  const [directives, setDirectives] =
    useState<PagePrivacyDirective[]>([]);
  const [loading, setLoading] =
    useState(false);
  // Stage and page of the document being read (OCR, detection, local AI).
  const [progress, setProgress] =
    useState<ProcessingProgress | null>(null);
  const [batchFinalizing, setBatchFinalizing] =
    useState(false);
  // Files approved and being saved in the background (the next file is already on screen).
  const [saving, setSaving] = useState<string[]>([]);
  const [saveError, setSaveError] = useState("");
  const [error, setError] = useState("");
  // The file that failed to read: plain message, code for the details, retry or not.
  const [failure, setFailure] = useState<DocumentFailure | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [batchDrafts, setBatchDrafts] =
    useState<DocumentPrivacyDraft[]>([]);
  // Doubtful OCR lines corrected straight in the batch list, by file, page and line.
  const [batchLineFixes, setBatchLineFixes] = useState<Record<string, string>>({});
  const [batchLineSaving, setBatchLineSaving] = useState<string | null>(null);

  /** One doubtful line of a batch file corrected in place: the page text is saved at once. */
  async function saveBatchLineFix(draft: DocumentPrivacyDraft, line: { page: number; line: number; text: string }, key: string): Promise<void> {
    const corrected = (batchLineFixes[key] ?? line.text).trim();
    const pageText = draft.review.pages.find((page) => page.page === line.page)?.text ?? "";
    const next = replaceOcrLine(pageText, line, corrected);
    if (next === null) {
      setError(t("Tej linii nie ma w tekście strony (np. pieczęć): popraw ją w podglądzie pliku przez „Popraw tekst strony”."));
      return;
    }
    setBatchLineSaving(key);
    setError("");
    try {
      const result = await editDocumentPage(caseId, draft.review.documentId, line.page, next);
      setBatchDrafts((current) =>
        current.map((item) =>
          item.review.documentId === draft.review.documentId
            ? {
                ...item,
                review: {
                  ...item.review,
                  pages: item.review.pages.map((page) => (page.page === line.page ? keepOpenReview(page, result.page) : page)),
                  suggestions: [...item.review.suggestions.filter((suggestion) => suggestion.page !== line.page), ...result.suggestions]
                },
                // Offsets of the old text no longer apply on that page.
                directives: item.directives.filter((directive) => directive.page !== line.page)
              }
            : item
        )
      );
      setBatchLineFixes((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)));
    } catch (failure) {
      setError(t("Nie udało się zapisać poprawki linii: {failure}", { failure: failure instanceof Error ? failure.message : String(failure) }));
    } finally {
      setBatchLineSaving(null);
    }
  }
  const [finalizedBatch, setFinalizedBatch] =
    useState<FinalizedBatchItem[]>([]);
  const [archiveUpload, setArchiveUpload] =
    useState<StoredUploadResponse | null>(null);
  // Several files: read (OCR) one after another in the background; the file opened goes on at
  // once (correction, personal data, preview, confirmation) while the runtime pauses the OCR
  // of the rest after the page it reads.
  const prepared =
    useRef(new Map<File, Promise<DocumentReviewResponse>>());
  const preparing =
    useRef<Promise<unknown>>(Promise.resolve());
  // Passwords of protected files, typed by the user: kept in memory for the next read only.
  const passwords = useRef(new Map<File, string>());
  const [password, setPassword] = useState("");

  // Before the effect below: a case change drops what was read for the previous case, and
  // the file at the head of the queue is read again for the new one (it no longer hangs).
  useEffect(() => {
    openCall.current += 1;
    setBatchDrafts([]);
    setFinalizedBatch([]);
    setReview(null);
    setDirectives([]);
    activeFileRef.current = null;
    reviewFiles.current.clear();
    prepared.current.clear();
    autoStartedFiles.current = new WeakSet();
  }, [caseId]);

  useEffect(() => {
    if (!incomingFile) return;
    if (autoStartedFiles.current.has(incomingFile)) return;
    autoStartedFiles.current.add(incomingFile);
    void openFile(incomingFile);
  }, [incomingFile, caseId]);

  const isArchive = (file: File) =>
    file.type === "application/zip" || file.name.toLowerCase().endsWith(".zip");

  /**
   * Reads the files not read yet, one after another: OCR only (in the background), nothing
   * sent to a model. The correction and the personal data of a file run when it is opened.
   */
  function prepare(files: File[]): Map<File, Promise<DocumentReviewResponse>> {
    const fresh = files.filter((file) => !isArchive(file) && !prepared.current.has(file));
    if (fresh.length && caseId) {
      let chain = preparing.current.catch(() => undefined);
      for (const file of fresh) {
        const read = chain.then(() => {
          // Progress shown for the file the user waits for, not for the ones read ahead.
          const tracker = trackProgress(caseId, (next) => {
            if (activeFileRef.current === file) setProgress(next);
          });
          const typed = passwords.current.get(file);
          passwords.current.delete(file);
          return reviewDocument(file, caseId, { detect: false, background: true, ...(typed ? { password: typed } : {}) }, tracker.progressId).finally(() => {
            tracker.stop();
            if (activeFileRef.current === file) setProgress(null);
          });
        });
        prepared.current.set(file, read);
        chain = read.catch(() => undefined);
      }
      preparing.current = chain;
    }
    return prepared.current;
  }

  /** The opened file after its OCR: the vision model's correction when chosen, then personal data. */
  async function finishRead(file: File, read: DocumentReviewResponse): Promise<DocumentReviewResponse> {
    const options = processingOptionsFor?.(file);
    const tracker = trackProgress(caseId, setProgress);
    try {
      if (options?.ocrFix) await correctDocument(caseId, read.documentId, tracker.progressId);
      return await detectDocument(caseId, read.documentId, { localAi: options?.localAi === true }, tracker.progressId);
    } finally {
      tracker.stop();
      setProgress(null);
    }
  }

  // The whole queue is read in the background, one file after another.
  useEffect(() => {
    if (queuedFiles?.length) prepare(queuedFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedFiles, caseId]);

  async function openFile(
    file: File | undefined
  ): Promise<void> {
    if (!file) return;
    const call = ++openCall.current;
    setLoading(true);
    setError("");
    setFailure(null);
    setActiveFileName(file.name);
    activeFileRef.current = file;
    setReview(null);
    setArchiveUpload(null);
    setDirectives([]);
    if (batchDrafts.length === 0) {
      setFinalizedBatch([]);
    }
    onProcessingEvent?.({
      fileName: file.name,
      stage: "ANALYZING"
    });

    try {
      if (!caseId) {
        throw new Error("CASE_STORAGE_NOT_READY");
      }

      if (isArchive(file)) {
        const stored =
          await uploadCaseFile(
            caseId,
            file
          );
        setArchiveUpload(stored);
        activeFileRef.current = null;
        setActiveFileName("");
        onCaseFilesChange?.();
        onProcessingEvent?.({
          fileName: file.name,
          stage: "ARCHIVE_STORED"
        });
        onIncomingFileConsumed?.("STORED");
        return;
      }

      // The next files of the queue are already read; their failures show when they come up.
      // Forgotten either way: a retry reads the file again.
      const read = await prepare([file]).get(file)!.finally(() => prepared.current.delete(file));
      if (call !== openCall.current) return;
      const result = await finishRead(file, read);
      if (call !== openCall.current) return;
      reviewFiles.current.set(result.documentId, file);
      if (!needsPrivacyReview(result)) {
        // Nothing to decide: confirmed with "Przetwórz", no preview and no batch step.
        const item = await finalizeDraft({ file, fileName: file.name || result.documentId, review: result, directives: [], privacyMode: "AUTO_PSEUDONYMIZE" });
        if (call !== openCall.current) return;
        setFinalizedBatch((current) => [...current.filter((next) => next.result.documentId !== item.result.documentId), item]);
        activeFileRef.current = null;
        setActiveFileName("");
        onCaseFilesChange?.();
        onIncomingFileConsumed?.("READY");
        return;
      }
      setReview(result);
      onCaseFilesChange?.();
      const ocrPages = result.pages.filter(
        (item) => item.source === "OCR"
      ).length;
      if (ocrPages > 0) {
        onProcessingEvent?.({
          fileName: file.name,
          stage: "OCR_COMPLETE",
          documentId: result.documentId,
          totalPages: result.totalPages,
          ocrPages
        });
      }
      onProcessingEvent?.({
        fileName: file.name,
        stage: "PRIVACY_REQUIRED",
        documentId: result.documentId,
        totalPages: result.totalPages,
        ocrPages,
        suggestions: result.suggestions.length
      });
    } catch (cause) {
      if (call !== openCall.current) return;
      const failed = documentFailure(cause);
      setFailure(failed);
      setError(failed.message);
    } finally {
      if (call === openCall.current) setLoading(false);
    }
  }

  // Also while the file is being read: a read that hangs must not hold the queue and the message.
  function skipIncoming(): void {
    openCall.current += 1;
    if (incomingFile) prepared.current.delete(incomingFile);
    setLoading(false);
    setProgress(null);
    setReview(null);
    setDirectives([]);
    setArchiveUpload(null);
    activeFileRef.current = null;
    setActiveFileName("");
    setError("");
    setFailure(null);
    onIncomingFileConsumed?.("SKIPPED");
  }

  // Back to one file of the batch: its preview with the decisions made so far.
  function editDraft(
    draft: DocumentPrivacyDraft
  ): void {
    activeFileRef.current = draft.file;
    reviewFiles.current.set(draft.review.documentId, draft.file);
    setActiveFileName(draft.fileName);
    setDirectives(draft.directives);
    setReview(draft.review);
    setError("");
    setArchiveUpload(null);
  }


  // "Zatwierdź plik": the preview of this file closes at once and the next file of the queue
  // opens, so further work (corrections, decisions) always concerns the file on screen. The file
  // is saved in the background; a file that failed to save waits in the batch list for another try.
  async function stageWith(
    review: DocumentReviewResponse,
    decisions: PagePrivacyDirective[],
    mode: PrivacyDecisionMode
  ): Promise<void> {
    const file = reviewFiles.current.get(review.documentId) ?? activeFileRef.current;
    if (!file) {
      // Never a silent click: the preview stays and says what to do.
      setError(t("Nie udało się zatwierdzić: ten podgląd nie jest już powiązany z plikiem. Wybierz plik ponownie."));
      return;
    }
    const draft: DocumentPrivacyDraft = {
      file,
      fileName:
        file.name ||
        activeFileName ||
        review.documentId,
      review,
      directives: decisions,
      privacyMode: mode
    };
    onProcessingEvent?.({
      fileName: draft.fileName,
      stage: "PRIVACY_STAGED",
      documentId: review.documentId,
      totalPages: review.totalPages,
      ocrPages: review.pages.filter(
        (item) => item.source === "OCR"
      ).length,
      suggestions: review.suggestions.length,
      privacyMode: mode
    });
    setError("");
    setSaveError("");
    // Off the screen before anything is awaited: the next file of the queue loads now.
    setReview(null);
    setDirectives([]);
    if (activeFileRef.current === file) {
      activeFileRef.current = null;
      setActiveFileName("");
    }
    reviewFiles.current.delete(review.documentId);
    setSaving((current) => [...current, draft.fileName]);
    onIncomingFileConsumed?.("READY");
    try {
      const item = await finalizeDraft(draft);
      if (mode !== "KEEP_CLEAR") guideSignal("privacy-saved");
      setFinalizedBatch((current) => [...current.filter((next) => next.result.documentId !== item.result.documentId), item]);
      setBatchDrafts((current) => current.filter((next) => next.review.documentId !== review.documentId));
      onCaseFilesChange?.();
    } catch (cause) {
      setBatchDrafts((current) => [...current.filter((next) => next.review.documentId !== review.documentId), draft]);
      setSaveError(t("Nie zatwierdzono {fileName}: {value}. Plik czeka na liście poniżej.", { fileName: draft.fileName, value: cause instanceof Error ? cause.message : "DOCUMENT_PRIVACY_FINALIZATION_FAILED" }));
    } finally {
      setSaving((current) => {
        const at = current.indexOf(draft.fileName);
        return at < 0 ? current : [...current.slice(0, at), ...current.slice(at + 1)];
      });
    }
  }

  async function finalizeDraft(draft: DocumentPrivacyDraft): Promise<FinalizedBatchItem> {
    const result = await finalizeDocument(
      caseId,
      draft.review.documentId,
      draft.directives,
      undefined,
      true
    );
    const selectedChunkIndices = result.chunks
      .slice(0, 32)
      .map((chunk) => chunk.index);
    if (selectedChunkIndices.length > 0) {
      onAttachmentSelectionChange?.({
        caseId,
        documentId: result.documentId,
        chunkIndices: selectedChunkIndices
      });
    }
    onProcessingEvent?.({
      fileName: draft.fileName,
      stage: "FINALIZED",
      documentId: result.documentId,
      totalPages: result.totalPages,
      ocrPages: result.ocrPages,
      suggestions: result.privacy.findings,
      privacyMode: draft.privacyMode
    });
    return {
      fileName: draft.fileName,
      result,
      selectedChunkIndices
    };
  }

  async function finalizeBatch(): Promise<void> {
    if (
      batchFinalizing ||
      batchDrafts.length === 0 ||
      loading
    ) return;
    setBatchFinalizing(true);
    setError("");
    const successful: FinalizedBatchItem[] = [];
    const failed: DocumentPrivacyDraft[] = [];
    const failures: string[] = [];

    for (const draft of batchDrafts) {
      try {
        // The batch preview (detections, local AI hints, doubtful OCR lines) was confirmed.
        successful.push(await finalizeDraft(draft));
      } catch (cause) {
        failed.push(draft);
        failures.push(
          `${draft.fileName}: ${
            cause instanceof Error
              ? cause.message
              : "DOCUMENT_PRIVACY_FINALIZATION_FAILED"
          }`
        );
      }
    }

    if (successful.length > 0 && failed.length === 0) guideSignal("privacy-saved");
    setFinalizedBatch((current) => [
      ...current.filter(
        (item) =>
          !successful.some(
            (next) => next.result.documentId === item.result.documentId
          )
      ),
      ...successful
    ]);
    setBatchDrafts(failed);
    onCaseFilesChange?.();
    if (failures.length > 0) {
      setError(
        t("Nie zatwierdzono {count} plików. {value}", { count: failures.length, value: failures.join(" · ") })
      );
    }
    setBatchFinalizing(false);
  }

  function setChunkSelected(
    documentId: string,
    index: number,
    selected: boolean
  ): void {
    setFinalizedBatch((current) =>
      current.map((item) => {
        if (item.result.documentId !== documentId) {
          return item;
        }
        const next = selected
          ? [...new Set([
              ...item.selectedChunkIndices,
              index
            ])].sort((a, b) => a - b)
          : item.selectedChunkIndices.filter(
              (chunkIndex) => chunkIndex !== index
            );
        if (next.length > 32) {
          setError(
            t("Do jednej sesji można dołączyć maksymalnie 32 fragmenty z jednego dokumentu. Wybierz mniejszy zakres.")
          );
          return item;
        }
        setError("");
        onAttachmentSelectionChange?.(
          next.length > 0
            ? {
                caseId,
                documentId,
                chunkIndices: next
              }
            : null
        );
        return {
          ...item,
          selectedChunkIndices: next
        };
      })
    );
  }

  return (
    <section className="document-workbench">
      <div className="document-workbench-head">
        <div>
          <p className="eyebrow">
            {t("Dokumenty lokalne")}
          </p>
          <h3>
            {t("OCR automatyczny i anonimizacja per plik")}
            <InfoTip>
              {t("Strony skanowane i zdjęcia przechodzą lokalny OCR, PDF z warstwą tekstową go nie potrzebuje. Każdy plik ma własną zaszyfrowaną mapę reidentyfikacji; wskazania AI to tylko podpowiedzi do sprawdzenia w podglądzie.")}
            </InfoTip>
          </h3>
          {activeFileName ? (
            <small>
              {t("Aktualny plik:")} {activeFileName}
            </small>
          ) : null}
        </div>

        <label className="file-button">
          {loading
            ? progress
              ? progressLabel(progress)
              : "Przetwarzanie…"
            : onFilesChosen
              ? t("Wybierz pliki (PDF, DOCX, arkusze, zdjęcia, ZIP)")
              : t("Wybierz plik (PDF, DOCX, arkusz, zdjęcie, ZIP)")}
          <NativeInput
            type="file"
            accept=".eml,.rtf,.doc,application/msword,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac,.weba,.mp4,.m4v,.mov,.webm,.mkv,.avi,audio/*,video/*,.pdf,.docx,.odt,.xlsx,.xlsm,.csv,.tsv,.txt,.md,.zip,application/pdf,application/zip,text/plain,text/markdown,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.oasis.opendocument.text,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel.sheet.macroenabled.12,image/jpeg,image/png,image/webp,image/tiff,image/heic,image/heif,.heic,.heif"
            multiple={Boolean(onFilesChosen)}
            disabled={loading || batchFinalizing || !caseId}
            onChange={(event) => {
              const chosen = Array.from(event.target.files ?? []);
              if (onFilesChosen && chosen.length > 1) {
                event.target.value = "";
                onFilesChosen(chosen);
                return;
              }
              void openFile(
                chosen[0]
              );
              event.currentTarget.value = "";
            }}
          />
        </label>
        {incomingFile && loading ? (
          <Button type="button" onClick={skipIncoming}>{t("Pomiń ten plik")}</Button>
        ) : null}
        {loading && progress ? (
          <div className="workspace-progress" role="status" aria-live="polite">
            <progress max={100} value={progressPercent(progress)} />
            <small>{progressLabel(progress)}</small>
          </div>
        ) : null}
      </div>

      {error && (
        <div className="alert alert-error document-failure" role="alert">
          <span>
            {activeFileName ? <strong>{activeFileName}: </strong> : null}
            {error}
          </span>
          {failure?.components && canInstallDocumentComponents && isDesktopShell() ? <DocumentComponentsPanel /> : null}
          {failure ? (
            <Disclosure className="document-failure-code">
              <DisclosureSummary>{t("Szczegóły techniczne")}</DisclosureSummary>
              <code>{failure.code}</code>
            </Disclosure>
          ) : null}
          {failure?.password && (activeFileRef.current || incomingFile) ? (
            <form
              className="document-failure-actions"
              onSubmit={(event) => {
                event.preventDefault();
                const target = activeFileRef.current ?? incomingFile;
                if (!target || !password) return;
                passwords.current.set(target, password);
                setPassword("");
                void openFile(target);
              }}
            >
              <TextInput
                type="password"
                autoComplete="off"
                aria-label={t("Hasło pliku")}
                placeholder={t("Hasło pliku")}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <Button variant="primary" type="submit" disabled={loading || !password}>
                {t("Otwórz")}
              </Button>
            </form>
          ) : null}
          {failure ? (
            <div className="document-failure-actions">
              {failure.retryable && (activeFileRef.current || incomingFile) ? (
                <Button
                  type="button"
                  disabled={loading}
                  onClick={() => void openFile(activeFileRef.current ?? incomingFile ?? undefined)}
                >
                  {t("Ponów")}
                </Button>
              ) : null}
              <Button
                type="button"
                disabled={loading}
                onClick={() => replaceInputRef.current?.click()}
              >
                {t("Wybierz plik ponownie")}
              </Button>
              <NativeInput
                ref={replaceInputRef}
                type="file"
                hidden
                aria-label={t("Wybierz plik ponownie")}
                onChange={(event) => {
                  const replacement = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (replacement) void openFile(replacement);
                }}
              />
              {incomingFile ? (
                <Button type="button" onClick={skipIncoming}>
                  {t("Pomiń ten plik")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {archiveUpload && (
        <div className="document-finalized">
          <strong>
            {t("Archiwum zapisane i rozpakowane lokalnie")}
          </strong>
          <span>
            {archiveUpload.filename} · {archiveUpload.extracted.length} {t("plików ·")}
            {" "}{archiveUpload.extracted.filter((item) => item.processable).length} {t("możliwych do dalszego przetwarzania")}
          </span>
          {archiveUpload.extracted.length > 0 && (
            <ul>
              {archiveUpload.extracted.slice(0, 20).map((entry) => (
                <li key={entry.relativePath}>
                  {entry.relativePath}
                  {entry.processable ? t(" · obsługiwalny") : " · zapisany tylko lokalnie"}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {saving.length > 0 || saveError ? (
        <p className="field-help" role="status">
          {saving.length > 0 ? t("Zapisywanie w tle: {value}.", { value: saving.join(", ") }) : ""}
          {saveError ? ` ${saveError}` : ""}
        </p>
      ) : null}

      {review ? (
        <PrivacyPreview
          key={review.documentId}
          caseId={caseId}
          review={review}
          fileName={activeFileName || review.documentId}
          keepClear={false}
          initialDirectives={directives}
          confirmLabel="Zatwierdź plik"
          confirmError={error || undefined}
          busy={loading || batchFinalizing}
          onConfirm={(decisions, current) =>
            void stageWith(current, decisions, decisions.length ? "MANUAL" : "AUTO_PSEUDONYMIZE")
          }
          onKeepClear={(current) => {
            if (
              window.confirm(
                t("„{documentId}” bez anonimizacji: do modelu trafi tekst jawny z danymi osobowymi. Kontynuować?", { documentId: activeFileName || current.documentId })
              )
            ) {
              void stageWith(current, keepAllDirectives(current), "KEEP_CLEAR");
            }
          }}
          onCancel={() => {
            setReview(null);
            setDirectives([]);
            activeFileRef.current = null;
            setActiveFileName("");
            onIncomingFileConsumed?.("SKIPPED");
          }}
        />
      ) : null}

      {batchDrafts.length > 0 && !review && !loading ? (
        <div className="privacy-decisions privacy-batch-preview">
          <div className="privacy-decision-head">
            <div>
              <p className="eyebrow">{t("Niezatwierdzone")}</p>
              <h3>
                {t("Pliki do ponownego zatwierdzenia ·")} {batchDrafts.length}
                <InfoTip>
                  {t("Każdy plik jest zapisywany od razu po „Zatwierdź plik”. Tu zostają tylko te, których zapis się nie udał: decyzje z podglądu są zachowane, można je zatwierdzić ponownie.")}
                </InfoTip>
              </h3>
            </div>
            <Button variant="primary"
              type="button"
              disabled={batchFinalizing}
              data-help-target="privacy-retry"
              onClick={() => void finalizeBatch()}
            >
              {batchFinalizing
                ? "Zatwierdzanie…"
                : t("Zatwierdź decyzje dla {count} plików", { count: batchDrafts.length })}
            </Button>
          </div>

          {batchDrafts.map((draft) => {
            const manualOnly = draft.directives.filter(
              (directive) =>
                !draft.review.suggestions.some(
                  (suggestion) =>
                    suggestion.page === directive.page &&
                    rangesOverlap(directive, suggestion)
                )
            );
            return (
              <Disclosure
                key={draft.review.documentId}
                className="privacy-batch-file"
                open
              >
                <DisclosureSummary>
                  <strong>{draft.fileName}</strong>
                  {" · "}{decisionModeLabel(draft.privacyMode)}
                  {" · "}{draft.review.suggestions.length} {t("wykryć")}
                  {" · "}{draft.directives.length} {t("decyzji w podglądzie")}
                </DisclosureSummary>

                {draft.review.pages.some((page) => page.review?.length) ? (
                  <div className="privacy-preview-todo">
                    <strong>{t("Odczyt niepewny - porównaj ze skanem przed zatwierdzeniem")}</strong>
                    <small>{t("Popraw od razu w polu linii (Enter lub „Zapisz” zmienia tekst strony); większe zmiany: podgląd pliku i „Popraw tekst strony”.")}</small>
                    <ul>
                      {draft.review.pages.flatMap((page) =>
                        (page.review ?? []).map((line, index) => {
                          const key = `${draft.review.documentId}:${page.page}:${line.line}:${line.text}`;
                          const value = batchLineFixes[key] ?? line.text;
                          const stamp = line.reason === "STAMP";
                          return (
                            <li key={`${page.page}-${index}`}>
                              <span>s. {page.page} · {stamp ? t("pieczęć · ") : ""}„{line.text}”</span>
                              {stamp ? null : (
                                <span className="privacy-preview-line-fix">
                                  <TextInput
                                    type="text"
                                    lang="pl"
                                    aria-label={`Poprawka linii: ${line.text}`}
                                    value={value}
                                    disabled={batchLineSaving !== null}
                                    onChange={(event) => setBatchLineFixes((current) => ({ ...current, [key]: event.target.value }))}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter") {
                                        event.preventDefault();
                                        void saveBatchLineFix(draft, { page: page.page, line: line.line, text: line.text }, key);
                                      }
                                    }}
                                  />
                                  <Button
                                    type="button"
                                    disabled={batchLineSaving !== null || value.trim() === line.text}
                                    onClick={() => void saveBatchLineFix(draft, { page: page.page, line: line.line, text: line.text }, key)}
                                  >
                                    {batchLineSaving === key ? "Zapisuję…" : t("Zapisz")}
                                  </Button>
                                </span>
                              )}
                            </li>
                          );
                        })
                      )}
                    </ul>
                  </div>
                ) : null}

                <div className="privacy-review-grid">
                  <section className="privacy-document">
                    <h4>{t("Wykryte automatycznie")}</h4>
                    {draft.review.suggestions.length === 0 ? (
                      <p className="field-help">
                        {t("Nie wykryto automatycznych elementów do anonimizacji.")}
                      </p>
                    ) : (
                      <ul>
                        {draft.review.suggestions.map((suggestion, index) => (
                          <li key={`${suggestion.page}-${suggestion.start}-${suggestion.end}-${index}`}>
                            <span>
                              s. {suggestion.page} · {suggestionKind(suggestion)} ·{" "}
                              „{sourceText(draft.review, suggestion)}”
                            </span>
                            <strong>
                              {finalDecisionForSuggestion(draft, suggestion)}
                            </strong>
                            {suggestion.aiNotPerson &&
                            !draft.directives.some(
                              (directive) => directive.page === suggestion.page && rangesOverlap(directive, suggestion)
                            ) ? (
                              <Button
                                type="button"
                                title={t("Lokalne AI uznało, że to nie osoba. Bez kliknięcia zostaje zamaskowane.")}
                                onClick={() =>
                                  setBatchDrafts((current) =>
                                    current.map((item) =>
                                      item.review.documentId === draft.review.documentId
                                        ? {
                                            ...item,
                                            privacyMode: "MANUAL",
                                            directives: [
                                              ...item.directives,
                                              { page: suggestion.page, start: suggestion.start, end: suggestion.end, action: "KEEP" }
                                            ]
                                          }
                                        : item
                                    )
                                  )
                                }
                              >
                                {t("Odkryj · AI:")} {suggestion.aiNotPerson}
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <aside className="privacy-controls">
                    <h4>{t("Moje decyzje w podglądzie")}</h4>
                    {draft.privacyMode !== "MANUAL" || draft.directives.length === 0 ? (
                      <p className="field-help">
                        {draft.privacyMode === "MANUAL"
                          ? t("Brak zmian w podglądzie; wykrycia automatyczne zostaną pseudonimizowane.")
                          : t("Bez zmian w podglądzie.")}
                      </p>
                    ) : (
                      <ul>
                        {draft.directives.map((directive, index) => (
                          <li key={`${directive.page}-${directive.start}-${directive.end}-${index}`}>
                            s. {directive.page} · {decisionLabel(directive)} ·{" "}
                            „{sourceText(draft.review, directive)}”
                          </li>
                        ))}
                      </ul>
                    )}

                    <h4>
                      {t("Końcowa decyzja dla pliku")}
                      <InfoTip>
                        {t("Wykrycia bez ręcznej decyzji są pseudonimizowane. Ręczne KEEP i LABEL wyłączają nakładające się wykrycie, a ręczne PSEUDONYMIZE ma pierwszeństwo.")}
                      </InfoTip>
                    </h4>
                    <p>
                      <strong>{decisionModeLabel(draft.privacyMode)}</strong>
                    </p>
                    {manualOnly.length > 0 ? (
                      <div>
                        <strong>{t("Dodatkowe ręczne elementy poza auto-wykryciami")}</strong>
                        <ul>
                          {manualOnly.map((directive, index) => (
                            <li key={`${directive.page}-${directive.start}-${index}`}>
                              s. {directive.page} · {decisionLabel(directive)} ·{" "}
                              „{sourceText(draft.review, directive)}”
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <Button
                      type="button"
                      disabled={batchFinalizing}
                      onClick={() => editDraft(draft)}
                    >
                      {t("Wróć do podglądu tego pliku")}
                    </Button>
                  </aside>
                </div>
              </Disclosure>
            );
          })}

        </div>
      ) : null}

      {finalizedBatch.length > 0 && (
        <div className="privacy-decisions">
          <div className="privacy-decision-head">
            <div>
              <strong>
                {t("Zatwierdzone dokumenty:")} {finalizedBatch.length}
              </strong>
              <InfoTip>
                {t("Mapy reidentyfikacji są osobne dla każdego pliku, zaszyfrowane lokalnie i nie trafiają do dostawcy modelu.")}
              </InfoTip>
            </div>
          </div>

          {finalizedBatch.map((item) => (
            <Disclosure
              key={item.result.documentId}
              className="attachment-selector"
            >
              <DisclosureSummary>
                <strong>{item.fileName}</strong>
                {" · "}{item.result.totalPages} {t("stron")}
                {" · "}{item.result.ocrPages} OCR
                {" · "}{item.result.privacy.findings} {t("anonimizacji")}
                {" · "}{item.result.chunks.length} {t("fragmentów")}
              </DisclosureSummary>

              <div className="attachment-selector-head">
                <div>
                  <strong>{t("Fragmenty do analizy AI")}</strong>
                  <InfoTip>{t("Po zatwierdzeniu zaznacza się automatycznie do 32 fragmentów; wybór możesz zmienić.")}</InfoTip>
                </div>
                <span>
                  {item.selectedChunkIndices.length}{t("/32 wybranych")}
                </span>
              </div>

              {item.result.chunks.length <= 32 && (
                <div className="attachment-actions">
                  <Button
                    type="button"
                    onClick={() => {
                      const all = item.result.chunks.map(
                        (chunk) => chunk.index
                      );
                      setFinalizedBatch((current) =>
                        current.map((entry) =>
                          entry.result.documentId === item.result.documentId
                            ? {
                                ...entry,
                                selectedChunkIndices: all
                              }
                            : entry
                        )
                      );
                      onAttachmentSelectionChange?.({
                        caseId,
                        documentId: item.result.documentId,
                        chunkIndices: all
                      });
                    }}
                  >
                    {t("Zaznacz wszystkie")}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setFinalizedBatch((current) =>
                        current.map((entry) =>
                          entry.result.documentId === item.result.documentId
                            ? {
                                ...entry,
                                selectedChunkIndices: []
                              }
                            : entry
                        )
                      );
                      onAttachmentSelectionChange?.(null);
                    }}
                  >
                    {t("Wyczyść wybór")}
                  </Button>
                </div>
              )}

              <div className="attachment-chunk-list">
                {item.result.chunks.map((chunk) => (
                  <label
                    key={chunk.index}
                    className="attachment-chunk"
                  >
                    <Checkbox
                      checked={item.selectedChunkIndices.includes(
                        chunk.index
                      )}
                      onChange={(event) =>
                        setChunkSelected(
                          item.result.documentId,
                          chunk.index,
                          event.target.checked
                        )
                      }
                    />
                    <span>
                      {t("Fragment")} {chunk.index} {t("· strony")}{" "}
                      {chunk.pageStart}-{chunk.pageEnd}
                    </span>
                    <small>
                      {chunk.text.length.toLocaleString(
                        "pl-PL"
                      )} {t("znaków")}
                    </small>
                  </label>
                ))}
              </div>

              {item.result.chunks.length > 32 && (
                <p className="field-help">
                  {t("Ponad 32 fragmenty: zaznaczono pierwsze 32, kolejne przeanalizuj osobno.")}
                </p>
              )}

              <p className="field-help">
                {t("Uwaga: fragmenty KEEP pozostają jawne i trafią do dostawcy modelu razem z wybranym fragmentem.")}
              </p>
            </Disclosure>
          ))}
        </div>
      )}
    </section>
  );
}
