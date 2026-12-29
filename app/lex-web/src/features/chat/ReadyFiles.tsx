import { useState } from "react";
import { downloadGeneratedArtifact, isDesktopShell, type CaseArtifact } from "../../api.js";
import { downloadBlob, savedMessage } from "../../app/services/download-file.js";
import { downloadWorkspaceItem, openWorkspaceItemInSystem, type GeneratedDocumentRef } from "../../app/services/workspace-client.js";
import { currentLocale, t } from "../../i18n";
import { Button } from "../../ui/primitives/controls";

export type ReadyFile = CaseArtifact & { stage?: "DRAFT" | "FINAL"; inThread: boolean };

/**
 * Files made in this case, newest first. A version with symbols gives way to the version with the
 * data made from it; a person without access to the data sees only the version with symbols.
 */
export function readyFiles(
  artifacts: readonly CaseArtifact[],
  messages: ReadonlyArray<{ generatedDocument?: GeneratedDocumentRef }>,
  canReadOriginals: boolean
): ReadyFile[] {
  const cards = new Map(messages.flatMap((message) => (message.generatedDocument ? [[message.generatedDocument.artifactId, message.generatedDocument] as const] : [])));
  const replaced = new Set(canReadOriginals ? artifacts.map((item) => item.sourceArtifactId).filter(Boolean) : []);
  return artifacts
    .filter((item) => (canReadOriginals ? !replaced.has(item.artifactId) : item.sensitivity === "PROTECTED"))
    .map((item) => {
      const card = cards.get(item.artifactId) ?? (item.sourceArtifactId ? cards.get(item.sourceArtifactId) : undefined);
      return { ...item, inThread: cards.has(item.artifactId), ...(card?.stage ? { stage: card.stage } : {}) };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** A file made since the list was last read for the same case: the panel shows it at once. */
export function hasNewFile(before: { caseId: string; ids: ReadonlySet<string> } | null, caseId: string, artifacts: readonly CaseArtifact[]): boolean {
  return before?.caseId === caseId && artifacts.some((item) => !before.ids.has(item.artifactId));
}

export const readyFileCardId = (artifactId: string) => `chat-file-${artifactId}`;

const SHOWN = 5;

export function ReadyFiles({ caseId, files, canReadOriginals }: { caseId: string; files: ReadyFile[]; canReadOriginals: boolean }) {
  const [busy, setBusy] = useState("");
  const [all, setAll] = useState(false);
  const [note, setNote] = useState<{ text: string; error?: true } | null>(null);
  if (!files.length) return null;
  async function run(file: ReadyFile, action: () => Promise<string>): Promise<void> {
    setBusy(file.artifactId);
    setNote(null);
    try {
      const text = await action();
      if (text) setNote({ text });
    } catch (failure) {
      setNote({ text: failure instanceof Error ? failure.message : String(failure), error: true });
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="chat-ready-files" aria-label={t("Gotowe pliki")}>
      <strong>{t("Gotowe pliki ({count})", { count: String(files.length) })}</strong>
      <ul>
        {(all ? files : files.slice(0, SHOWN)).map((file) => (
          <li key={file.artifactId}>
            <span className="chat-ready-file-name" title={file.filename}>{file.filename}</span>
            <small>
              {file.stage === "DRAFT" ? `${t("Szkic")} · ` : file.stage === "FINAL" ? `${t("Gotowy dokument")} · ` : ""}
              {new Date(file.createdAt).toLocaleString(currentLocale(), { dateStyle: "short", timeStyle: "short" })}
              {file.sensitivity === "PROTECTED" ? t(" · z symbolami danych osobowych") : ""}
            </small>
            <div className="chat-ready-file-actions">
              <Button variant="secondary" type="button" disabled={busy === file.artifactId} aria-label={t("Pobierz plik {filename}", { filename: file.filename })}
                onClick={() => void run(file, async () => {
                  const blob = canReadOriginals ? await downloadWorkspaceItem(caseId, file.artifactId) : await downloadGeneratedArtifact(caseId, file.artifactId);
                  return savedMessage(await downloadBlob(blob, file.filename), t("Pobieranie rozpoczęte."));
                })}
              >
                {t("Pobierz")}
              </Button>
              {isDesktopShell() ? (
                <Button variant="secondary" type="button" disabled={busy === file.artifactId}
                  onClick={() => void run(file, async () => {
                    await openWorkspaceItemInSystem(caseId, file.artifactId);
                    return "";
                  })}
                >
                  {t("Otwórz")}
                </Button>
              ) : null}
              {file.inThread ? (
                <Button variant="link" type="button"
                  onClick={() => {
                    const card = document.getElementById(readyFileCardId(file.artifactId));
                    if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
                    else setNote({ text: t("Karta pliku jest we wcześniejszej części rozmowy.") });
                  }}
                >
                  {t("Pokaż w rozmowie")}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {files.length > SHOWN ? (
        <Button variant="link" type="button" onClick={() => setAll((value) => !value)}>
          {all ? t("Pokaż mniej") : t("Pokaż wszystkie ({count})", { count: String(files.length) })}
        </Button>
      ) : null}
      {note ? <p className={note.error ? "chat-inline-error" : "chat-inline-success"} role="status">{note.text}</p> : null}
    </section>
  );
}
