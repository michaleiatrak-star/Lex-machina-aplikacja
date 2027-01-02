import { guideSignal } from "../help/guide-catalog";
import { Button } from "../../ui/primitives/controls";
import { t } from "../../i18n";
import { useEffect, useId, useRef, useState } from "react";
import {
  downloadGeneratedArtifact,
  getProcessPleadingDraft,
  isDesktopShell,
  saveProcessPleadingDraft,
  listCaseArtifacts,
  uploadCaseFile,
  type CaseArtifact
} from "../../api.js";
import { ArtifactDeanonymize } from "../documents/ArtifactDeanonymize.js";
import { ArtifactRenameForm } from "../documents/ArtifactRenameForm.js";
import { DocumentEditor } from "../documents/DocumentEditor.js";
import { downloadBlob, savedMessage } from "../../app/services/download-file.js";
import { readyFileCardId } from "./ReadyFiles.js";
import { blocksToText, layoutNote } from "../documents/office-editing.js";
import {
  downloadWorkspaceItem,
  getEditableItem,
  openWorkspaceItemInSystem,
  renderEditable,
  type EditableBlock,
  type GeneratedDocumentRef
} from "../../app/services/workspace-client.js";

type CardAction = "download" | "preview" | "edited" | "word" | "deanonymize";

