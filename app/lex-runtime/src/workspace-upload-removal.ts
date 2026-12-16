import { rm } from "node:fs/promises";
import path from "node:path";
import { withoutDocument } from "./case-register.js";
import { documentIdFromSha256, purgeSecureCaseDocument } from "./case-document-purge.js";
import type { StoredUpload } from "./case-file-store.js";
import type { SecureCaseUploadStore } from "./case-secure-store.js";
import type { EncryptedPrivacyVaultStore } from "./privacy/vault-store.js";
import type { LocalPrivateDocumentService } from "./document-service.js";
import type { SecureCaseDocumentStore } from "./case-document-store.js";
import type { EncryptedCaseWorkspaceStore } from "./case-workspace-store.js";

export type UploadRemovalDependencies = {
  uploads: Pick<SecureCaseUploadStore, "readUploadPayload">;
  privacyVaults: Pick<EncryptedPrivacyVaultStore, "deleteDocumentVault">;
  documentService: Pick<LocalPrivateDocumentService, "forget">;
  protectedDocuments?: Pick<SecureCaseDocumentStore, "loadProtected">;
  workspace: Pick<EncryptedCaseWorkspaceStore, "getCaseMemory" | "saveCaseMemory" | "forgetItem">;
  rootDir: string;
};

/**
 * Removes one upload of a case with everything made from it: the only way an upload is deleted
 * (DELETE /api/cases/:caseId/workspace/items/:itemId and the deduplication). The caller holds
 * the case key with WRITE and passes the case's current uploads. A document whose file another
 * upload of the case still holds (the same file uploaded twice) keeps its protected version,
 * vault and register entries.
 */
export async function removeCaseUpload(
  dependencies: UploadRemovalDependencies,
  args: { caseId: string; caseDataKey: Buffer; keyVersion: number; upload: StoredUpload; uploads: readonly StoredUpload[] }
): Promise<void> {
  const { caseId, caseDataKey, keyVersion, upload } = args;
  const itemId = upload.uploadId;
  const payload = await dependencies.uploads.readUploadPayload({
    caseId,
    uploadId: itemId,
    caseDataKey,
    keyVersion,
    maxBytes: Math.max(1, upload.bytes)
  });
  payload.fill(0);

  const documentIds = [...new Set([upload.sha256, ...upload.extracted.map((entry) => entry.sha256)].map(documentIdFromSha256))];
  // Ten sam plik wgrany drugi raz ma ten sam dokument: jego wersja
  // zanonimizowana i klucz zostają, dopóki używa ich inny upload.
  const stillUsed = new Set(
    args.uploads
      .filter((item) => item.uploadId !== itemId)
      .flatMap((item) => [item.sha256, ...item.extracted.map((entry) => entry.sha256)])
      .map(documentIdFromSha256)
  );
  for (const documentId of documentIds) {
    if (stillUsed.has(documentId)) continue;
    const protectedDocuments = dependencies.protectedDocuments;
    await dependencies.privacyVaults.deleteDocumentVault({
      caseId,
      documentId,
      caseDataKey,
      keyVersion,
      ...(protectedDocuments
        ? {
            remainingText: async (memberIds: string[]) => {
              const texts: string[] = [];
              for (const memberId of memberIds) {
                try {
                  const ingestion = await protectedDocuments.loadProtected({ caseId, documentId: memberId, caseDataKey, keyVersion });
                  texts.push(JSON.stringify(ingestion));
                } catch {
                  // Nieczytelny dokument: nie wiadomo, czego używa, klucz zostaje.
                  return null;
                }
              }
              return texts;
            }
          }
        : {})
    });
    await purgeSecureCaseDocument({ rootDir: dependencies.rootDir, caseId, documentId });
    dependencies.documentService.forget(documentId);
    // The case register forgets the removed document's participants, events and facts; the
    // document goes even when the memory cannot be read (the register is rebuilt turn by turn).
    try {
      const memory = await dependencies.workspace.getCaseMemory({ caseId, caseDataKey, keyVersion });
      if (memory.register && (memory.register.documents[documentId] || memory.register.facts.some((item) => item.documentId === documentId))) {
        await dependencies.workspace.saveCaseMemory({ caseId, caseDataKey, keyVersion, register: withoutDocument(memory.register, documentId) });
      }
    } catch {
      // The memory could not be read or written: the document is removed all the same and its
      // register entries stay until the register is cleared (audit: no separate record).
    }
  }

  const target = path.resolve(dependencies.rootDir, "cases", caseId, "secure", "incoming", itemId);
  const base = path.resolve(dependencies.rootDir, "cases", caseId, "secure", "incoming") + path.sep;
  if (!target.startsWith(base)) throw new Error("CASE_PATH_ESCAPE");
  await rm(target, { recursive: true, force: true });
  await dependencies.workspace.forgetItem({ caseId, caseDataKey, keyVersion, itemId });
}
