import { guideSignal } from "../help/guide-catalog";
import { DocumentComponentsPanel } from "../settings/DocumentComponentsPanel.js";
import { DataTable } from "../../ui/layout/DataTable";
import { Disclosure, DisclosureSummary } from "../../ui/primitives/Disclosure";
import { Panel } from "../../ui/layout/Panel";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import { PageHeader } from "../../ui/layout/PageHeader";
import "./case-records.css";
import { Button, Checkbox, SelectField, TextInput, NativeInput } from "../../ui/primitives/controls";
import { currentLocale, t, N_ } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { GOOGLE_INTEGRATION_VISIBLE, GoogleImportDialog } from "../settings/GoogleIntegrationPanel.js";
import { MicrosoftImportDialog, useMicrosoftConnected } from "../settings/MicrosoftIntegration.js";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  correctDocument,
  deanonymizeUpload,
  detectDocument,
  finalizeDocument,
  getVisionOcrStatus,
  type DocumentReviewResponse,
  type PagePrivacyDirective,
  getProcessingProgress,
  joinSharedKey,
  keepAllDirectives,
  listCaseArtifacts,
  isDesktopShell,
  newProgressId,
  listCaseFiles,
  processStoredCaseFile,
  searchCaseKnowledge,
  uploadCaseFile,
  type CaseArtifact,
  type CaseKnowledgeHit,
  type ProcessingProgress,
  type StoredUploadResponse,
  type LocalModelsResponse,
  getLocalModels,
} from "../../api.js";
import {
  filterWorkspaceItems,
  type DocumentScopeFilter,
  type DocumentTypeFilter
} from "../library/search-filters.js";
import {
  createWorkspaceFolder,
  deleteWorkspaceFolder,
  setWorkspaceFolderChatDefault,
  setWorkspaceFolderPurpose,
  inheritedFolderPurpose,
  deleteWorkspaceItem,
  getWorkspace,
  moveWorkspaceItem,
  downloadWorkspaceItem,
  openWorkspaceItemInSystem,
  getEditableItem,
  previewWorkspaceItem,
  renderEditable,
  type EditableBlock,
  type EditableDocument,
  type EditableFormat,
  type EditableSheets,
  type WorkspaceFolder,
  type WorkspaceFolderPurpose,
  type WorkspaceItem,
  type WorkspaceResponse
} from "../../app/services/workspace-client.js";
import { downloadBlob } from "../../app/services/download-file.js";
import { PdfPreview } from "../documents/PdfPreview.js";
import { PdfFormPanel } from "../documents/PdfFormPanel.js";
import { TextFileEditor } from "../documents/TextFileEditor.js";
import { DocumentEditor } from "../documents/DocumentEditor.js";
import { SheetEditor } from "../documents/SheetEditor.js";
import { documentFormatFor, layoutNote, sheetFormatFor } from "../documents/office-editing.js";
import { progressLabel, progressPercent } from "../chat/processing-progress.js";
import { OCR_MODELS_INCOMPLETE, privacyConfirmFailure } from "../documents/document-errors.js";
import {
  awaitsChoice,
  clearFinished,
  enqueueFiles,
  isActiveEntry,
  nextApproved,
  nextToRead,
  queueStatusLabel,
  queueSummary,
  removeQueued,
  stopQueued,
  updateEntry,
  type ProcessingQueueEntry
} from "../documents/processing-queue.js";
import { AnonymizedDocumentView } from "../privacy/AnonymizedDocumentView.js";
import { PrivacyPreview, type PrivacyPreviewRequest } from "../privacy/PrivacyPreview.js";
import { ArtifactDeanonymize } from "../documents/ArtifactDeanonymize.js";
import { ArtifactRenameForm } from "../documents/ArtifactRenameForm.js";
import { decodeTextFile } from "../documents/text-editing.js";
import {
  DEFAULT_DOCUMENT_PROCESSING_MODE,
  DOCUMENT_PROCESSING_MODES,
  processingModeKeepsClearText,
  processingModeLabel,
  processingModeOptions,
  processingModeUsesLocalAi,
  processingModeUsesVision,
  type DocumentProcessingMode
} from "../documents/document-processing-mode.js";
import { CASE_FILE_CATEGORIES, caseFileCategory, caseFileCategoryLabel, groupCaseFiles, type CaseFileCategory } from "./case-file-categories.js";

const TEXT_EXTENSIONS = /\.(txt|md|markdown|json|xml|log)$/i;
const DOCUMENT_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text"
]);
const SHEET_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel.sheet.macroenabled.12",
  "text/csv",
  "text/tab-separated-values"
]);

const FOLDER_PURPOSE_LABEL: Record<WorkspaceFolderPurpose, string> = {
  TEMPLATES: N_("wzory"),
  CASE_LAW: N_("orzeczenia"),
  RULES: N_("zasady")
};


// The deanonymize choice "every key of the case": each symbol finds the key that authenticates it.
const ALL_CASE_KEYS = "__all_case_keys__";
export function previewKind(
  mediaType: string,
  filename: string
): "text" | "pdf" | "image" | "document" | "sheet" | "none" {
  const type = mediaType.split(";")[0]!.trim().toLowerCase();
  if (type === "application/pdf" || /\.pdf$/i.test(filename)) return "pdf";
  if (type.startsWith("image/")) return "image";
  if (DOCUMENT_TYPES.has(type) || /\.(docx|odt)$/i.test(filename)) return "document";
  if (SHEET_TYPES.has(type) || /\.(xlsx|xlsm|csv|tsv)$/i.test(filename)) return "sheet";
  if (
    type.startsWith("text/") ||
    type === "application/json" ||
    type === "application/xml" ||
    TEXT_EXTENSIONS.test(filename)
  ) {
    return "text";
  }
  return "none";
}

export function documentProcessingFailureMessage(
  failure: unknown
): string {
  const code = failure instanceof ApiError
    ? failure.code
    : failure instanceof Error ? failure.message : String(failure);
  const reason =
    failure instanceof ApiError
      ? failure.reason ?? ""
      : "";
  if (code === "DOCUMENT_COMPONENTS_REQUIRED") return t("Do odczytu i ochrony danych potrzebne są lokalne składniki. Administrator może je pobrać poniżej, a po instalacji ponów odczyt pliku.");
  if (code.startsWith("DESKTOP_RUNTIME_PROXY_FAILED")) {
    return t("Nie udało się przetworzyć pliku w limicie czasu. Wybierz „Ponów” albo podziel duży dokument na mniejsze części. Kod: {code}", { code: code });
  }
  if (code !== "STORED_FILE_PROCESSING_FAILED") {
    return t("Nie udało się wykonać operacji na pliku. Odśwież listę i spróbuj ponownie. Szczegóły: {code}", { code });
  }
  if (reason === "LOCAL_PRIVACY_MODEL_NOT_READY") {
    return t("Nie udało się przetworzyć dokumentu: tryb „z AI” wymaga uruchomionego modelu lokalnego. Użyj „Uruchom model lokalny” albo wybierz tryb bez AI.");
  }
  if (reason === "LOCAL_PRIVACY_MODEL_FAILED") {
    return t("Nie udało się przetworzyć dokumentu: lokalny model nie odpowiedział podczas sprawdzania pliku. Spróbuj ponownie albo wybierz tryb bez AI.");
  }
  if (reason === "OCR_MODELS_INCOMPLETE") return OCR_MODELS_INCOMPLETE;
  if (reason === "OCR_REQUIRED" || reason === "OCR_ENGINE_MISSING" || reason === "OCR_ENGINE_START_FAILED") {
    return t("Plik wymaga odczytu skanu. Administrator może pobrać składniki poniżej, a po instalacji i ponownym uruchomieniu wybierz „Ponów”. Kod: {code}", { code: reason });
  }
  if (reason.startsWith("OCR_")) {
    return t("Lokalny OCR nie odczytał stron skanu. Wybierz „Ponów” albo dodaj wyraźniejszą kopię. Kod: {code}", { code: reason });
  }
  if (reason.startsWith("DOCUMENT_")) {
    return t("Nie udało się odczytać dokumentu. Sprawdź, czy plik się otwiera. Jeśli jest duży, podziel go na części. Kod: {code}", { code: reason });
  }
  return reason
    ? t("Nie udało się przetworzyć dokumentu. Wybierz „Ponów” albo dodaj plik jeszcze raz. Kod: {code}", { code: reason })
    : t("Nie udało się przetworzyć dokumentu. Wybierz „Ponów” albo dodaj plik jeszcze raz.");
}

function canRunPrivacyPipeline(
  item: WorkspaceItem
): boolean {
  return (
    item.kind === "UPLOAD" &&
    !item.archive &&
    (
      item.mediaType.startsWith("image/") ||
      item.mediaType === "application/pdf" ||
      item.mediaType === "text/plain" ||
      item.mediaType === "text/markdown" ||
      item.mediaType === "text/csv" ||
      item.mediaType === "text/tab-separated-values" ||
      item.mediaType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      item.mediaType ===
        "application/vnd.oasis.opendocument.text" ||
      item.mediaType ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
      item.mediaType ===
        "application/vnd.ms-excel.sheet.macroenabled.12" ||
      // Transcribed (recordings) or read as text (e-mail, RTF) by the runtime as well.
      caseFileCategory(item) === "RECORDING" ||
      item.mediaType === "message/rfc822" ||
      item.mediaType === "application/rtf" ||
      item.mediaType === "application/msword"
    )
  );
}

/** A scan or photo: read (OCR) in the background as soon as it is added. */
function needsOcr(item: WorkspaceItem): boolean {
  return canRunPrivacyPipeline(item) && (item.mediaType.startsWith("image/") || item.mediaType === "application/pdf");
}

/** Short file type for the list ("DOCX", "PDF"); the full media type is in the tooltip. */
function fileTypeLabel(item: { filename: string; mediaType: string }): string {
  const extension = /\.([a-z0-9]{1,6})$/i.exec(item.filename)?.[1];
  if (extension) return extension.toUpperCase();
  const subtype = item.mediaType.split(";")[0]!.split("/")[1] ?? "";
  return subtype.length <= 8 ? subtype.toUpperCase() : "PLIK";
}

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function folderPath(folder: WorkspaceFolder, all: WorkspaceFolder[]): string {
  const names = [folder.name];
  let current = folder;
  const seen = new Set([folder.folderId]);
  while (current.parentId) {
    const parent = all.find((item) => item.folderId === current.parentId);
    if (!parent || seen.has(parent.folderId)) break;
    seen.add(parent.folderId);
    names.unshift(parent.name);
    current = parent;
  }
  return names.join(" / ");
}

// -1: the default of the local models panel; 0: estimated by the models; 2-12: given.
const SPEAKER_CHOICES: ReadonlyArray<{ value: number; label: string }> = [
  { value: -1, label: N_("Rozmówcy: jak w ustawieniach") },
  { value: 0, label: N_("Rozmówcy: automatycznie") },
  ...Array.from({ length: 11 }, (_, index) => ({ value: index + 2, label: t("Rozmówcy: {value}", { value: index + 2 }) }))
];

type PrivacyPreviewQueueItem = {
  item: WorkspaceItem;
  mode: DocumentProcessingMode;
  request: PrivacyPreviewRequest;
};

type WorkspaceManagerProps = {
  caseId: string;
  title: string;
  canWrite: boolean;
  canReidentify: boolean;
  canInstallDocumentComponents?: boolean;
  refreshToken?: number;
  // The chat cards show the same name, so the chat is told about a rename.
  onArtifactRenamed?: (artifactId: string, filename: string) => void;
  onReadDocument?: (file: StoredUploadResponse) => void;
  onPendingReviewChange?: (caseId: string | null) => void;
  compactHeading?: boolean;
};

/** Why the selection offers no processing: no access to originals, a format without processing, or nothing left. */
export function bulkProcessingNote(canWrite: boolean, canProcess: boolean, chosen: number, pending: number, unsupported: number): string {
  if (!canWrite || !chosen || (canProcess && pending)) return "";
  if (!canProcess) return t("Przetwarzanie wymaga dostępu do oryginałów w tej sprawie (nadaje go właściciel sprawy).");
  if (unsupported === chosen) return t("Zaznaczonych plików nie można przetworzyć w tym formacie (przetwarzane są PDF, DOC, DOCX, RTF, ODT, XLSX, EML, nagrania, obrazy i pliki tekstowe).");
  return t("Zaznaczone pliki są już przetworzone albo czekają w kolejce.");
}

export function WorkspaceManager(props: WorkspaceManagerProps) {
  // Discard previews and queues when switching cases or changing access to originals.
  return <CaseWorkspaceManager key={`${props.caseId}:${props.canReidentify}`} {...props} />;
}

