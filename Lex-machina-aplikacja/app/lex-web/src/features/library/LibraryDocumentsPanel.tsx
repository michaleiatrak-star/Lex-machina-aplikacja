import { DataTable } from "../../ui/layout/DataTable";
import { WorkspacePage } from "../../ui/layout/WorkspacePage";
import { PageHeader } from "../../ui/layout/PageHeader";
import { useEffect, useRef, useState } from "react";
import {
  createFirmKnowledgeWorkspace,
  getProtectedDocumentText,
  listCaseFiles,
  type AuthenticatedUser,
  type CaseListItem,
  type CaseFilesResponse,
} from "../../api";
import {
  getWorkspace,
  getEditableItem,
  previewWorkspaceItem,
  inheritedFolderPurpose,
  type WorkspaceResponse,
  type WorkspaceItem,
  type EditableDocument,
  type EditableSheets,
} from "../../app/services/workspace-client";
import { type FilePick } from "../documents/file-pick-tree";
import { PdfPreview } from "../documents/PdfPreview";
import { DocumentEditor } from "../documents/DocumentEditor";
import { SheetEditor } from "../documents/SheetEditor";
import { documentFormatFor, sheetFormatFor } from "../documents/office-editing";
import { decodeTextFile } from "../documents/text-editing";
import { t } from "../../i18n";
import { InfoTip } from "../../ui/feedback/InfoTip";
import { Button, TextInput } from "../../ui/primitives/controls";
import { ChoiceSelect } from "../../ui/primitives/ChoiceSelect";
import "./library-search.css";

type Preview = {
  item: WorkspaceItem;
  pdf?: Blob;
  text?: string;
  url?: string;
  image?: boolean;
  document?: EditableDocument;
  sheet?: EditableSheets;
};

export function libraryItemPick(
  item: WorkspaceItem,
  files: CaseFilesResponse,
  canReadOriginals = true,
): FilePick | null {
  if (item.kind === "TEMPLATE")
    return { kind: "template", templateId: item.itemId };
  const processing = files.uploads.find(
    (upload) => upload.uploadId === item.itemId,
  )?.processing;
  return item.kind === "UPLOAD" && processing?.chunkIndices.length && (canReadOriginals || processing.shareableMaskedText)
    ? {
        kind: "document",
        documentId: processing.documentId,
        chunkIndices: processing.chunkIndices,
        ...(processing.shareableMaskedText ? { shareableMaskedText: true } : {}),
      }
    : null;
}