// A document generated in a chat message, shown like a file in a chat app:
// download, preview in place, open in Word (desktop) and machine deanonymization
// of the alias symbols (the password confirms, values come from the case key).
export function ChatDocumentCard(props: {
  caseId: string;
  document: GeneratedDocumentRef;
  canWrite: boolean;
  canReidentify: boolean;
  canPreview: boolean;
  canDownload: boolean;
  guideDownload?: boolean;
  // Current name from the case files; the thread keeps the name from generation.
  filename?: string;
  onRenamed?: (artifactId: string, filename: string) => void;
}) {
  const { caseId, document } = props;
  const filename = props.filename ?? document.filename;
  const [renaming, setRenaming] = useState(false);
  // Each button waits only for its own work: opening in Word blocked the preview and the download too
  // (user 2026-12-24).
  const [running, setRunning] = useState<ReadonlySet<CardAction>>(new Set());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<EditableBlock[] | null>(null);
  // The file as read once: a generated file never changes, and reading it again took several seconds.
  const loadedBlocks = useRef<EditableBlock[] | null>(null);
  // A pleading read in the chat column took a third of the screen (Krzysztof's report, 2026-12-24).
  const [wide, setWide] = useState(false);
  const previewId = useId();
  const previewRef = useRef<HTMLElement>(null);
  const previewButtonRef = useRef<HTMLButtonElement>(null);
  const [deanonymize, setDeanonymize] = useState<CaseArtifact | null>(null);
  // The last edited version saved in the case files (download without re-rendering).
  const [edited, setEdited] = useState<{ blob: Blob; filename: string } | null>(null);

  useEffect(() => {
    if (preview) previewRef.current?.focus();
  }, [preview]);

  // Editing: the edited document is rendered by the runtime and stored in the case
  // files as a new file; the generated original stays unchanged.
  async function saveEdited(
    filename: string,
    format: "docx" | "odt" | "pdf",
    blocks: EditableBlock[],
    options: { trackChanges?: boolean } = {}
  ): Promise<string> {
    // Tracked changes against the generated document as it was opened.
    const baseline = options.trackChanges && format === "docx" && preview ? { kind: "document" as const, blocks: preview } : undefined;
    const { blob, layout } = await renderEditable(caseId, {
      format,
      model: { kind: "document", blocks },
      ...(baseline ? { trackChanges: { baseline } } : {}),
      ...(format === "docx" ? { sourceItemId: document.artifactId } : {})
    });
    await uploadCaseFile(caseId, new File([blob], filename, { type: blob.type }));
    setEdited({ blob, filename });
    setStatus(t("Wersja edytowana „{filename}” zapisana w aktach sprawy.", { filename: filename }));
    return layoutNote(layout);
  }

  // A pleading file from the process pipeline: the edited text can become the
  // pipeline's draft (not a case file, so it is not counted as evidence).
  const pleading = /^LexMachina-pismo-procesowe/u.test(document.filename);
  async function useAsPleadingDraft(blocks: EditableBlock[], change: "MINOR" | "SUBSTANTIVE"): Promise<string> {
    if (document.tokenized) {
      throw new Error(
        t("plik zawiera symbole danych osobowych — popraw tekst w panelu pisma („Edytuj projekt”)")
      );
    }
    const text = blocksToText(blocks).replace(/^PROJEKT – NIE SKŁADAĆ[^\n]*\n+/u, "");
    const current = await getProcessPleadingDraft(caseId);
    await saveProcessPleadingDraft(caseId, { text, change, expectedRevision: current.draft?.revision ?? 0 });
    return change === "SUBSTANTIVE"
      ? t("Zapisano jako projekt pisma. Zmiana merytoryczna: proces wraca do W2 (atak na projekt i kontrole W3).")
      : t("Zapisano jako projekt pisma (drobna poprawka; zamknięte kontrole zostają).");
  }

  async function run(name: CardAction, action: () => Promise<void>): Promise<void> {
    if (running.has(name)) return;
    setRunning((current) => new Set(current).add(name));
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setRunning((current) => new Set([...current].filter((item) => item !== name)));
    }
  }

  return (
    <div className="chat-document-card" id={readyFileCardId(document.artifactId)}>
      <div className="chat-document-card-head">
        <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
          <path
            d="M6 2h8l4 4v16H6z M14 2v4h4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <div>
          <strong>{filename}</strong>
          <small>
            {document.stage === "DRAFT"
              ? "Szkic · "
              : document.stage === "FINAL"
                ? "Gotowy dokument · "
                : ""}
            {document.format.toUpperCase()}
            {document.tokenized ? t(" · z symbolami danych osobowych") : ""}
          </small>
        </div>
      </div>
      <div className="chat-document-card-actions">
        {props.canDownload ? <Button
          type="button"
          disabled={running.has("download")}
          data-help-target={props.guideDownload ? "pleading-file" : undefined}
          onClick={() =>
            void run("download", async () => {
              // A pleading or contract file already holds the case's data (CLEAR_PII): the protected
              // download refuses it, and its one-time ticket lasts a minute.
              const blob = props.canReidentify
                ? await downloadWorkspaceItem(caseId, document.artifactId)
                : await downloadGeneratedArtifact(caseId, document.artifactId);
              const saved = await downloadBlob(blob, filename);
              if (props.guideDownload) guideSignal("pleading-file-downloaded");
              setStatus(savedMessage(saved, t("Pobieranie rozpoczęte.")));
            })
          }
        >
          {t("Pobierz")}
        </Button> : null}
        {props.canPreview ? <Button
          type="button"
          disabled={running.has("preview")}
          ref={previewButtonRef}
          aria-controls={preview ? previewId : undefined}
          aria-expanded={Boolean(preview)}
          onClick={() =>
            void run("preview", async () => {
              if (preview) {
                setPreview(null);
                return;
              }
              if (!loadedBlocks.current) {
                const editable = await getEditableItem(caseId, document.artifactId);
                if (editable.model.kind !== "document") throw new Error("PREVIEW_UNSUPPORTED");
                loadedBlocks.current = editable.model.blocks;
              }
              setPreview(loadedBlocks.current);
            })
          }
        >
          {running.has("preview") ? t("Otwieram…") : preview ? t("Zwiń podgląd") : props.canWrite && props.canReidentify ? t("Podgląd i edycja") : t("Podgląd")}
        </Button> : null}
        {edited && props.canReidentify ? (
          <Button
            type="button"
            disabled={running.has("edited")}
            onClick={() =>
              void run("edited", async () => {
                const saved = await downloadBlob(edited.blob, edited.filename);
                setStatus(savedMessage(saved, t("Pobieranie rozpoczęte.")));
              })
            }
          >
            {t("Pobierz wersję edytowaną")}
          </Button>
        ) : null}
        {props.canPreview && isDesktopShell() ? (
          <Button
            type="button"
            disabled={running.has("word")}
            onClick={() => void run("word", () => openWorkspaceItemInSystem(caseId, document.artifactId))}
          >
            {running.has("word") ? t("Otwieram…") : t("Otwórz w Wordzie")}
          </Button>
        ) : null}
        {props.canWrite ? (
          <Button type="button" onClick={() => setRenaming((value) => !value)}>
            {t("Zmień nazwę")}
          </Button>
        ) : null}
        {document.tokenized && props.canWrite && props.canReidentify ? (
          <Button
            type="button"
            disabled={running.has("deanonymize")}
            onClick={() =>
              void run("deanonymize", async () => {
                if (deanonymize) {
                  setDeanonymize(null);
                  return;
                }
                const artifact = (await listCaseArtifacts(caseId))
                  .find((item) => item.artifactId === document.artifactId);
                if (!artifact) throw new Error("ARTIFACT_NOT_FOUND");
                setDeanonymize(artifact);
              })
            }
          >
            {t("Deanonimizuj")}
          </Button>
        ) : null}
      </div>
      {renaming ? (
        <ArtifactRenameForm
          caseId={caseId}
          artifactId={document.artifactId}
          filename={filename}
          onRenamed={(next) => {
            setRenaming(false);
            setStatus(t("Zmieniono nazwę na „{next}”.", { next: next }));
            props.onRenamed?.(document.artifactId, next);
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : null}
      {status ? <p className="chat-inline-success">{status}</p> : null}
      {error ? <p className="chat-inline-error">{error}</p> : null}
      {deanonymize ? (
        <ArtifactDeanonymize
          caseId={caseId}
          artifact={deanonymize}
          // Stays open: after finalizing it offers the one-time download of the
          // deanonymized file; "Zamknij" closes it.
          onDone={(message) => setStatus(message)}
          onCancel={() => setDeanonymize(null)}
        />
      ) : null}
      {preview && props.canPreview ? (
        <section id={previewId} ref={previewRef} tabIndex={-1} className={wide ? "chat-document-preview editor-workbench-preview is-wide" : "chat-document-preview editor-workbench-preview"} aria-label={filename} onKeyDown={(event) => {
          if (wide && event.key === "Escape" && !event.defaultPrevented) setWide(false);
        }}>
          <div className="editor-workbench-preview-nav">
            <Button variant="secondary" type="button" aria-pressed={wide} onClick={() => setWide((value) => !value)}>
              {wide ? t("Zmniejsz podgląd") : t("Czytaj na całym ekranie")}
            </Button>
            <Button variant="link" type="button" onClick={() => {
              setWide(false);
              setPreview(null);
              previewButtonRef.current?.focus();
            }}>
              {t("Wróć do karty pliku")}
            </Button>
          </div>
          <DocumentEditor
            filename={filename}
            format={document.format}
            blocks={preview}
            readOnly={!props.canWrite || !props.canReidentify}
            onSave={saveEdited}
            {...(pleading && props.canReidentify
              ? {
                  extraActions: [
                    {
                      label: t("Użyj jako projekt pisma (drobna poprawka)"),
                      title: t("literówki, styl, układ — zamknięte kontrole zostają"),
                      run: (blocks: EditableBlock[]) => useAsPleadingDraft(blocks, "MINOR")
                    },
                    {
                      label: t("Użyj jako projekt pisma (zmiana merytoryczna)"),
                      title: t("fakty, żądania, podstawa prawna — proces wraca do W2"),
                      run: (blocks: EditableBlock[]) => useAsPleadingDraft(blocks, "SUBSTANTIVE")
                    }
                  ]
                }
              : {})}
          />
        </section>
      ) : null}
    </div>
  );
}