function CaseWorkspaceManager({
  caseId,
  title,
  canWrite,
  canReidentify,
  canInstallDocumentComponents = false,
  refreshToken = 0,
  onArtifactRenamed,
  onReadDocument,
  onPendingReviewChange,
  compactHeading = false
}: WorkspaceManagerProps) {
  const canProcess = canWrite && canReidentify;
  const [workspace, setWorkspace] = useState<WorkspaceResponse | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [documentSearch, setDocumentSearch] =
    useState("");
  const [
    documentScope,
    setDocumentScope
  ] =
    useState<DocumentScopeFilter>(
      "ALL_CASE"
    );
  const [
    documentType,
    setDocumentType
  ] =
    useState<DocumentTypeFilter>(
      "ALL"
    );
  const [knowledgeHits, setKnowledgeHits] =
    useState<CaseKnowledgeHit[]>([]);
  const [
    knowledgeSearchBusy,
    setKnowledgeSearchBusy
  ] = useState(false);
  const [
    knowledgeSearchError,
    setKnowledgeSearchError
  ] = useState("");
  const [busy, setBusy] = useState(false);
  // Processing mode chosen per file (OCR only / with AI / anonymization).
  const [modeByItem, setModeByItem] = useState<Record<string, DocumentProcessingMode>>({});
  const modeFor = (item: WorkspaceItem): DocumentProcessingMode =>
    modeByItem[item.itemId] ?? DEFAULT_DOCUMENT_PROCESSING_MODE;
  // People speaking in a recording (0 = estimated by the models), chosen per file like the mode.
  const [speakersByItem, setSpeakersByItem] = useState<Record<string, number>>({});
  const speakersRef = useRef(speakersByItem);
  speakersRef.current = speakersByItem;
  const [collapsedCategories, setCollapsedCategories] = useState<Partial<Record<CaseFileCategory, boolean>>>({});
  const [localRuntime, setLocalRuntime] = useState<LocalModelsResponse["runtime"] | null>(null);
  const [localAiMessage, setLocalAiMessage] = useState("");
  // The processed file waiting for the user's confirmation in its preview; the next ones of
  // "Przetwórz wszystkie" wait in the queue.
  const [privacyPreview, setPrivacyPreview] = useState<PrivacyPreviewQueueItem | null>(null);
  const pendingReviewCaseId = privacyPreview?.request.caseId ?? null;
  useEffect(() => {
    onPendingReviewChange?.(pendingReviewCaseId);
  }, [onPendingReviewChange, pendingReviewCaseId]);
  const queuedPreviews = useRef<PrivacyPreviewQueueItem[]>([]);
  const privacyPreviewRef = useRef<PrivacyPreviewQueueItem | null>(null);
  // Why confirming the open preview failed, shown in the preview itself.
  const [previewError, setPreviewError] = useState("");
  const showPrivacyPreview = (next: PrivacyPreviewQueueItem | null) => {
    setPreviewError("");
    privacyPreviewRef.current = next;
    setPrivacyPreview(next);
  };
  // The queue waits for the preview of the file it corrected before it corrects the next one:
  // the confirmation never waits behind another file's correction or detection.
  const previewClosed = useRef(new Map<string, () => void>());
  const nextPreview = () => {
    const done = privacyPreviewRef.current;
    // A file of the queue leaves its list once its preview is confirmed or skipped.
    if (done) {
      setQueue((current) => current.filter((entry) => !(entry.itemId === done.item.itemId && entry.status === "READY")));
      previewClosed.current.get(done.item.itemId)?.();
    }
    showPrivacyPreview(queuedPreviews.current.shift() ?? null);
  };
  // A file read by the queue while another preview is open waits for its turn.
  const offerPreview = (next: PrivacyPreviewQueueItem) => {
    if (privacyPreviewRef.current) queuedPreviews.current.push(next);
    else showPrivacyPreview(next);
  };
  // Files waiting for OCR and anonymization, processed one at a time in the order added;
  // the panel stays usable and more files can join while it runs.
  const [queue, setQueueState] = useState<ProcessingQueueEntry[]>([]);
  const queueRef = useRef<ProcessingQueueEntry[]>([]);
  const setQueue = (change: (current: ProcessingQueueEntry[]) => ProcessingQueueEntry[]) => {
    queueRef.current = change(queueRef.current);
    setQueueState(queueRef.current);
  };
  const readerRunning = useRef(false);
  const approvedRunning = useRef(false);
  // Files read in the background: their reviews until the user's choice.
  const reviews = useRef(new Map<string, DocumentReviewResponse>());
  const queuedItems = useRef(new Map<string, WorkspaceItem>());
  const caseRef = useRef(caseId);
  const previewRequest = useRef(0);
  useLayoutEffect(() => {
    caseRef.current = caseId;
    return () => {
      caseRef.current = "";
      previewRequest.current += 1;
      for (const close of previewClosed.current.values()) close();
      previewClosed.current.clear();
    };
  }, [caseId]);
  const inQueue = (item: WorkspaceItem) => queue.some((entry) => entry.itemId === item.itemId && isActiveEntry(entry));
  // In the queue and already chosen (or past the choice): no choice of the way shown.
  const decided = (item: WorkspaceItem) =>
    queue.some((entry) => entry.itemId === item.itemId && isActiveEntry(entry) && !awaitsChoice(entry));
  const localAiReady = Boolean(localRuntime?.configured && localRuntime.state === "READY");
  useEffect(() => {
    let cancelled = false;
    getLocalModels()
      .then((models) => {
        if (!cancelled) setLocalRuntime(models.runtime);
      })
      .catch(() => {
        if (!cancelled) setLocalRuntime(null);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // The queue's list is shown while files are being read; after the work it folds to one line.
  const [queueOpen, setQueueOpen] = useState(false);
  // A notice about finished background work leaves after a while (user, 2026-11-20).
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 10_000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [artifacts, setArtifacts] = useState<CaseArtifact[]>([]);
  const [deanonymizing, setDeanonymizing] = useState<string | null>(null);
  const [renamingArtifact, setRenamingArtifact] = useState<string | null>(null);
  const [fileDeanonymize, setFileDeanonymize] = useState<{ itemId: string; documentId: string } | null>(null);
  const [caseFiles, setCaseFiles] =
    useState<StoredUploadResponse[]>([]);
  const [progressByItem, setProgressByItem] =
    useState<Record<string, Pick<ProcessingProgress, "stage" | "done" | "total">>>({});
  const [anonymized, setAnonymized] = useState<{
    item: WorkspaceItem;
    documentId: string;
    tab: "marked" | "text" | "key";
  } | null>(null);
    const [preview, setPreview] = useState<{
    item: WorkspaceItem;
    url?: string;
    pdf?: Blob;
    text?: string;
    encoding?: string;
    page?: number;
    document?: EditableDocument;
    sheet?: EditableSheets;
    supported: boolean;
  } | null>(null);

  async function refresh(): Promise<void> {
    if (!caseId) {
      setWorkspace(null);
      setCaseFiles([]);
      setArtifacts([]);
      return;
    }
    const [next, files] =
      await Promise.all([
        getWorkspace(caseId),
        listCaseFiles(caseId)
      ]);
    setWorkspace(next);
    setCaseFiles(files.uploads);
    setArtifacts(await listCaseArtifacts(caseId).catch(() => []));
    if (
      selectedFolder &&
      !next.folders.some(
        (item) =>
          item.folderId ===
          selectedFolder
      )
    ) {
      setSelectedFolder(null);
    }
  }

  const processedEntries = (workspace?.items ?? [])
    .filter((entry) => entry.kind === "UPLOAD")
    .map((entry) => ({
      filename: entry.filename,
      processing: caseFiles.find((file) => file.uploadId === entry.itemId)?.processing
    }))
    .filter((entry) => entry.processing && entry.processing.anonymized !== false);
  // Keys to deanonymize with: the case's shared key once, then documents that
  // still have their own key.
  const sharedKeyDocument = processedEntries.find((entry) => entry.processing!.sharedKey);
  const processedDocuments = [
    ...(sharedKeyDocument
      ? [{ filename: t("Klucz sprawy (wspólny dla dokumentów)"), documentId: sharedKeyDocument.processing!.documentId }]
      : []),
    ...processedEntries
      .filter((entry) => !entry.processing!.sharedKey)
      .map((entry) => ({ filename: `${entry.filename} (klucz osobny)`, documentId: entry.processing!.documentId }))
  ];
  const ownKeyDocuments = processedEntries.filter((entry) => !entry.processing!.sharedKey);

  async function joinAllKeys(): Promise<void> {
    await run(async () => {
      let remapped = 0;
      for (const entry of ownKeyDocuments) {
        remapped += (await joinSharedKey(caseId, entry.processing!.documentId)).remapped;
      }
      setNotice(
        t("Połączono klucze {count} dokumentów w klucz sprawy (przenumerowane symbole: {remapped}). ", { count: ownKeyDocuments.length, remapped: remapped }) +
          t("Ta sama osoba ma teraz jeden symbol we wszystkich dokumentach sprawy.")
      );
    });
  }

  // One key per case (user 2026-12-15): documents anonymized before the case key are joined to
  // it on their own; their former keys still deanonymize letters written with old symbols.
  const autoJoined = useRef(new Set<string>());
  useEffect(() => {
    if (!canProcess || ownKeyDocuments.length === 0 || autoJoined.current.has(caseId)) return;
    autoJoined.current.add(caseId);
    void joinAllKeys();
  }, [caseId, canProcess, ownKeyDocuments.length]);

  function processingFor(
    item: WorkspaceItem
  ): StoredUploadResponse["processing"] | undefined {
    return caseFiles.find(
      (file) =>
        file.uploadId ===
        item.itemId
    )?.processing;
  }

  // Added PDFs and images are read (OCR) in the background at once, without a click; their
  // correction and anonymization wait for the user's choice. "Od razu do kolejki": added files
  // also go on in the default way, without the choice.
  const [autoQueue, setAutoQueue] = useState(false);
  const [googleImport, setGoogleImport] = useState(false);
  const [microsoftImport, setMicrosoftImport] = useState(false);
  const microsoftConnected = useMicrosoftConnected();
  const pendingAutoQueue = useRef(new Set<string>());
  const pendingBackgroundRead = useRef(new Set<string>());
  useEffect(() => {
    if (!canProcess || !workspace || (!pendingAutoQueue.current.size && !pendingBackgroundRead.current.size)) return;
    const approved = workspace.items.filter((item) => pendingAutoQueue.current.has(item.itemId));
    const read = workspace.items.filter((item) => pendingBackgroundRead.current.has(item.itemId) && !pendingAutoQueue.current.has(item.itemId));
    for (const item of [...approved, ...read]) {
      pendingAutoQueue.current.delete(item.itemId);
      pendingBackgroundRead.current.delete(item.itemId);
    }
    if (approved.length) void processAll(approved.filter((item) => canRunPrivacyPipeline(item) && !processingFor(item)));
    readInBackground(read.filter((item) => needsOcr(item) && !processingFor(item)));
  }, [workspace]);
  // Every file of the case not read yet is read at once, whichever way it came (the conversation,
  // a drop, an import): text files and PDFs with a text layer without OCR, scans and pictures
  // with OCR (the runtime decides per page). Anonymization still waits for the chosen way.
  const autoRead = useRef(new Set<string>());
  useEffect(() => {
    if (!canProcess || !workspace) return;
    const fresh = workspace.items.filter(
      (item) => canRunPrivacyPipeline(item) && !processingFor(item) && !autoRead.current.has(item.itemId) && !pendingAutoQueue.current.has(item.itemId)
    );
    for (const item of fresh) autoRead.current.add(item.itemId);
    if (fresh.length) readInBackground(fresh);
  }, [workspace, caseFiles]);

  async function addFiles(
    files: FileList | null
  ): Promise<void> {
    if (
      !files ||
      files.length === 0
    ) {
      return;
    }
    await run(async () => {
      for (
        const file of
        Array.from(files)
      ) {
        const stored =
          await uploadCaseFile(
            caseId,
            file
          );
        if (autoQueue) pendingAutoQueue.current.add(stored.uploadId);
        else pendingBackgroundRead.current.add(stored.uploadId);
        if (selectedFolder) {
          await moveWorkspaceItem(
            caseId,
            stored.uploadId,
            selectedFolder
          );
        }
      }
      setNotice(
        autoQueue
          ? t("Dodano {count} plik(ów) do akt sprawy i do kolejki przetwarzania.", { count: files.length })
          : t("Dodano {count} plik(ów) do akt sprawy. Odczyt rusza sam (OCR tylko dla skanów i obrazów); potem wybierz sposób i „Przetwórz”.", { count: files.length })
      );
    });
  }

  // A letter written outside the app (e.g. in Claude) with the case's symbols: stored without
  // reading or anonymization, and its deanonymization offered at once (user 2026-12-15).
  async function addAnonymizedLetter(files: FileList | null): Promise<void> {
    const file = files?.[0];
    if (!file) return;
    await run(async () => {
      const stored = await uploadCaseFile(caseId, file);
      autoRead.current.add(stored.uploadId);
      if (selectedFolder) await moveWorkspaceItem(caseId, stored.uploadId, selectedFolder);
      await refresh();
      if (processedDocuments.length === 0) {
        setNotice(t("Dodano „{filename}”. Sprawa nie ma jeszcze zanonimizowanych dokumentów z kluczem, więc nie ma czym przywrócić danych.", { filename: file.name }));
        return;
      }
      setFileDeanonymize({ itemId: stored.uploadId, documentId: processedDocuments.length > 1 ? ALL_CASE_KEYS : processedDocuments[0]!.documentId });
      setNotice(t("Dodano zanonimizowane pismo „{filename}”. Wybierz klucz i kliknij „Deanonimizuj”: powstanie kopia z przywróconymi danymi.", { filename: file.name }));
    });
  }

  // Files from Gmail or Drive: stored by the runtime, then the same path as added files.
  async function addImported(uploadIds: string[]): Promise<void> {
    for (const uploadId of uploadIds) {
      if (autoQueue) pendingAutoQueue.current.add(uploadId);
      else pendingBackgroundRead.current.add(uploadId);
      if (selectedFolder) await moveWorkspaceItem(caseId, uploadId, selectedFolder);
    }
    setNotice(t("Dodano {count} plik(ów) do akt sprawy{value}.", { count: uploadIds.length, value: autoQueue ? t(" i do kolejki przetwarzania") : "" }));
    await refresh();
  }

  // The models a mode needs: the vision model (OCR with AI) and an installed text model (anonymization with AI).
  async function modeReady(mode: DocumentProcessingMode, ocrFix = true): Promise<boolean> {
    // The text model is started by the runtime right before the anonymization; it only has to be installed.
    if (processingModeUsesLocalAi(mode) && !localRuntime?.configured) {
      setLocalAiMessage(
        `„${processingModeLabel(mode)}” wymaga zainstalowanego modelu lokalnego (panel lokalnej AI).`
      );
      return false;
    }
    if (processingModeUsesVision(mode) && ocrFix) {
      const vision = await getVisionOcrStatus().catch(() => null);
      if (!vision?.installed || !vision.engineInstalled) {
        setLocalAiMessage(
          t("„{mode}” wymaga modelu wizyjnego: zainstaluj go w panelu lokalnej AI.", { mode: processingModeLabel(mode) })
        );
        return false;
      }
    }
    return true;
  }

  // Stage and page counts of one file while its request runs; text never leaves the runtime.
  async function withItemProgress<T>(item: Pick<WorkspaceItem, "itemId">, action: (progressId: string) => Promise<T>): Promise<T> {
    const progressId = newProgressId();
    setProgressByItem((current) => ({ ...current, [item.itemId]: { stage: "READING" } }));
    const timer = window.setInterval(() => {
      void getProcessingProgress(caseId, progressId)
        .then((progress) => {
          if (progress) {
            setProgressByItem((current) =>
              current[item.itemId] ? { ...current, [item.itemId]: progress } : current
            );
          }
        })
        .catch(() => undefined);
    }, 500);
    try {
      return await action(progressId);
    } finally {
      window.clearInterval(timer);
      setProgressByItem((current) => {
        const { [item.itemId]: _done, ...rest } = current;
        return rest;
      });
    }
  }

  async function runAutomaticPrivacy(
    item: WorkspaceItem,
    mode: DocumentProcessingMode,
    // false = run the same mode again without the AI's OCR corrections
    ocrFix = true,
    // A recording transcribed again with this many speakers (0 = estimated).
    speakers?: number
  ): Promise<void> {
    if (!(await modeReady(mode, ocrFix))) return;
    await withItemProgress(item, (progressId) => runAutomaticPrivacySteps(item, progressId, mode, ocrFix, speakers));
  }

  /**
   * The user's choice for files ("Przetwórz"): each joins the queue confirmed, in its chosen
   * way. A file already read in the background goes straight to its correction and personal
   * data step; one not read yet is read before the others.
   */
  async function processAll(
    items: WorkspaceItem[],
    clearConfirmed = false,
    // The choice for the selected files ("Przetwórz zaznaczone"): it wins over each file's own,
    // also in this same call (setModeByItem is not applied yet here; user report 2026-11-25:
    // with "tylko OCR" for all, only the first file was read without anonymization).
    chosen?: ReadonlyMap<string, DocumentProcessingMode>
  ): Promise<void> {
    const modeOf = (item: WorkspaceItem): DocumentProcessingMode => chosen?.get(item.itemId) ?? modeFor(item);
    const fresh = items.filter((item) => !decided(item));
    if (!fresh.length) return;
    const modes = [...new Set(fresh.map(modeOf))];
    for (const mode of modes) if (!(await modeReady(mode))) return;
    const clear = fresh.filter((item) => processingModeKeepsClearText(modeOf(item)));
    if (
      clear.length &&
      !clearConfirmed &&
      !window.confirm(
        t("{value}: bez anonimizacji - tekst jawny trafi do modelu. Kontynuować?", { value: clear.map((item) => `„${item.filename}”`).join(", ") }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie.")
      )
    ) {
      return;
    }
    setError("");
    for (const item of fresh) queuedItems.current.set(item.itemId, item);
    setQueue((current) =>
      enqueueFiles(current, fresh.map((item) => ({ itemId: item.itemId, filename: item.filename, mode: modeOf(item), approved: true })))
    );
    runQueue();
  }

  /** OCR of added PDFs and images before any choice (nothing goes to a model). */
  function readInBackground(items: WorkspaceItem[]): void {
    const fresh = items.filter((item) => !inQueue(item));
    if (!fresh.length) return;
    for (const item of fresh) queuedItems.current.set(item.itemId, item);
    setQueue((current) =>
      enqueueFiles(current, fresh.map((item) => ({ itemId: item.itemId, filename: item.filename, mode: modeFor(item) })))
    );
    runQueue();
  }

  function runQueue(): void {
    void readQueued();
    void processApproved();
  }

  // Background OCR, one file at a time (a confirmed file first). The runtime pauses it after
  // the page it reads while the user's own file is corrected or confirmed.
  async function readQueued(): Promise<void> {
    if (readerRunning.current) return;
    readerRunning.current = true;
    const runCase = caseId;
    try {
      while (caseRef.current === runCase) {
        const next = nextToRead(queueRef.current);
        if (!next) break;
        setQueue((current) => updateEntry(current, next.itemId, { status: "READING" }));
        try {
          const review = await withItemProgress(next, (progressId) =>
            processStoredCaseFile(runCase, next.itemId, undefined, progressId, {
              detect: false,
              background: true,
              ...(speakersRef.current[next.itemId] !== undefined ? { speakers: speakersRef.current[next.itemId]! } : {})
            })
          );
          if (caseRef.current !== runCase) break;
          reviews.current.set(next.itemId, review);
          setQueue((current) => updateEntry(current, next.itemId, { status: "READ" }));
          void processApproved();
        } catch (failure) {
          setQueue((current) => updateEntry(current, next.itemId, { status: "FAILED", error: documentProcessingFailureMessage(failure) }));
        }
      }
    } finally {
      readerRunning.current = false;
      if (caseRef.current === runCase) {
        const summary = queueSummary(queueRef.current);
        if (summary.toChoose) setNotice(t("Odczyt w tle zakończony: {toChoose} plików czeka na wybór sposobu i „Przetwórz”{value}.", { toChoose: summary.toChoose, value: summary.failed ? `, ${summary.failed} z błędem` : "" }));
      }
    }
  }

  // The files the user confirmed, one at a time: correction (vision model), personal data,
  // preview; the next one only after this preview is confirmed or skipped.
  async function processApproved(): Promise<void> {
    if (approvedRunning.current) return;
    approvedRunning.current = true;
    const runCase = caseId;
    try {
      while (caseRef.current === runCase) {
        const entry = nextApproved(queueRef.current);
        if (!entry) break;
        const review = reviews.current.get(entry.itemId);
        const item = queuedItems.current.get(entry.itemId);
        if (!review || !item) {
          setQueue((current) => updateEntry(current, entry.itemId, { status: "FAILED", error: "Brak wyniku odczytu - dodaj plik ponownie." }));
          continue;
        }
        const keepClear = processingModeKeepsClearText(entry.mode);
        const options = processingModeOptions(entry.mode);
        setQueue((current) => updateEntry(current, entry.itemId, { status: "DETECTING" }));
        let ready: DocumentReviewResponse;
        try {
          ready = await withItemProgress(entry, async (progressId) => {
            const corrected = options?.ocrFix ? await correctDocument(runCase, review.documentId, progressId) : review;
            return keepClear
              ? corrected
              : await detectDocument(runCase, review.documentId, { localAi: options?.localAi === true }, progressId);
          });
        } catch (failure) {
          setQueue((current) => updateEntry(current, entry.itemId, { status: "FAILED", error: documentProcessingFailureMessage(failure) }));
          continue;
        }
        reviews.current.delete(entry.itemId);
        if (caseRef.current !== runCase) break;
        setQueue((current) => updateEntry(current, entry.itemId, { status: "READY" }));
        const closed = new Promise<void>((resolve) => previewClosed.current.set(entry.itemId, resolve));
        offerPreview({
          item,
          mode: entry.mode,
          request: {
            caseId: runCase,
            review: ready,
            fileName: entry.filename,
            keepClear,
            ...(options?.ocrFix && ready.pages.some((page) => page.corrections?.length)
              ? { onUndoOcrFixes: () => { nextPreview(); void runAutomaticPrivacy(item, entry.mode, false); } }
              : {}),
            onRetranscribe: (count: number) => { nextPreview(); void runAutomaticPrivacy(item, entry.mode, true, count); }
          }
        });
        await closed;
        previewClosed.current.delete(entry.itemId);
      }
    } finally {
      approvedRunning.current = false;
      if (caseRef.current === runCase) await refresh().catch(() => undefined);
    }
  }

  function showAnonymized(item: WorkspaceItem, tab: "marked" | "text" | "key"): void {
    if (!canReidentify) return;
    const documentId = processingFor(item)?.documentId;
    if (!documentId) return;
    if (preview?.item.itemId !== item.itemId) setPreview(null);
    setAnonymized({ item, documentId, tab });
  }

  async function runAutomaticPrivacySteps(
    item: WorkspaceItem,
    progressId: string,
    mode: DocumentProcessingMode,
    ocrFix: boolean,
    speakers?: number
  ): Promise<void> {
    const keepClear = processingModeKeepsClearText(mode);
    const options = processingModeOptions(mode);
    await run(async () => {
      const review =
        await processStoredCaseFile(
          caseId,
          item.itemId,
          undefined,
          progressId,
          options || speakers !== undefined ? { ...(options ?? {}), ...(ocrFix ? {} : { ocrFix: false }), ...(speakers !== undefined ? { speakers } : {}) } : undefined
        );
      // Finalized only after the preview (doubtful OCR lines, local AI hints, masks) is confirmed.
      offerPreview({
        item,
        mode,
        request: {
          caseId,
          review,
          fileName: item.filename,
          keepClear,
          ...(review.pages.some((page) => page.corrections?.length) && ocrFix
            ? { onUndoOcrFixes: () => { showPrivacyPreview(null); void runAutomaticPrivacy(item, mode, false); } }
            : {}),
          onRetranscribe: (count: number) => { showPrivacyPreview(null); void runAutomaticPrivacy(item, mode, ocrFix, count); }
        }
      });
    });
  }

  async function confirmPrivacyPreview(directives: PagePrivacyDirective[]): Promise<void> {
    const pending = privacyPreview;
    if (!pending) return;
    setPreviewError("");
    await run(async () => {
      let result: Awaited<ReturnType<typeof finalizeDocument>>;
      try {
        result = await finalizeDocument(caseId, pending.request.review.documentId, directives, undefined, true);
      } catch (failure) {
        setPreviewError(privacyConfirmFailure(failure));
        return;
      }
      guideSignal("privacy-saved");
      nextPreview();
      setNotice(
        t("„{filename}”: zatwierdzono po podglądzie · {ocrPages} stron OCR · {findings} anonimizacji · osobny vault/deanonimizator zapisany dla {documentId}.", { filename: pending.item.filename, ocrPages: result.ocrPages, findings: result.privacy.findings, documentId: result.documentId })
      );
    });
  }

  useEffect(() => {
    let cancelled = false;
    if (!caseId) {
      setWorkspace(null);
      return;
    }
    setError("");
    void Promise.all([
      getWorkspace(caseId),
      listCaseFiles(caseId)
    ])
      .then(([next, files]) => {
        if (!cancelled) {
          setWorkspace(next);
          setCaseFiles(files.uploads);
        }
      })
      .then(() => listCaseArtifacts(caseId))
      .then((list) => {
        if (!cancelled && list) setArtifacts(list);
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(documentProcessingFailureMessage(failure));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, refreshToken]);

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview?.url]);

  useEffect(() => {
    const query =
      documentSearch.trim();
    if (
      !caseId ||
      !canReidentify ||
      query.length < 2
    ) {
      setKnowledgeHits([]);
      setKnowledgeSearchError("");
      setKnowledgeSearchBusy(false);
      return;
    }

    let cancelled = false;
    setKnowledgeSearchBusy(true);
    setKnowledgeSearchError("");
    const timer =
      window.setTimeout(
        () => {
          void searchCaseKnowledge(
            caseId,
            query,
            16
          )
            .then((result) => {
              if (!cancelled) {
                setKnowledgeHits(
                  result.hits
                );
              }
            })
            .catch((failure) => {
              if (!cancelled) {
                setKnowledgeHits([]);
                setKnowledgeSearchError(
                  failure instanceof Error
                    ? failure.message
                    : String(
                        failure
                      )
                );
              }
            })
            .finally(() => {
              if (!cancelled) {
                setKnowledgeSearchBusy(
                  false
                );
              }
            });
        },
        250
      );

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    caseId,
    canReidentify,
    documentSearch
  ]);

  const folders = useMemo(
    () => [...(workspace?.folders ?? [])].sort((a, b) =>
      folderPath(a, workspace?.folders ?? []).localeCompare(
        folderPath(b, workspace?.folders ?? []),
        "pl"
      )
    ),
    [workspace]
  );
  const openedFolder = selectedFolder ? folders.find((item) => item.folderId === selectedFolder) ?? null : null;
  // Folders as on a computer: the opened folder's subfolders are rows of the list, the path above it leads back up.
  const folderChain: WorkspaceFolder[] = [];
  for (let current = openedFolder; current; current = current.parentId ? folders.find((item) => item.folderId === current!.parentId) ?? null : null) {
    folderChain.unshift(current);
    if (folderChain.length > 50) break;
  }
  const subfolders = documentSearch.trim()
    ? []
    : folders.filter((item) => (item.parentId ?? null) === selectedFolder).sort((a, b) => a.name.localeCompare(b.name, "pl"));

  const rootFolderName =
    workspace?.caseDisplayName
      ?.trim() ||
    "Sprawa bez nazwy";

  const visibleItems =
    useMemo(() => {
      if (!workspace) {
        return [];
      }
      return filterWorkspaceItems(
        workspace,
        {
          query:
            documentSearch,
          selectedFolder,
          scope:
            documentScope,
          type:
            documentType,
          caseFiles,
          knowledgeHits
        }
      ).map(
        (entry) =>
          entry.item
      );
    }, [
      workspace,
      selectedFolder,
      documentSearch,
      documentScope,
      documentType,
      caseFiles,
      knowledgeHits
    ]);
  // Shown files never processed: "Przetwórz wszystkie", each in its chosen mode.
  const unprocessed = visibleItems.filter((item) => canRunPrivacyPipeline(item) && !processingFor(item) && !decided(item));
  // Not processed yet and not chosen in the queue: its way can still be set.
  const isPending = (item: WorkspaceItem) => canRunPrivacyPipeline(item) && !processingFor(item) && !decided(item);

  // Selection of shown files (as in the case list): hidden files drop out of it; actions apply to the selection.
  // The file whose actions are open in a window ("⋯" in its row).
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  useEffect(() => {
    if (!actionsFor) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActionsFor(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actionsFor]);
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<DocumentProcessingMode | "">("");
  useEffect(() => {
    const shown = new Set(visibleItems.map((item) => item.itemId));
    setSelectedFiles((current) => {
      const kept = [...current].filter((id) => shown.has(id));
      return kept.length === current.size ? current : new Set(kept);
    });
  }, [visibleItems]);
  const toggleFile = (itemId: string, on: boolean) =>
    setSelectedFiles((current) => {
      const next = new Set(current);
      if (on) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  const chosenFiles = visibleItems.filter((item) => selectedFiles.has(item.itemId));
  const allFilesSelected = visibleItems.length > 0 && chosenFiles.length === visibleItems.length;
  const allFilesBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (allFilesBox.current) allFilesBox.current.indeterminate = chosenFiles.length > 0 && !allFilesSelected;
  }, [chosenFiles.length, allFilesSelected]);
  const chosenPending = chosenFiles.filter(isPending);
  const bulkNote = bulkProcessingNote(canWrite, canProcess, chosenFiles.length, chosenPending.length, chosenFiles.filter((item) => !canRunPrivacyPipeline(item)).length);
  async function processChosen(): Promise<void> {
    if (!chosenPending.length) return;
    const modes = new Map(chosenPending.map((item) => [item.itemId, bulkMode || modeFor(item)]));
    if ([...modes.values()].some(processingModeKeepsClearText) &&
      !window.confirm(t("Zaznaczone pliki ({count}) zostaną przetworzone bez anonimizacji. Wybrane do czatu trafią do modelu z danymi osobowymi w jawnej postaci. Kontynuować?", { count: chosenPending.length }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie."))) {
      return;
    }
    if (bulkMode) setModeByItem((current) => ({ ...current, ...Object.fromEntries(chosenPending.map((item) => [item.itemId, bulkMode])) }));
    await processAll(chosenPending, true, modes);
  }
  async function moveChosen(folderId: string | null): Promise<void> {
    const items = chosenFiles;
    await run(async () => {
      for (const item of items) await moveWorkspaceItem(caseId, item.itemId, folderId);
    });
  }
  async function deleteChosen(): Promise<void> {
    const items = chosenFiles;
    if (!items.length || !window.confirm(t("Usunąć zaznaczone pliki ({count})?", { count: items.length }))) return;
    await run(async () => {
      for (const item of items) await deleteWorkspaceItem(caseId, item.itemId);
      if (preview && items.some((item) => item.itemId === preview.item.itemId)) setPreview(null);
      setSelectedFiles(new Set());
    });
  }
  // The other pending files of the case of the same category whose choice differs from this file's.
  function othersLike(item: WorkspaceItem): WorkspaceItem[] {
    const category = caseFileCategory(item);
    return (workspace?.items ?? []).filter(
      (other) =>
        other.itemId !== item.itemId &&
        isPending(other) &&
        caseFileCategory(other) === category &&
        (modeFor(other) !== modeFor(item) ||
          (category === "RECORDING" && (speakersByItem[other.itemId] ?? -1) !== (speakersByItem[item.itemId] ?? -1)))
    );
  }
  function applySpeakers(items: WorkspaceItem[], count: number): void {
    setSpeakersByItem((current) => {
      const next = { ...current };
      for (const item of items) {
        if (count < 0) delete next[item.itemId];
        else next[item.itemId] = count;
      }
      return next;
    });
  }
  function applyLike(item: WorkspaceItem): void {
    const others = othersLike(item);
    const mode = modeFor(item);
    setModeByItem((current) => ({ ...current, ...Object.fromEntries(others.map((other) => [other.itemId, mode])) }));
    if (caseFileCategory(item) === "RECORDING") applySpeakers(others, speakersByItem[item.itemId] ?? -1);
    const label = DOCUMENT_PROCESSING_MODES.find((entry) => entry.mode === mode)?.label ?? mode;
    setNotice(t("„{label}” ustawiono także w {value} kategorii „{value2}”.", { label: label, value: others.length === 1 ? "1 pliku" : `${others.length} plikach`, value2: caseFileCategoryLabel(caseFileCategory(item)) }));
  }

  function knowledgeHitFor(
    item: WorkspaceItem
  ): CaseKnowledgeHit | undefined {
    const documentId =
      caseFiles.find(
        (file) =>
          file.uploadId ===
          item.itemId
      )?.processing
        ?.documentId;
    if (!documentId) {
      return undefined;
    }
    return knowledgeHits.find(
      (hit) =>
        hit.documentId ===
        documentId
    );
  }

  function itemFolderLabel(
    item: WorkspaceItem
  ): string {
    if (!workspace) {
      return rootFolderName;
    }
    const folderId =
      workspace.itemLocations[
        item.itemId
      ] ?? null;
    if (!folderId) {
      return rootFolderName;
    }
    const folder =
      folders.find(
        (entry) =>
          entry.folderId ===
          folderId
      );
    return folder
      ? `${rootFolderName} / ${folderPath(
          folder,
          folders
        )}`
      : rootFolderName;
  }

  async function run(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (failure) {
      setError(documentProcessingFailureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function saveRendered(
    filename: string,
    format: EditableFormat,
    model: EditableDocument | EditableSheets,
    delimiter?: string,
    options: { trackChanges?: { baseline: EditableDocument }; sourceItemId?: string } = {}
  ): Promise<string> {
    const { blob, layout } = await renderEditable(caseId, {
      format,
      model,
      ...(delimiter ? { delimiter } : {}),
      ...options
    });
    const stored = await uploadCaseFile(caseId, new File([blob], filename, { type: blob.type }));
    if (selectedFolder) {
      await moveWorkspaceItem(caseId, stored.uploadId, selectedFolder);
    }
    await refresh();
    return layoutNote(layout);
  }

  async function saveEditedDocument(
    filename: string,
    format: "docx" | "odt" | "pdf",
    blocks: EditableBlock[],
    options: { trackChanges?: boolean } = {}
  ): Promise<string> {
    const baseline = options.trackChanges && format === "docx" ? preview?.document : undefined;
    return await saveRendered(filename, format, { kind: "document", blocks }, undefined, {
      ...(baseline ? { trackChanges: { baseline } } : {}),
      ...(format === "docx" && preview ? { sourceItemId: preview.item.itemId } : {})
    });
  }

  async function saveEditedSheet(
    filename: string,
    format: "xlsx" | "csv" | "tsv",
    model: EditableSheets
  ): Promise<void> {
    await saveRendered(filename, format, model, format === "csv" ? model.delimiter : undefined);
  }

  async function saveNewFile(file: File): Promise<void> {
    const stored = await uploadCaseFile(caseId, file);
    if (selectedFolder) {
      await moveWorkspaceItem(caseId, stored.uploadId, selectedFolder);
    }
    await refresh();
  }

  async function saveEditedText(
    filename: string,
    text: string
  ): Promise<void> {
    const markdown = /\.(md|markdown)$/i.test(filename);
    const stored = await uploadCaseFile(
      caseId,
      new File([text], filename, {
        type: markdown ? "text/markdown" : "text/plain"
      })
    );
    if (selectedFolder) {
      await moveWorkspaceItem(caseId, stored.uploadId, selectedFolder);
    }
    await refresh();
  }

  function canPreview(item: WorkspaceItem) {
    return canReidentify || item.kind === "TEMPLATE" ||
      (item.kind === "ARTIFACT" && artifacts.some(
        (artifact) => artifact.artifactId === item.itemId && artifact.sensitivity === "PROTECTED"
      ));
  }

  async function showPreview(
    item: WorkspaceItem,
    page?: number
  ): Promise<void> {
    if (!canPreview(item)) return;
    const request = ++previewRequest.current;
    const isCurrent = () => previewRequest.current === request;
    setBusy(true);
    setError("");
    // A processed document opens next to its anonymized version (no separate button).
    const documentId = canReidentify && processingFor(item)?.anonymized !== false ? processingFor(item)?.documentId : undefined;
    setAnonymized(documentId ? { item, documentId, tab: "marked" } : null);
    try {
      const pageProps = page ? { page } : {};
      const officeKind = previewKind(item.mediaType, item.filename);
      if (officeKind === "document" || officeKind === "sheet") {
        const editable = await getEditableItem(caseId, item.itemId);
        if (!isCurrent()) return;
        setPreview(
          editable.model.kind === "document"
            ? { item, document: editable.model, ...pageProps, supported: true }
            : { item, sheet: editable.model, ...pageProps, supported: true }
        );
        return;
      }
      const result = await previewWorkspaceItem(caseId, item.itemId);
      if (!isCurrent()) return;
      const kind = previewKind(result.mediaType, item.filename);
      if (kind === "text") {
        const decoded = decodeTextFile(new Uint8Array(await result.blob.arrayBuffer()));
        if (!isCurrent()) return;
        setPreview({
          item,
          text: decoded.text,
          encoding: decoded.encoding,
          ...pageProps,
          supported: true
        });
        return;
      }
      if (kind === "pdf") {
        setPreview({ item, pdf: result.blob, ...pageProps, supported: true });
        return;
      }
      if (kind === "image") {
        setPreview({
          item,
          url: URL.createObjectURL(result.blob),
          ...pageProps,
          supported: true
        });
        return;
      }
      setPreview({ item, supported: false });
    } catch (failure) {
      if (isCurrent()) setError(documentProcessingFailureMessage(failure));
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }

  async function openInSystem(item: WorkspaceItem): Promise<void> {
    if (!canPreview(item)) return;
    setBusy(true);
    setError("");
    try {
      await openWorkspaceItemInSystem(caseId, item.itemId);
    } catch (failure) {
      setError(documentProcessingFailureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  // A browser (server mode) has no "Otwórz w systemie": the file is downloaded.
  async function download(item: WorkspaceItem): Promise<void> {
    if (!canPreview(item)) return;
    setBusy(true);
    setError("");
    try {
      await downloadBlob(await downloadWorkspaceItem(caseId, item.itemId), item.filename);
    } catch (failure) {
      setError(documentProcessingFailureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!caseId) {
    return (
      <Panel as="article" className="workspace-manager">
        <h3>{title}</h3>
        <p>{t("Najpierw wybierz sprawę.")}</p>
      </Panel>
    );
  }

  return (
    <Panel as="article" className={compactHeading ? "workspace-manager workspace-manager-compact" : "workspace-manager"}>
      <PageHeader
        as="h2"
        variant="plain"
        className="chat-card-heading workspace-manager-heading"
        title={compactHeading ? t("Dokumenty sprawy") : title}
        titleAside={compactHeading ? null : (
          <InfoTip>
            {t("Wybierz nazwę sprawy w ścieżce folderów, aby wrócić do katalogu głównego.")}
          </InfoTip>
        )}
      >
        {!canReidentify ? <small>{t("Wersje źródłowe wymagają uprawnienia do danych oryginalnych.")}</small> : null}
        {canWrite ? (
          <>
          <label className="workspace-file-upload workspace-add-files">
            {t("+ Dodaj pliki")}
            <NativeInput
              type="file"
              multiple
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                void addFiles(
                  event.currentTarget.files
                );
                event.currentTarget.value = "";
              }}
            />
          </label>
          {canProcess ? (
            <label className="workspace-file-upload workspace-add-files" title={t("Pismo z symbolami [PII:…] przygotowane poza aplikacją (np. w Claude): dane wrócą z klucza sprawy")}>
              {t("+ Dodaj zanonimizowane pismo")}
              <NativeInput
                type="file"
                accept=".docx,.odt,.txt,.md,.xlsx"
                className="sr-only"
                disabled={busy}
                onChange={(event) => {
                  void addAnonymizedLetter(event.currentTarget.files);
                  event.currentTarget.value = "";
                }}
              />
            </label>
          ) : null}
          </>
        ) : null}
      </PageHeader>
      <div className="workspace-documents-tools">
        <div className="workspace-header-actions">
          <label className="workspace-search">
            <span>{t("Szukaj dokumentów")}</span>
            <TextInput
              type="search"
              value={documentSearch}
              placeholder={canReidentify ? t("Nazwa, treść, typ lub ID dokumentu") : t("Nazwa, typ lub ID dokumentu")}
              aria-label={t("Szukaj dokumentów w sprawie")}
              onChange={(event) =>
                setDocumentSearch(
                  event.target.value
                )
              }
            />
          </label>
          <div className="workspace-filter">
            <span>
              {t("Zakres")}
              <InfoTip label={t("Jak wybrać zakres wyszukiwania")}>
                {t("Wpisz szukaną frazę. Wybierz „Cała sprawa”, aby sprawdzić wszystkie foldery, albo „Bieżący folder”, aby zawęzić wyniki.")}
              </InfoTip>
            </span>
            <ChoiceSelect
              label={t("Zakres wyszukiwania dokumentów")}
              hideLabel
              value={documentScope}
              disabled={!documentSearch.trim()}
              options={[
                { value: "ALL_CASE", label: t("Cała sprawa") },
                { value: "CURRENT_FOLDER", label: t("Bieżący folder") }
              ]}
              onValueChange={(value) => setDocumentScope(value as DocumentScopeFilter)}
            />
          </div>
          <div className="workspace-filter">
            <span>{t("Kategoria")}</span>
            <ChoiceSelect
              label={t("Typ dokumentu")}
              hideLabel
              value={documentType}
              options={[
                { value: "ALL", label: t("Wszystkie") },
                ...CASE_FILE_CATEGORIES.map(({ category, label }) => ({ value: category, label }))
              ]}
              onValueChange={(value) => setDocumentType(value as DocumentTypeFilter)}
            />
          </div>
          {documentSearch.trim() ||
          documentType !== "ALL" ||
          documentScope !== "ALL_CASE" ? (
            <Button variant="secondary"
              type="button"
              onClick={() => {
                setDocumentSearch("");
                setDocumentScope(
                  "ALL_CASE"
                );
                setDocumentType(
                  "ALL"
                );
              }}
            >
              {t("Wyczyść filtry")}
            </Button>
          ) : null}
          {canProcess && <Disclosure className="workspace-processing-options"><DisclosureSummary>{t("Przetwarzanie")}</DisclosureSummary><div>
            <span className="workspace-local-ai-group">
              <small className="workspace-local-ai-state">
                {t("Anonimizacja z AI:")} {localAiReady ? t("gotowa") : localRuntime?.configured ? t("uruchomi się w razie potrzeby") : t("wymaga modelu lokalnego")}
              </small>
              <InfoTip label={t("Jak użyć anonimizacji z AI")}>{t("Wybierz „Anonimizacja z AI”, aby lokalny model wskazał dane do zakrycia. Sprawdź zaznaczenia przed zatwierdzeniem. Jeśli model nie jest dostępny, wybierz inny sposób lub skonfiguruj model lokalny w ustawieniach.")}</InfoTip>
              {localAiMessage ? <small className="workspace-local-ai-state" role="status">{localAiMessage}</small> : null}
            </span>
            <span className="workspace-auto-queue-group">
              <label className="workspace-auto-queue">
                <Checkbox checked={autoQueue} onChange={(event) => setAutoQueue(event.target.checked)} />
                {t("Od razu do kolejki")}
              </label>
              <InfoTip label={t("Jak działa automatyczna kolejka")}>{t("Włącz, by od razu uruchomić odczyt i domyślny sposób anonimizacji. Wyłącz, jeśli chcesz wybrać sposób po odczycie pliku.")}</InfoTip>
            </span>
            </div></Disclosure>}
          {canWrite && GOOGLE_INTEGRATION_VISIBLE ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => setGoogleImport(true)}>
              {t("Importuj z Google")}
            </Button>
          ) : null}
          {googleImport ? (
            <GoogleImportDialog caseId={caseId} onImported={addImported} onClose={() => setGoogleImport(false)} />
          ) : null}
          {canWrite && microsoftConnected ? (
            <Button variant="secondary" type="button" disabled={busy} onClick={() => setMicrosoftImport(true)}>
              {t("Importuj z OneDrive/SharePoint")}
            </Button>
          ) : null}
          {microsoftImport ? (
            <MicrosoftImportDialog caseId={caseId} onImported={addImported} onClose={() => setMicrosoftImport(false)} />
          ) : null}
          {canProcess && unprocessed.length > 1 ? (
            <span>
              <Button variant="secondary"
                type="button"
                disabled={busy}
                onClick={() => void processAll(unprocessed)}
              >
                {t("Przetwórz wszystkie ({count})", { count: unprocessed.length })}
              </Button>
              <InfoTip label={t("Jak przetworzyć kilka plików")}>{t("Wybierz sposób przetwarzania. Otwieraj podglądy po kolei i zatwierdzaj każdy sprawdzony plik.")}</InfoTip>
            </span>
          ) : null}
          <Button variant="secondary"
            type="button"
            disabled={busy}
            onClick={() => void refresh()}
          >
            {t("Odśwież")}
          </Button>
        </div>
      </div>

      <div className="workspace-manager-grid workspace-explorer">

        <section className="workspace-items" aria-label={t("Dokumenty i foldery")}>
          <div className="workspace-location-line">
            {documentSearch.trim() ? (
              <strong>{documentScope === "ALL_CASE" ? t("Wyniki w całej sprawie") : t("Wyniki w bieżącym folderze")}</strong>
            ) : (
              <nav className="workspace-breadcrumb" aria-label={t("Ścieżka folderu")}>
                {openedFolder ? (
                  <Button variant="ghost"
                    type="button"
                    className="workspace-up"
                    title={t("Folder nadrzędny")}
                    aria-label={t("Folder nadrzędny")}
                    onClick={() => setSelectedFolder(openedFolder.parentId ?? null)}
                  >
                    ↑
                  </Button>
                ) : null}
                <Button variant="secondary" type="button" className={openedFolder ? "workspace-crumb" : "workspace-crumb current"} aria-current={openedFolder ? undefined : "location"} onClick={() => setSelectedFolder(null)}>
                  {rootFolderName}
                </Button>
                {compactHeading ? (
                  <InfoTip>
                    {t("Wybierz nazwę sprawy w ścieżce folderów, aby wrócić do katalogu głównego.")}
                  </InfoTip>
                ) : null}
                {folderChain.map((folder) => (
                  <Fragment key={folder.folderId}>
                    <span aria-hidden="true">/</span>
                    <Button variant="secondary"
                      type="button"
                      className={folder.folderId === selectedFolder ? "workspace-crumb current" : "workspace-crumb"}
                      aria-current={folder.folderId === selectedFolder ? "location" : undefined}
                      onClick={() => setSelectedFolder(folder.folderId)}
                    >
                      {folder.name}
                    </Button>
                  </Fragment>
                ))}
              </nav>
            )}
            {workspace?.caseKind === "FIRM_KNOWLEDGE" && !documentSearch.trim() && openedFolder ? (
              <label className="workspace-folder-purpose">
                {t("Rodzaj zasobu")}
                <SelectField
                  aria-label={t("Rodzaj folderu: {name}", { name: openedFolder.name })}
                  value={openedFolder.purpose ?? ""}
                  disabled={!canWrite || busy}
                  onChange={(event) => {
                    const next = (event.target.value || null) as WorkspaceFolderPurpose | null;
                    void run(async () => {
                      await setWorkspaceFolderPurpose(caseId, openedFolder.folderId, next);
                    });
                  }}
                >
                  <option value="">{openedFolder.parentId && inheritedFolderPurpose(folders, openedFolder.parentId) ? t("Jak folder nadrzędny") : t("Wiedza ogólna")}</option>
                  <option value="TEMPLATES">{t("Wzory do wypełnienia")}</option>
                  <option value="CASE_LAW">{t("Orzeczenia i interpretacje")}</option>
                  <option value="RULES">{t("Zasady kancelarii")}</option>
                </SelectField>
                <InfoTip>
                  {t("Rodzaj folderu decyduje, jak model używa plików: wzory tylko do wypełnienia (nie są źródłem faktów), orzeczenia i interpretacje jako kopia kancelarii do sprawdzenia w źródle urzędowym, zasady w każdej rozmowie (nie uchylają zasad źródeł prawa).")}
                </InfoTip>
              </label>
            ) : null}
            <span>
              {documentSearch.trim()
                ? t("Wyniki: {count}", { count: visibleItems.length })
                : t("Liczba plików: {count}", { count: visibleItems.length })}
              {knowledgeSearchBusy
                ? t(" · szukam w treści…")
                : ""}
            </span>
            {canWrite && !documentSearch.trim() ? (
              newFolderOpen ? (
                <span className="workspace-new-folder">
                  <TextInput
                    autoFocus
                    value={newFolderName}
                    maxLength={120}
                    aria-label={t("Nazwa folderu")}
                    placeholder={t("Nazwa folderu")}
                    onChange={(event) => setNewFolderName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setNewFolderOpen(false);
                        setNewFolderName("");
                      } else if (event.key === "Enter" && newFolderName.trim()) {
                        void run(async () => {
                          await createWorkspaceFolder(caseId, newFolderName.trim(), selectedFolder);
                          setNewFolderName("");
                          setNewFolderOpen(false);
                        });
                      }
                    }}
                  />
                  <Button variant="ghost"
                    type="button"
                    className="inline-edit-confirm"
                    aria-label={t("Utwórz folder")}
                    disabled={busy || !newFolderName.trim()}
                    onClick={() => void run(async () => {
                      await createWorkspaceFolder(caseId, newFolderName.trim(), selectedFolder);
                      setNewFolderName("");
                      setNewFolderOpen(false);
                    })}
                  >
                    ✓
                  </Button>
                  <Button variant="ghost" type="button" className="inline-edit-cancel" aria-label={t("Anuluj")} onClick={() => { setNewFolderOpen(false); setNewFolderName(""); }}>
                    ✕
                  </Button>
                </span>
              ) : (
                <Button variant="secondary" type="button" className="workspace-add-folder" onClick={() => setNewFolderOpen(true)}>
                  {t("+ Folder")}
                </Button>
              )
            ) : null}
          </div>

          {visibleItems.length > 0 ? (
            <div className="workspace-bulk">
              <label className="workspace-select-all">
                <Checkbox
                  ref={allFilesBox}
                  checked={allFilesSelected}
                  onChange={(event) => setSelectedFiles(event.target.checked ? new Set(visibleItems.map((item) => item.itemId)) : new Set())}
                />
                {t("Zaznacz wszystkie widoczne")}
              </label>
              {chosenFiles.length ? (
                <div className="case-list-bulk" role="group" aria-label={t("Działania na zaznaczonych plikach")}>
                  <small>{t("Zaznaczone: {count}", { count: String(chosenFiles.length) })}</small>
                  {canProcess && chosenPending.length ? (
                    <>
                      <SelectField
                        aria-label={t("Sposób przetwarzania zaznaczonych")}
                        value={bulkMode}
                        disabled={busy}
                        onChange={(event) => setBulkMode(event.target.value as DocumentProcessingMode | "")}
                      >
                        <option value="">{t("Sposób: jak przy pliku")}</option>
                        {DOCUMENT_PROCESSING_MODES.map((entry) => (
                          <option key={entry.mode} value={entry.mode} title={entry.title}>
                            {entry.label}
                          </option>
                        ))}
                      </SelectField>
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => void processChosen()}>
                        {t("Przetwórz ({count})", { count: chosenPending.length })}
                      </Button>
                    </>
                  ) : bulkNote ? (
                    // Without a reason the processing choice just disappeared (user 2026-12-02).
                    <small className="workspace-bulk-note">{bulkNote}</small>
                  ) : null}
                  {canWrite ? (
                    <SelectField
                      aria-label={t("Przenieś zaznaczone do folderu")}
                      value="__"
                      disabled={busy}
                      onChange={(event) => void moveChosen(event.target.value === "__root" ? null : event.target.value)}
                    >
                      <option value="__" disabled>{t("Przenieś do…")}</option>
                      <option value="__root">{rootFolderName}</option>
                      {folders.map((folder) => (
                        <option key={folder.folderId} value={folder.folderId}>
                          {folderPath(folder, folders)}
                        </option>
                      ))}
                    </SelectField>
                  ) : null}
                  {canWrite ? (
                    <Button variant="danger" type="button" className="workspace-delete" disabled={busy} onClick={() => void deleteChosen()}>
                      {t("Usuń zaznaczone")}
                    </Button>
                  ) : null}
                  <Button variant="link" type="button" onClick={() => setSelectedFiles(new Set())}>
                    {t("Odznacz")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {visibleItems.length === 0 && subfolders.length === 0 ? (
            <p className="workspace-empty">
              {documentSearch.trim()
                ? t("Nie znaleziono dokumentów pasujących do wyszukiwania.")
                : t("Ten folder jest pusty.")}
            </p>
          ) : (
            <div className="case-list-scroll">
            <DataTable className="lex-case-table workspace-file-table">
              <thead>
                <tr>
                  <th scope="col" className="case-list-check"><span className="sr-only">{t("Zaznaczenie")}</span></th>
                  <th scope="col">{t("Nazwa")}</th>
                  <th scope="col" className="workspace-col-type">{t("Typ")}</th>
                  <th scope="col" className="workspace-col-size">{t("Rozmiar")}</th>
                  <th scope="col" className="workspace-col-folder">{t("Folder")}</th>
                  <th scope="col" className="workspace-col-actions"><span className="sr-only">{t("Działania")}</span></th>
                </tr>
              </thead>
              {subfolders.length ? (
                <tbody className="workspace-folder-rows">
                  {subfolders.map((folder) => {
                    const files = Object.entries(workspace?.itemLocations ?? {}).filter(([, location]) => location === folder.folderId).length;
                    const inner = folders.filter((entry) => entry.parentId === folder.folderId).length;
                    const empty = files === 0 && inner === 0;
                    return (
                      <tr key={folder.folderId} className="lex-case-row workspace-folder-line" onDoubleClick={() => setSelectedFolder(folder.folderId)}>
                        <td className="case-list-check" />
                        <td>
                          <Button variant="ghost" type="button" className="workspace-folder-open" title={t("Otwórz folder")} onClick={() => setSelectedFolder(folder.folderId)}>
                            <span aria-hidden="true">📁</span> {folder.name}
                          </Button>
                          {workspace?.caseKind === "FIRM_KNOWLEDGE" && folder.purpose ? (
                            <small className="workspace-folder-purpose-tag">{t(FOLDER_PURPOSE_LABEL[folder.purpose])}</small>
                          ) : null}
                        </td>
                        <td className="workspace-col-type">{t("Folder")}</td>
                        <td className="workspace-col-size" title={t("Plików: {files}, folderów: {inner}", { files: String(files), inner: String(inner) })}>
                          {inner ? t("{files} pl. · {inner} fold.", { files: String(files), inner: String(inner) }) : t("{files} pl.", { files: String(files) })}
                        </td>
                        <td className="workspace-col-folder">
                          {workspace?.caseKind === "FIRM_KNOWLEDGE" ? (
                            <label
                              className="workspace-folder-chat-default"
                              title={t("Folder zaznaczony w każdej rozmowie: model korzysta z jego plików bez wybierania. Pozostałe foldery tylko po wybraniu w rozmowie.")}
                            >
                              <Checkbox
                                checked={folder.chatDefault === true}
                                disabled={!canWrite || busy}
                                onChange={(event) => {
                                  const next = event.target.checked;
                                  void run(async () => {
                                    await setWorkspaceFolderChatDefault(caseId, folder.folderId, next);
                                  });
                                }}
                              />
                              {t("domyślnie w rozmowie")}
                            </label>
                          ) : null}
                        </td>
                        <td className="workspace-file-row-actions">
                          <div className="workspace-item-actions">
                            <Button variant="secondary" type="button" onClick={() => setSelectedFolder(folder.folderId)}>
                              {t("Otwórz")}
                            </Button>
                            {canWrite ? (
                              <Button variant="ghost"
                                type="button"
                                className="workspace-row-more-button"
                                title={empty ? t("Usuń pusty folder") : t("Usunąć można tylko pusty folder")}
                                aria-label={t("Usuń folder {name}", { name: folder.name })}
                                disabled={busy || !empty}
                                onClick={() => void run(async () => {
                                  if (!window.confirm(t("Usunąć folder „{name}”?", { name: folder.name }))) return;
                                  await deleteWorkspaceFolder(caseId, folder.folderId);
                                })}
                              >
                                ×
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ) : null}
              {groupCaseFiles(visibleItems).map((group) => {
                const collapsed = collapsedCategories[group.category] === true;
                const pending = canProcess ? group.items.filter(isPending) : [];
                const pendingModes = [...new Set(pending.map(modeFor))];
                return (
                  <tbody key={group.category} className="workspace-category" aria-label={group.label}>
                    <tr className="workspace-category-row"><td colSpan={6}>
                    <div className="workspace-category-head">
                      <Button variant="ghost"
                        type="button"
                        className="workspace-category-toggle"
                        aria-expanded={!collapsed}
                        onClick={() => setCollapsedCategories((current) => ({ ...current, [group.category]: !collapsed }))}
                      >
                        <span aria-hidden="true">{collapsed ? "+" : "−"}</span> {group.label} <small>({group.items.length})</small>
                      </Button>
                      {pending.length > 1 ? (
                        <span className="workspace-category-actions">
                          <SelectField
                            aria-label={t("Sposób przetwarzania dla kategorii: {label}", { label: group.label })}
                            value={pendingModes.length === 1 ? pendingModes[0] : ""}
                            disabled={busy}
                            title={t("Ten sam sposób przetwarzania dla wszystkich nieprzetworzonych plików tej kategorii")}
                            onChange={(event) => {
                              const mode = event.target.value as DocumentProcessingMode;
                              setModeByItem((current) => ({ ...current, ...Object.fromEntries(pending.map((item) => [item.itemId, mode])) }));
                            }}
                          >
                            {pendingModes.length > 1 ? <option value="">{t("Różne sposoby")}</option> : null}
                            {DOCUMENT_PROCESSING_MODES.map((entry) => (
                              <option key={entry.mode} value={entry.mode} title={entry.title}>
                                {entry.label}
                              </option>
                            ))}
                          </SelectField>
                          {group.category === "RECORDING" ? (
                            <SelectField
                              aria-label={t("Liczba rozmówców dla kategorii: {label}", { label: group.label })}
                              value={(() => {
                                const counts = [...new Set(pending.map((item) => speakersByItem[item.itemId] ?? -1))];
                                return counts.length === 1 ? String(counts[0]) : "mixed";
                              })()}
                              disabled={busy}
                              onChange={(event) => applySpeakers(pending, Number(event.target.value))}
                            >
                              <option value="mixed" disabled hidden>{t("Różna liczba rozmówców")}</option>
                              {SPEAKER_CHOICES.map((choice) => (
                                <option key={choice.value} value={choice.value}>
                                  {t(choice.label)}
                                </option>
                              ))}
                            </SelectField>
                          ) : null}
                          <Button variant="secondary" type="button" disabled={busy} onClick={() => void processAll(pending)}>
                            {t("Przetwórz kategorię ({count})", { count: pending.length })}
                          </Button>
                        </span>
                      ) : null}
                    </div>
                    </td></tr>
                    {collapsed ? null : (
                        group.items.map((item) => (
                        <Fragment key={item.itemId}>
                        <tr className={selectedFiles.has(item.itemId) ? "lex-case-row workspace-file-selected" : "lex-case-row"}>
                        <td className="case-list-check">
                          <Checkbox
                            aria-label={t("Zaznacz plik {filename}", { filename: item.filename })}
                            checked={selectedFiles.has(item.itemId)}
                            onChange={(event) => toggleFile(item.itemId, event.target.checked)}
                          />
                        </td>
                        <td className="workspace-file-cell">
                          <div>
                            <strong title={item.filename}>{item.filename}</strong>
                            {documentSearch.trim() ? (
                              <>
                                <small className="workspace-search-path">
                                  {itemFolderLabel(
                                    item
                                  )}
                                </small>
                                {knowledgeHitFor(
                                  item
                                ) ? (
                                  <small className="workspace-search-snippet">
                                    s. {knowledgeHitFor(item)!.pageStart}
                                    {knowledgeHitFor(item)!.pageEnd !==
                                    knowledgeHitFor(item)!.pageStart
                                      ? `–${knowledgeHitFor(item)!.pageEnd}`
                                      : ""}
                                    {" · "}
                                    {knowledgeHitFor(item)!.text}
                                  </small>
                                ) : null}
                              </>
                            ) : null}
                            {item.kind === "UPLOAD" ? (
                              <small className="workspace-processing-status">
                                {processingFor(item) ? (
                                  processingFor(item)!.anonymized === false ? (
                                    <span className="anonymized-badge clear-text-badge" title={t("Przetworzony bez anonimizacji: tekst trafia do modeli w jawnej postaci")}>
                                      {t("Tekst jawny (bez anonimizacji)")}
                                    </span>
                                  ) : (
                                    <span className="anonymized-badge" title={t("Dokument ma wersję zanonimizowaną i klucz anonimizacji")}>
                                      {processingFor(item)!.sharedKey ? "Zanonimizowany · klucz sprawy" : "Zanonimizowany · klucz osobny"}
                                    </span>
                                  )
                                ) : null}
                                {canReidentify && processingFor(item)?.reviewed === false ? (
                                  <span className="anonymized-badge clear-text-badge" title={t("Otwórz i zatwierdź podgląd, aby użyć pliku z modelem spoza komputera.")}>
                                    {t("Niezatwierdzony")}
                                  </span>
                                ) : null}
                                <span>
                                  {processingFor(item)
                                    ? processingFor(item)!.ocrPages > 0
                                      ? t("OCR: {ocrPages} z {totalPages} stron", { ocrPages: processingFor(item)!.ocrPages, totalPages: processingFor(item)!.totalPages })
                                      : `Tekst cyfrowy · ${processingFor(item)!.totalPages} ${processingFor(item)!.totalPages === 1 ? "strona" : "stron"}`
                                    : queue.some((entry) => entry.itemId === item.itemId)
                                      ? ""
                                      : <span title={t("Wybierz sposób przetwarzania i kliknij „Przetwórz”.")}>{t("Nieprzetworzony")}</span>}
                                </span>
                              </small>
                            ) : null}
                            {progressByItem[item.itemId] ? (
                              <div className="workspace-progress" role="status" aria-live="polite">
                                <progress max={100} value={progressPercent(progressByItem[item.itemId]!)} />
                                <small>{progressLabel(progressByItem[item.itemId]!)}</small>
                              </div>
                            ) : null}
                          </div>
                          </td>
                          <td className="workspace-col-type" title={item.mediaType}>{item.kind === "TEMPLATE" ? `${t("Wzór")} · ` : ""}{fileTypeLabel(item)}</td>
                          <td className="workspace-col-size">{bytesLabel(item.bytes)}</td>
                          <td className="workspace-col-folder" title={itemFolderLabel(item)}>{itemFolderLabel(item)}</td>
                          <td className="workspace-file-row-actions">
                          <div className="workspace-item-actions workspace-document-actions">
                            {onReadDocument && processingFor(item) && (canReidentify || processingFor(item)?.shareableMaskedText) ? (
                              <Button variant="ghost"
                                type="button"
                                className="workspace-read-document-button"
                                onClick={() => {
                                  const file = caseFiles.find((entry) => entry.uploadId === item.itemId);
                                  if (file?.caseId === caseId && file.processing) onReadDocument(file);
                                }}
                              >
                                {t("Czytaj przy rozmowie")}
                              </Button>
                            ) : null}
                            {canPreview(item) ? <Button variant="secondary"
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void showPreview(
                                  item,
                                  knowledgeHitFor(
                                    item
                                  )?.pageStart
                                )
                              }
                            >
                              {knowledgeHitFor(item)
                                ? t("Podgląd s. {pageStart}", { pageStart: knowledgeHitFor(item)!.pageStart })
                                : t("Podgląd")}
                            </Button> : null}
                            {canWrite || canPreview(item) ? <Button variant="secondary"
                              type="button"
                              className="workspace-row-more-button"
                              aria-haspopup="dialog"
                              title={t("Więcej działań")}
                              aria-label={t("Więcej działań: {filename}", { filename: item.filename })}
                              onClick={() => setActionsFor(item.itemId)}
                            >
                              ⋯
                            </Button> : null}
                            {actionsFor === item.itemId ? (
                            <div
                              className="privacy-preview-overlay"
                              role="dialog"
                              aria-modal="true"
                              aria-labelledby={`file-actions-${item.itemId}`}
                              onClick={(event) => {
                                if (event.target === event.currentTarget) setActionsFor(null);
                              }}
                            >
                            <Panel className="matter-section-dialog workspace-file-dialog">
                              <div className="matter-section-dialog-head">
                                <div>
                                  <p className="eyebrow">{t("Działania na pliku")}</p>
                                  <h2 id={`file-actions-${item.itemId}`} title={item.filename}>{item.filename}</h2>
                                  <small>{itemFolderLabel(item)}</small>
                                </div>
                                <Button variant="secondary" type="button" onClick={() => setActionsFor(null)}>
                                  {t("Zamknij")}
                                </Button>
                              </div>
                              <div
                                className="workspace-file-dialog-actions"
                                onClickCapture={(event) => {
                                  // An action that opens its own view (preview, key, deanonymizing) or ends the file closes this window.
                                  if ((event.target as HTMLElement).closest("button[data-closes]")) setTimeout(() => setActionsFor(null), 0);
                                }}
                              >
                            {canReidentify && processingFor(item)?.reviewed === false ? (
                              <Button variant="primary"
                                type="button"
                                disabled={busy}
                                title={t("Dokument nie został jeszcze zatwierdzony po podglądzie i nie trafi do modelu spoza komputera")}
                                data-closes="1"
                                onClick={() => showAnonymized(item, "marked")}
                              >
                                {t("Podgląd i zatwierdzenie")}
                              </Button>
                            ) : null}
                            {canReidentify && processingFor(item) && processingFor(item)!.anonymized !== false ? (
                              <>
                                <Button variant="secondary"
                                  type="button"
                                  disabled={busy}
                                  title={t("Symbole zastępcze i dane, które zastępują (tylko na tym komputerze)")}
                                  data-closes="1"
                                onClick={() => showAnonymized(item, "key")}
                                >
                                  {t("Klucz anonimizacji")}
                                </Button>
                              </>
                            ) : null}
                            {canProcess &&
                            item.kind === "UPLOAD" &&
                            // A file read without anonymization (a letter written in Claude with the
                            // case's symbols) can still be deanonymized.
                            (!processingFor(item) || processingFor(item)!.anonymized === false) &&
                            processedDocuments.length > 0 &&
                            /\.(txt|md|markdown|csv|tsv|docx|odt|xlsx|xlsm)$/i.test(item.filename) ? (
                              <Button variant="secondary"
                                type="button"
                                data-closes="1"
                                disabled={busy}
                                title={t("Plik z symbolami (np. pismo przygotowane w Claude): podstawia dane z kluczy dokumentów sprawy")}
                                onClick={() =>
                                  setFileDeanonymize({ itemId: item.itemId, documentId: processedDocuments.length > 1 ? ALL_CASE_KEYS : processedDocuments[0]!.documentId })
                                }
                              >
                                {t("Deanonimizuj plik")}
                              </Button>
                            ) : null}
                            {canPreview(item) && isDesktopShell() ? (
                              <Button variant="secondary" type="button" disabled={busy} data-closes="1"
                                onClick={() => void openInSystem(item)}>
                                {t("Otwórz w systemie")}
                              </Button>
                            ) : canPreview(item) ? (
                              <Button variant="secondary" type="button" disabled={busy} data-closes="1"
                                onClick={() => void download(item)}>
                                {t("Pobierz")}
                              </Button>
                            ) : null}

                            {canProcess && decided(item) ? (
                              <span className="workspace-process" role="status">
                                <small>{t("Kolejka:")} {queueStatusLabel(queue.find((entry) => entry.itemId === item.itemId)!, queue)}</small>
                                {queue.some((entry) => entry.itemId === item.itemId && entry.status === "QUEUED") ? (
                                  <Button variant="secondary" type="button" onClick={() => setQueue((current) => removeQueued(current, item.itemId))}>
                                    {t("Usuń z kolejki")}
                                  </Button>
                                ) : null}
                              </span>
                            ) : canProcess && canRunPrivacyPipeline(item) ? (
                              <span className="workspace-process">
                                {inQueue(item) ? (
                                  <small role="status">{queueStatusLabel(queue.find((entry) => entry.itemId === item.itemId)!, queue)}</small>
                                ) : null}
                                <SelectField
                                  aria-label={t("Sposób przetwarzania: {filename}", { filename: item.filename })}
                                  value={modeFor(item)}
                                  disabled={busy}
                                  title={DOCUMENT_PROCESSING_MODES.find((entry) => entry.mode === modeFor(item))?.title}
                                  onChange={(event) =>
                                    setModeByItem((current) => ({
                                      ...current,
                                      [item.itemId]: event.target.value as DocumentProcessingMode
                                    }))
                                  }
                                >
                                  {DOCUMENT_PROCESSING_MODES.map((entry) => (
                                    <option key={entry.mode} value={entry.mode} title={entry.title}>
                                      {entry.label}
                                    </option>
                                  ))}
                                </SelectField>
                                {caseFileCategory(item) === "RECORDING" ? (
                                  <SelectField
                                    aria-label={t("Liczba rozmówców: {filename}", { filename: item.filename })}
                                    value={String(speakersByItem[item.itemId] ?? -1)}
                                    disabled={busy}
                                    title={t("Podana liczba osób daje dokładniejszy podział na rozmówców")}
                                    onChange={(event) => applySpeakers([item], Number(event.target.value))}
                                  >
                                    {SPEAKER_CHOICES.map((choice) => (
                                      <option key={choice.value} value={choice.value}>
                                        {t(choice.label)}
                                      </option>
                                    ))}
                                  </SelectField>
                                ) : null}
                                {othersLike(item).length ? (
                                  <Button variant="ghost"
                                    type="button"
                                    className="workspace-apply-all"
                                    disabled={busy}
                                    title={t("Ustawia ten sam sposób przetwarzania{value} we wszystkich nieprzetworzonych plikach kategorii „{value2}”", { value: caseFileCategory(item) === "RECORDING" ? t(" i liczbę rozmówców") : "", value2: caseFileCategoryLabel(caseFileCategory(item)) })}
                                    onClick={() => applyLike(item)}
                                  >
                                    {t("Zastosuj do wszystkich tego typu ({count})", { count: othersLike(item).length })}
                                  </Button>
                                ) : null}
                                <Button variant="secondary"
                                  type="button"
                                  data-closes="1"
                                  disabled={busy}
                                  onClick={() => {
                                    const mode = modeFor(item);
                                    if (
                                      processingModeKeepsClearText(mode) &&
                                      !window.confirm(
                                        t("„{filename}” zostanie przetworzony bez anonimizacji. Wybrany do czatu trafi do modelu z danymi osobowymi w jawnej postaci. Kontynuować?", { filename: item.filename }) + "\n\n" + t("Plik po przetworzeniu wchodzi też do wiedzy sprawy: kolejne odpowiedzi w tej sprawie mogą korzystać z jego jawnego tekstu. Gdy wszystkie pliki sprawy dodasz bez anonimizacji, anonimizacja wyłącza się w całej sprawie: także Twoje wiadomości i projekty pism idą do modelu jawnie.")
                                      )
                                    ) {
                                      return;
                                    }
                                    // Read already (or first in the queue to read), then corrected right away.
                                    void processAll([item], true);
                                  }}
                                >
                                  {t("Przetwórz")}
                                </Button>
                              </span>
                            ) : null}
                            {canWrite ? (
                              <div className="workspace-item-end">
                              <label className="workspace-move" title={t("Przenieś do folderu")}>
                                {t("Folder")}
                                <SelectField
                                  value={workspace?.itemLocations[item.itemId] ?? ""}
                                  disabled={busy}
                                  aria-label={`Folder pliku ${item.filename}`}
                                  onChange={(event) => void run(async () => {
                                    await moveWorkspaceItem(caseId, item.itemId, event.target.value || null);
                                  })}
                                >
                                  <option value="">{t("Główny (")}{rootFolderName})</option>
                                  {folders.map((folder) => (
                                    <option key={folder.folderId} value={folder.folderId}>
                                      {folderPath(folder, folders)}
                                    </option>
                                  ))}
                                </SelectField>
                              </label>
                              <Button variant="danger"
                                type="button"
                                className="workspace-delete"
                                data-closes="1"
                                disabled={busy}
                                onClick={() => void run(async () => {
                                  if (!window.confirm(t("Usunąć plik „{filename}”?", { filename: item.filename }))) return;
                                  await deleteWorkspaceItem(caseId, item.itemId);
                                  if (preview?.item.itemId === item.itemId) setPreview(null);
                                })}
                              >
                                {t("Usuń")}
                              </Button>
                              </div>
                            ) : null}
                              </div>
                            </Panel>
                            </div>
                            ) : null}
                          </div>
                          </td>
                          </tr>
                          {fileDeanonymize?.itemId === item.itemId ? (
                          <tr className="workspace-file-subrow"><td colSpan={6}>
                            <div className="artifact-deanonymize">
                              <label>
                                {t("Klucz dokumentu źródłowego")}{" "}
                                <SelectField
                                  value={fileDeanonymize.documentId}
                                  onChange={(event) =>
                                    setFileDeanonymize({ itemId: item.itemId, documentId: event.target.value })
                                  }
                                >
                                  {processedDocuments.length > 1 ? (
                                    <option value={ALL_CASE_KEYS}>{t("Wszystkie klucze sprawy (automatycznie)")}</option>
                                  ) : null}
                                  {processedDocuments.map((entry) => (
                                    <option key={entry.documentId} value={entry.documentId}>{entry.filename}</option>
                                  ))}
                                </SelectField>
                              </label>
                              <Button variant="primary"
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void run(async () => {
                                    let result;
                                    try {
                                      result = await deanonymizeUpload(
                                        caseId,
                                        item.itemId,
                                        fileDeanonymize.documentId === ALL_CASE_KEYS
                                          ? processedDocuments.map((entry) => entry.documentId)
                                          : fileDeanonymize.documentId
                                      );
                                    } catch (error) {
                                      const code = error instanceof Error ? error.message : String(error);
                                      if (code === "FILE_DEANONYMIZATION_SCOPE_MISSING") {
                                        throw new Error(t("Plik zawiera symbole bez powiązania z dokumentem. Wyeksportuj ponownie wersję zanonimizowaną z właściwych akt i zachowaj pełne symbole w kopii."));
                                      }
                                      if (code === "FILE_DEANONYMIZATION_SCOPE_MISMATCH") {
                                        throw new Error(t("Symbole nie pasują do wybranej sprawy i dokumentu. Wybierz źródłowy dokument albo wyeksportuj jego aktualną wersję zanonimizowaną."));
                                      }
                                      throw error;
                                    }
                                    setFileDeanonymize(null);
                                    setNotice(
                                      t("Utworzono „{filename}”: przywrócono {restored} wartości.", { filename: result.upload.filename, restored: result.restored }) +
                                        (result.unresolved.length
                                          ? t(" Symbole spoza klucza zostały bez zmian: {value}.", { value: result.unresolved.join(", ") })
                                          : "")
                                    );
                                  })
                                }
                              >
                                {t("Deanonimizuj")}
                              </Button>
                              <Button variant="secondary" type="button" onClick={() => setFileDeanonymize(null)}>{t("Anuluj")}</Button>
                            </div>
                            </td></tr>
                          ) : null}
                        </Fragment>
                        ))
                    )}
                  </tbody>
                );
              })}
            </DataTable>
            </div>
          )}
        </section>
      </div>

      {canProcess && ownKeyDocuments.length > 0 && processedEntries.length > 1 ? (
        <p className="workspace-shared-key-note">
          {ownKeyDocuments.length} {t("dokument(y) mają osobny klucz sprzed wprowadzenia klucza sprawy, więc ta sama osoba może mieć w nich różne symbole.")}{" "}
          <Button variant="secondary" type="button" disabled={busy} onClick={() => void joinAllKeys()}>
            {t("Połącz klucze sprawy")}
          </Button>
          <small>
            {" "}{t("Dokumenty z symbolami utworzone wcześniej z tych plików deanonimizuj przed połączeniem.")}
          </small>
        </p>
      ) : null}

      {artifacts.length > 0 ? (
        <section className="workspace-artifacts" aria-label={t("Dokumenty utworzone przez model")}>
          <h4>{t("Dokumenty utworzone przez model")}</h4>
          <ul>
            {artifacts.map((artifact) => {
              const source = artifact.sourceArtifactId
                ? artifacts.find((entry) => entry.artifactId === artifact.sourceArtifactId)
                : undefined;
              const derived = artifacts.filter((entry) => entry.sourceArtifactId === artifact.artifactId);
              const item: WorkspaceItem = {
                kind: "ARTIFACT",
                itemId: artifact.artifactId,
                filename: artifact.filename,
                mediaType: artifact.mediaType,
                bytes: artifact.bytes,
                createdAt: artifact.createdAt,
                archive: false
              };
              return (
                <li key={artifact.artifactId}>
                  <div>
                    <strong>{artifact.filename}</strong>
                    <small>
                      {new Date(artifact.createdAt).toLocaleString(currentLocale())} · {bytesLabel(artifact.bytes)}
                    </small>
                    <small className="workspace-processing-status">
                      {artifact.sensitivity === "PROTECTED" ? (
                        <span className="anonymized-badge">{t("Z symbolami")}</span>
                      ) : (
                        <span className="anonymized-badge deanonymized-badge">{t("Deanonimizowany")}</span>
                      )}
                      {source ? t(" powstał z: {filename}", { filename: source.filename }) : ""}
                      {derived.length ? t(" · wersja z danymi: {value}", { value: derived.map((entry) => entry.filename).join(", ") }) : ""}
                    </small>
                  </div>
                  <div className="workspace-item-actions">
                    {canPreview(item) ? <Button variant="secondary" type="button" disabled={busy} onClick={() => void showPreview(item)}>{t("Podgląd")}</Button> : null}
                    {canPreview(item) && isDesktopShell() ? (
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => void openInSystem(item)}>
                        {t("Otwórz w systemie")}
                      </Button>
                    ) : canPreview(item) ? (
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => void download(item)}>
                        {t("Pobierz")}
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => setRenamingArtifact(artifact.artifactId)}>
                        {t("Zmień nazwę")}
                      </Button>
                    ) : null}
                    {canProcess && artifact.sensitivity === "PROTECTED" ? (
                      <Button variant="secondary" type="button" disabled={busy} onClick={() => setDeanonymizing(artifact.artifactId)}>
                        {t("Deanonimizuj")}
                      </Button>
                    ) : null}
                  </div>
                  {renamingArtifact === artifact.artifactId ? (
                    <ArtifactRenameForm
                      caseId={caseId}
                      artifactId={artifact.artifactId}
                      filename={artifact.filename}
                      onRenamed={(filename) => {
                        setRenamingArtifact(null);
                        setArtifacts((current) =>
                          current.map((entry) =>
                            entry.artifactId === artifact.artifactId ? { ...entry, filename } : entry
                          )
                        );
                        setNotice(t("Zmieniono nazwę na „{filename}”.", { filename: filename }));
                        onArtifactRenamed?.(artifact.artifactId, filename);
                      }}
                      onCancel={() => setRenamingArtifact(null)}
                    />
                  ) : null}
                  {deanonymizing === artifact.artifactId ? (
                    <ArtifactDeanonymize
                      caseId={caseId}
                      artifact={artifact}
                      onDone={(message) => {
                        setNotice(message);
                        void refresh();
                      }}
                      onCancel={() => setDeanonymizing(null)}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* The original and its anonymized version side by side: corrections checked against the source. */}
      <div className={preview && anonymized && preview.item.itemId === anonymized.item.itemId ? "workspace-side-by-side" : "workspace-preview-stack"}>
      {preview ? (
        <section className="workspace-preview" aria-label={t("Podgląd pliku")}>
          <div className="workspace-preview-head">
            <div>
              <strong>{preview.item.filename}</strong>
              <small>
                {preview.item.mediaType}
                {preview.page
                  ? t(" · trafienie na s. {page}", { page: preview.page })
                  : ""}
              </small>
            </div>
            <Button variant="secondary" type="button" onClick={() => setPreview(null)}>{t("Zamknij")}</Button>
          </div>
          {preview.text !== undefined ? (
            <TextFileEditor
              key={preview.item.itemId}
              filename={preview.item.filename}
              mediaType={preview.item.mediaType}
              initialText={preview.text}
              encoding={preview.encoding ?? "utf-8"}
              readOnly={!canProcess}
              onSave={saveEditedText}
            />
          ) : preview.document ? (
            <DocumentEditor
              key={preview.item.itemId}
              filename={preview.item.filename}
              format={documentFormatFor(preview.item.mediaType, preview.item.filename)}
              blocks={preview.document.blocks}
              readOnly={!canProcess}
              onSave={saveEditedDocument}
            />
          ) : preview.sheet ? (
            <SheetEditor
              key={preview.item.itemId}
              filename={preview.item.filename}
              format={sheetFormatFor(preview.item.mediaType, preview.item.filename)}
              model={preview.sheet}
              macros={/\.xlsm$/i.test(preview.item.filename) || preview.item.mediaType.includes("macroenabled")}
              readOnly={!canProcess}
              onSave={saveEditedSheet}
            />
          ) : preview.pdf ? (
            <>
              {canReidentify ? <PdfFormPanel
                key={`form-${preview.item.itemId}`}
                caseId={caseId}
                itemId={preview.item.itemId}
                filename={preview.item.filename}
                readOnly={!canProcess}
                onSave={saveNewFile}
              /> : null}
              <PdfPreview
                blob={preview.pdf}
                filename={preview.item.filename}
                {...(preview.page ? { initialPage: preview.page } : {})}
              />
            </>
          ) : preview.url ? (
            <img src={preview.url} alt={t("Podgląd {filename}", { filename: preview.item.filename })} />
          ) : (
            <p>
              {isDesktopShell() ? t("Brak bezpiecznego podglądu tego formatu. Użyj „Otwórz w systemie”.") : t("Brak podglądu tego formatu.")}
            </p>
          )}
        </section>
      ) : null}
      {canReidentify && anonymized ? (
        <AnonymizedDocumentView
          key={`${anonymized.documentId}-${anonymized.tab}`}
          caseId={caseId}
          documentId={anonymized.documentId}
          filename={anonymized.item.filename}
          {...(anonymized.item.itemId.startsWith("upload_") ? { uploadId: anonymized.item.itemId } : {})}
          readOnly={!canProcess}
          initialTab={anonymized.tab}
          onClose={() => setAnonymized(null)}
        />
      ) : null}
      </div>

      {knowledgeSearchError && documentSearch.trim().length >= 2 ? (
        <p className="workspace-search-note" role="status">
          {t("Nie można teraz przeszukać treści. Wpisz nazwę dokumentu albo spróbuj ponownie później.")}
          <InfoTip label={t("Szczegóły błędu wyszukiwania")}>{knowledgeSearchError}</InfoTip>
        </p>
      ) : null}
      {queue.length ? (() => {
        const summary = queueSummary(queue);
        const working = summary.running + summary.waiting > 0;
        const listed = working || queueOpen;
        return (
        <section className={listed ? "workspace-queue" : "workspace-queue is-folded"} aria-label={t("Kolejka przetwarzania")}>
          <header>
            <strong>
              {t("Kolejka przetwarzania ·")}{" "}
              {working
                ? t("w toku {running} · czeka {waiting} · do wyboru {toChoose} · do podglądu {ready}{value}", { running: summary.running, waiting: summary.waiting, toChoose: summary.toChoose, ready: summary.ready, value: summary.failed ? ` · błędy ${summary.failed}` : "" })
                : t("zakończono{choose}{ready}{failed}", {
                    choose: summary.toChoose ? ` · ${t("do wyboru {count}", { count: summary.toChoose })}` : "",
                    ready: summary.ready ? ` · ${t("do podglądu {count}", { count: summary.ready })}` : "",
                    failed: summary.failed ? ` · ${t("błędy {count}", { count: summary.failed })}` : ""
                  })}
            </strong>
            <InfoTip label={t("Co zrobić na etapie przetwarzania")}>
              {t("Podczas odczytu poczekaj. Przy „do wyboru” wskaż sposób przetwarzania pliku. Przy „do podglądu” sprawdź zakrycia i zatwierdź. Jeśli wystąpi błąd, przeczytaj komunikat przy pliku.")}
            </InfoTip>
            {working ? null : (
              <Button variant="secondary" type="button" aria-expanded={queueOpen} onClick={() => setQueueOpen((open) => !open)}>
                {queueOpen ? t("Ukryj") : t("Pokaż")}
              </Button>
            )}
            {queue.some((entry) => entry.status === "QUEUED") ? (
              <Button variant="secondary" type="button" onClick={() => setQueue(stopQueued)} title={t("Pliki czekające na OCR wypadają z kolejki; bieżący plik kończy się normalnie")}>
                {t("Zatrzymaj kolejkę")}
              </Button>
            ) : null}
            {queue.some((entry) => !isActiveEntry(entry)) ? (
              <Button variant="secondary" type="button" onClick={() => setQueue(clearFinished)}>
                {t("Wyczyść zakończone")}
              </Button>
            ) : null}
          </header>
          {canInstallDocumentComponents && queue.some((entry) => entry.status === "FAILED") ? <DocumentComponentsPanel /> : null}
          {listed ? (
          <ol>
            {queue.map((entry) => (
              <li key={entry.itemId} className={`workspace-queue-${entry.status.toLowerCase()}`}>
                <span>{entry.filename}</span>
                <small>{queueStatusLabel(entry, queue)}</small>
                {progressByItem[entry.itemId] ? (
                  <progress max={100} value={progressPercent(progressByItem[entry.itemId]!)} />
                ) : null}
                {entry.status === "FAILED" ? (
                  <>
                    <small className="chat-inline-error" role="alert">{entry.error || t("Nie udało się przetworzyć pliku. Dodaj go ponownie albo wybierz inny plik.")}</small>
                    {queuedItems.current.get(entry.itemId) ? (
                      <Button variant="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          const item = queuedItems.current.get(entry.itemId)!;
                          // A failed background read is read again; a confirmed file goes on as chosen.
                          if (entry.approved) void processAll([item]);
                          else {
                            setQueue((current) => current.filter((other) => other.itemId !== entry.itemId));
                            readInBackground([item]);
                          }
                        }}
                      >
                        {t("Ponów")}
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </li>
            ))}
          </ol>
          ) : null}
        </section>
        );
      })() : null}
      {notice ? <p className="workspace-notice">{notice}</p> : null}
      {privacyPreview ? (
        <PrivacyPreview
          {...privacyPreview.request}
          busy={busy}
          confirmError={previewError}
          onConfirm={(directives) => void confirmPrivacyPreview(directives)}
          onCancel={nextPreview}
        />
      ) : null}
      {error ? <p className="chat-inline-error" role="alert">{error}</p> : null}
      {error && canInstallDocumentComponents ? <DocumentComponentsPanel /> : null}
    </Panel>
  );
}
