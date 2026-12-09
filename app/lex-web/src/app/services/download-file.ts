import { chooseSavePath, isDesktopShell, saveToDownloads, saveToPath } from "../../api.js";
import { t } from "../../i18n";

// What happened to a download: the path it was saved to (desktop), false when the user cancelled
// the save dialog, null in a browser (the browser's own download).
export type SavedFile = string | false | null;

// Desktop: the WebView silently ignores <a download> of a blob URL, so the runtime writes the file.
// Where it goes is chosen in the native "Zapisz jako" dialog, as the place of an import is
// (user, 2026-12-08). A one-time file (a sensitive ticket already spent) is never lost: when the
// dialog is cancelled it goes to Downloads, as before.
export async function downloadBlob(
  blob: Blob,
  filename: string,
  options: { oneTime?: boolean } = {}
): Promise<SavedFile> {
  if (isDesktopShell()) {
    const target = await chooseSavePath(filename, saveFilter(filename)).catch(() => null);
    if (target) return (await saveToPath(blob, target)).path;
    if (options.oneTime) return (await saveToDownloads(blob, filename)).path;
    return false;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking at once can cancel the download before the browser reads the blob.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

// The status line after a download: the saved path, the cancelled dialog, or the browser's download.
export function savedMessage(saved: SavedFile, inBrowser: string): string {
  if (saved === false) return t("Anulowano zapis.");
  return saved ? t("Zapisano: {path}", { path: saved }) : inBrowser;
}

export function saveFilter(filename: string, name?: string): { name: string; extensions: string[] } | undefined {
  const extension = /\.([A-Za-z0-9]{1,10})$/.exec(filename)?.[1]?.toLowerCase();
  return extension ? { name: name ?? extension.toUpperCase(), extensions: [extension] } : undefined;
}
