import type { DocumentAttachmentSelection } from "../../api.js";

export type PickedDocument = DocumentAttachmentSelection & { shareableMaskedText?: boolean };
type CaseFile = { processing?: { documentId: string; chunkIndices: number[]; shareableMaskedText?: boolean } };

/**
 * The picks after the case is opened again: the saved ones still among the case's readable files, with their
 * parts as they are now, after whatever was attached in the meantime. A deleted or unread file does not come back.
 */
export function restoredPicks<F extends CaseFile>(current: readonly PickedDocument[], savedIds: readonly string[], caseId: string, files: readonly F[], readable: (file: F) => boolean): PickedDocument[] {
  const taken = new Set(current.map((item) => item.documentId));
  const back = savedIds.flatMap((documentId) => {
    const file = files.find((item) => item.processing?.documentId === documentId);
    if (!file?.processing?.chunkIndices.length || taken.has(documentId) || !readable(file)) return [];
    return [{ caseId, documentId, chunkIndices: file.processing.chunkIndices, ...(file.processing.shareableMaskedText ? { shareableMaskedText: true } : {}) }];
  });
  return [...current, ...back];
}

/** The ids saved for a case: its own files only (the firm's materials have their own defaults). */
export function pickedIdsOf(picks: readonly PickedDocument[], caseId: string): string[] {
  return picks.filter((item) => item.caseId === caseId).map((item) => item.documentId);
}
