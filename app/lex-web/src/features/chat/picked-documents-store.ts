// The files picked for a case's chat, kept on this computer (ids only, no names or text): opening the case
// again or restarting the application left the next message and the workflow's steps without them.
export type StoredPick = { caseId: string; documentId: string; chunkIndices: number[]; shareableMaskedText?: boolean };

const key = (userId: string, caseId: string) => `lex.pickedDocuments.${userId}.${caseId}`;

export function loadPickedDocuments(userId: string, caseId: string): StoredPick[] {
  if (!caseId) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(userId, caseId)) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is StoredPick =>
        Boolean(item) && typeof item.caseId === "string" && /^doc_[a-f0-9]{24}$/.test(String(item.documentId)) &&
        Array.isArray(item.chunkIndices) && item.chunkIndices.length > 0 && item.chunkIndices.every((index: unknown) => Number.isInteger(index))
    );
  } catch {
    return [];
  }
}

export function savePickedDocuments(userId: string, caseId: string, picks: readonly StoredPick[]): void {
  if (!caseId) return;
  try {
    if (picks.length) localStorage.setItem(key(userId, caseId), JSON.stringify(picks));
    else localStorage.removeItem(key(userId, caseId));
  } catch {
    // No storage: the picks last as long as the window.
  }
}