/** The firm's shared library, never a list of another matter's files. */
export function LibraryDocumentsPanel({
  workspace,
  user,
  currentCase,
  onWorkspaceChange,
  onManage,
  onUse,
}: {
  workspace: CaseListItem | null;
  user: AuthenticatedUser;
  currentCase: CaseListItem | undefined;
  onWorkspaceChange: (workspace: CaseListItem) => void;
  onManage: () => void;
  onUse: (pick: FilePick, name: string) => void;
}) {
  const [data, setData] = useState<WorkspaceResponse | null>(null);
  const [files, setFiles] = useState<CaseFilesResponse | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const request = useRef(0);
  const reader = useRef<HTMLElement>(null);
  const canReadOriginals = workspace?.canReidentify === true;
  const canAnalyzeFirm = workspace && ["OWNER", "EDITOR", "ANALYST"].includes(workspace.role);
  const protectedDocumentId = (item: WorkspaceItem) => canAnalyzeFirm && item.kind === "UPLOAD"
    ? files?.uploads.find((file) => file.uploadId === item.itemId && file.processing?.shareableMaskedText)?.processing?.documentId
    : undefined;
  const canOpen = (item: WorkspaceItem) =>
    item.kind === "TEMPLATE" || canReadOriginals || Boolean(protectedDocumentId(item));
  const canUse = Boolean(
    currentCase &&
    !currentCase.archivedAt &&
    ["OWNER", "EDITOR", "ANALYST"].includes(currentCase.role) &&
    workspace &&
    ["OWNER", "EDITOR", "ANALYST"].includes(workspace.role),
  );
  const canWrite = Boolean(
    user.appRole === "ADMIN" &&
    workspace &&
    !workspace.archivedAt &&
    ["OWNER", "EDITOR"].includes(workspace.role),
  );

  useEffect(() => {
    let cancelled = false;
    request.current += 1;
    setData(null);
    setFiles(null);
    setError("");
    setPreview(null);
    setPreviewBusy(false);
    setLoading(false);
    setCreating(false);
    const cancel = () => {
      cancelled = true;
      request.current += 1;
    };
    if (!workspace) return cancel;
    setLoading(true);
    Promise.all([
      getWorkspace(workspace.caseId),
      listCaseFiles(workspace.caseId),
    ])
      .then(([next, loadedFiles]) => {
        if (!cancelled) {
          setData(next);
          setFiles(loadedFiles);
        }
      })
      .catch((failure) => {
        if (!cancelled)
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return cancel;
  }, [
    workspace?.caseId,
    workspace?.role,
    workspace?.archivedAt,
    user.appRole,
    attempt,
  ]);
  useEffect(
    () => () => {
      if (preview?.url) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  useEffect(() => {
    if (preview) reader.current?.focus();
  }, [preview?.item.itemId]);

  async function create() {
    const generation = ++request.current;
    setCreating(true);
    setError("");
    try {
      const result = await createFirmKnowledgeWorkspace();
      if (generation === request.current && result.workspace)
        onWorkspaceChange(result.workspace);
    } catch (failure) {
      if (generation === request.current)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (generation === request.current) setCreating(false);
    }
  }
  async function open(item: WorkspaceItem) {
    if (!workspace || !canOpen(item)) return;
    const generation = ++request.current;
    setPreviewBusy(true);
    setError("");
    setPreview({ item });
    try {
      const protectedId = !canReadOriginals && protectedDocumentId(item);
      if (protectedId) {
        const result = await getProtectedDocumentText(workspace.caseId, protectedId);
        if (generation === request.current) {
          setPreview({ item, text: result.chunks.map((chunk) => chunk.text).join("\n\n") });
        }
      } else if (/\.(docx|odt|xlsx|xlsm|csv|tsv)$/i.test(item.filename)) {
        const result = await getEditableItem(workspace.caseId, item.itemId);
        if (generation !== request.current) return;
        setPreview(
          result.model.kind === "document"
            ? { item, document: result.model }
            : { item, sheet: result.model },
        );
      } else {
        const result = await previewWorkspaceItem(
          workspace.caseId,
          item.itemId,
        );
        if (generation !== request.current) return;
        if (result.mediaType.includes("pdf") || /\.pdf$/i.test(item.filename))
          setPreview({ item, pdf: result.blob });
        else if (result.mediaType.startsWith("image/"))
          setPreview({
            item,
            image: true,
            url: URL.createObjectURL(result.blob),
          });
        else if (
          result.mediaType.startsWith("text/") ||
          /\.(txt|md|json|xml|log)$/i.test(item.filename)
        ) {
          const text = decodeTextFile(
            new Uint8Array(await result.blob.arrayBuffer()),
          ).text;
          if (generation === request.current) setPreview({ item, text });
        } else setPreview({ item, url: URL.createObjectURL(result.blob) });
      }
    } catch (failure) {
      if (generation === request.current)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (generation === request.current) setPreviewBusy(false);
    }
  }
  const items = (data?.items ?? []).filter(
    (item) =>
      !item.archive && (item.kind === "UPLOAD" || item.kind === "TEMPLATE"),
  );
  const visible = items.filter(
    (item) =>
      item.filename
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()) &&
      (!kind ||
        (kind === "templates"
          ? item.kind === "TEMPLATE" ||
            inheritedFolderPurpose(
              data!.folders,
              data!.itemLocations[item.itemId] ?? null,
            ) === "TEMPLATES"
          : item.filename.toLowerCase().endsWith(`.${kind}`))),
  );
  const close = () => {
    request.current += 1;
    setPreviewBusy(false);
    setPreview(null);
    setError("");
  };
  const pick = preview && canOpen(preview.item) && files ? libraryItemPick(preview.item, files, canReadOriginals) : null;

  return (
    <WorkspacePage
      className="library-documents"
      aria-label={t("Dokumenty kancelarii")}
      aria-busy={loading || creating || previewBusy}
    >
      <PageHeader
        title={t("Dokumenty kancelarii")}
        titleAside={
          <InfoTip label={t("Zakres biblioteki")}>
            {t(
              "Wspólne wzory i materiały kancelarii. Pliki poszczególnych spraw znajdziesz w ich aktach.",
            )}
          </InfoTip>
        }
      >
        {canWrite ? (
          <Button type="button" variant="primary" onClick={onManage}>
            {t("Dodaj dokument")}
          </Button>
        ) : null}
      </PageHeader>
      <div className="library-documents-body">
        {error ? (
          <div role="alert" className="alert alert-error">
            {error}
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                close();
                setAttempt((value) => value + 1);
              }}
            >
              {t("Spróbuj ponownie")}
            </Button>
          </div>
        ) : null}
        {!workspace ? (
          <div className="library-documents-empty">
            <h3>{t("Zbierz wzory i wiedzę w jednym miejscu")}</h3>
            <p>
              {t(
                "Biblioteka kancelarii nie została jeszcze utworzona lub nie masz do niej dostępu.",
              )}
            </p>
            {user.appRole === "ADMIN" ? (
              <Button
                type="button"
                disabled={creating}
                variant="primary"
                onClick={() => void create()}
              >
                {creating ? t("Tworzę…") : t("Utwórz bibliotekę kancelarii")}
              </Button>
            ) : (
              <p>{t("Poproś administratora kancelarii o dostęp.")}</p>
            )}
          </div>
        ) : loading ? (
          <p role="status">{t("Wczytywanie dokumentów…")}</p>
        ) : !data ? null : preview && canOpen(preview.item) ? (
          <section
            ref={reader}
            tabIndex={-1}
            className="library-document-reader"
            aria-label={preview.item.filename}
          >
            <header>
              <Button type="button" variant="secondary" onClick={close}>
                {t("← Biblioteka")}
              </Button>
              <h3>{preview.item.filename}</h3>
              {pick && canUse ? (
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => onUse(pick, preview.item.filename)}
                >
                  {t("Wykorzystaj w sprawie")}
                </Button>
              ) : null}
            </header>
            {previewBusy ? (
              <p role="status">{t("Wczytywanie dokumentu…")}</p>
            ) : preview.pdf ? (
              <PdfPreview blob={preview.pdf} filename={preview.item.filename} />
            ) : preview.document ? (
              <DocumentEditor
                filename={preview.item.filename}
                format={documentFormatFor(
                  preview.item.mediaType,
                  preview.item.filename,
                )}
                blocks={preview.document.blocks}
                readOnly
                onSave={async () => {}}
              />
            ) : preview.sheet ? (
              <SheetEditor
                filename={preview.item.filename}
                format={sheetFormatFor(
                  preview.item.mediaType,
                  preview.item.filename,
                )}
                model={preview.sheet}
                macros={/\.xlsm$/i.test(preview.item.filename)}
                readOnly
                onSave={async () => {}}
              />
            ) : preview.text !== undefined ? (
              <pre>{preview.text}</pre>
            ) : preview.image ? (
              <img src={preview.url} alt={preview.item.filename} />
            ) : preview.url ? (
              <p>
                <a href={preview.url} download={preview.item.filename}>
                  {t("Pobierz dokument")}
                </a>
              </p>
            ) : null}
          </section>
        ) : (
          <>
            {items.length ? (
              <>
                <div className="library-documents-toolbar">
                  <TextInput
                    type="search"
                    aria-label={t("Szukaj w bibliotece")}
                    placeholder={t("Szukaj dokumentu…")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <ChoiceSelect
                    hideLabel
                    label={t("Format dokumentu")}
                    value={kind}
                    onValueChange={setKind}
                    options={[
                      { value: "", label: t("Wszystkie formaty") },
                      { value: "templates", label: t("Wzory") },
                      ...["PDF", "DOCX", "ODT", "TXT"].map((format) => ({
                        value: format.toLowerCase(),
                        label: format,
                      })),
                    ]}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setAttempt((value) => value + 1)}
                  >
                    {t("Odśwież")}
                  </Button>
                </div>
                <p className="library-documents-scope">
                  {canUse ? (
                    <>
                      {t("Sprawa:")}{" "}
                      <strong>
                        {currentCase?.displayName ?? currentCase?.caseId}
                      </strong>
                      <InfoTip label={t("Jak wykorzystać dokument w sprawie")}>
                        {t(
                          "Wykorzystaj w sprawie dołącza materiał kancelarii do następnej wiadomości w wybranej sprawie. Nic nie jest wysyłane przed zatwierdzeniem wiadomości.",
                        )}
                      </InfoTip>
                    </>
                  ) : (
                    <>
                      {t("Wybierz aktywną sprawę")}
                      <InfoTip
                        label={t("Dlaczego nie mogę dołączyć dokumentu")}
                      >
                        {t(
                          "Aby wykorzystać materiał, otwórz aktywną sprawę z uprawnieniem do analizy.",
                        )}
                      </InfoTip>
                    </>
                  )}
                </p>
                <div className="library-documents-table">
                  <DataTable>
                    <thead>
                      <tr>
                        <th>{t("Dokument")}</th>
                        <th>{t("Rodzaj")}</th>
                        <th>
                          <span className="sr-only">{t("Działania")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((item) => {
                        const selection = files && canOpen(item)
                          ? libraryItemPick(item, files, canReadOriginals)
                          : null;
                        const folder = data.folders.find(
                          (folder) =>
                            folder.folderId === data.itemLocations[item.itemId],
                        );
                        return (
                          <tr key={item.itemId}>
                            <td>
                              {canOpen(item) ? <Button
                                type="button"
                                variant="secondary"
                                className="library-document-name"
                                onClick={() => void open(item)}
                              >
                                {item.filename}
                              </Button> : <strong>{item.filename}</strong>}
                              {folder ? <small>{folder.name}</small> : null}
                            </td>
                            <td>
                              {item.kind === "TEMPLATE"
                                ? t("Wzór kancelarii")
                                : t("Dokument kancelarii")}
                            </td>
                            <td>
                              {!canOpen(item) ? (
                                <small>{t("Wersje źródłowe wymagają uprawnienia do danych oryginalnych.")}</small>
                              ) : selection ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  disabled={!canUse}
                                  onClick={() =>
                                    onUse(selection, item.filename)
                                  }
                                >
                                  {t("Wykorzystaj w sprawie")}
                                </Button>
                              ) : (
                                <>
                                  <small>
                                    {t("Wymaga odczytania przed analizą")}
                                  </small>
                                  {canWrite ? (
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={onManage}
                                    >
                                      {t("Przygotuj dokument")}
                                    </Button>
                                  ) : null}
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </DataTable>
                  {visible.length === 0 ? (
                    <p role="status" className="library-documents-empty">
                      {t("Nie znaleziono pasujących dokumentów")}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="library-documents-empty">
                <h3>{t("Dodaj pierwszy dokument kancelarii")}</h3>
                <p>
                  {t(
                    "Tutaj pojawią się Twoje wzory i materiały. Po dodaniu dokumentu możesz go otworzyć i przygotować do użycia w sprawie.",
                  )}
                </p>
                {canWrite ? (
                  <Button type="button" variant="primary" onClick={onManage}>
                    {t("Dodaj dokument")}
                  </Button>
                ) : (
                  <p>
                    {t("Poproś właściciela biblioteki o dodanie materiałów.")}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </WorkspacePage>
  );
}
