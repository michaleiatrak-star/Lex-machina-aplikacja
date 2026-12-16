import { randomBytes } from "node:crypto";
import type { AuthenticatedContext } from "./auth/types.js";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import type { LocalCaseAccessService } from "./case-access.js";
import { documentIdFromSha256 } from "./case-document-purge.js";
import type { StoredUpload } from "./case-file-store.js";
import type { SecureCaseUploadStore } from "./case-secure-store.js";
import { removeCaseUpload, type UploadRemovalDependencies } from "./workspace-upload-removal.js";

/**
 * Deduplication of the documents of the cases a user belongs to and of the firm's knowledge
 * (user 2026-12-16: "deduplikacja RAG na podstawie zgodności treści ... najważniejszy do
 * zachowania zawsze jest oryginał"). The inspection changes nothing and reports, without any
 * content (ids, file names, dates, hash prefixes, agreement only), groups of one document held
 * more than once: the same file (sha256, agreement 1.0) or another file with the same protected
 * text (a PDF and a DOCX of one letter: both contain and dice at the threshold of the rulings
 * database). The original is the earliest upload and is never removed; a copy is removed only by
 * a member with WRITE in its case, after the server checks the report against the cases again,
 * and only through removeCaseUpload (the path of DELETE .../workspace/items/:itemId).
 */

export type DocumentDedupEntry = {
  caseId: string;
  caseName: string;
  caseKind: "MATTER" | "FIRM_KNOWLEDGE";
  uploadId: string;
  filename: string;
  storedAt: string;
  bytes: number;
  /** The first 16 hex digits of the file's sha256. */
  sha256: string;
  canRemove: boolean;
};

export type DocumentDedupCopy = DocumentDedupEntry & {
  method: "SAME_FILE" | "SAME_TEXT";
  agreement: number;
  contain: number;
  dice: number;
  sameCase: boolean;
};

export type DocumentDedupGroup = { groupId: string; original: DocumentDedupEntry; copies: DocumentDedupCopy[] };

export type DocumentDedupReport = {
  reportId: string;
  createdAt: string;
  threshold: number;
  cases: number;
  documents: number;
  compared: number;
  unreadable: number;
  groups: DocumentDedupGroup[];
};

export type DocumentDedupItemStatus =
  | "REMOVED"
  | "NOT_IN_REPORT"
  | "ORIGINAL_PROTECTED"
  | "ACCESS_DENIED"
  | "OTHER_MATTER"
  | "ORIGINAL_MISSING"
  | "ALREADY_REMOVED"
  | "NO_LONGER_SAME"
  | "FAILED";

function removableCopy(sameCase: boolean, caseKind: DocumentDedupEntry["caseKind"]): boolean {
  return sameCase || caseKind === "FIRM_KNOWLEDGE";
}

export class DocumentDedupError extends Error {
  constructor(readonly code: string, readonly httpStatus: number) {
    super(code);
  }
}

export type DocumentDedupDependencies = UploadRemovalDependencies & {
  caseAccessService: Pick<LocalCaseAccessService, "listCases" | "assertAccess" | "withCaseDataKey">;
  uploads: Pick<SecureCaseUploadStore, "listUploads" | "readUploadPayload">;
  threshold?: number;
  now?: () => number;
};

/** A report older than this is not applied: the cases may have changed too much. */
export const DOCUMENT_DEDUP_REPORT_TTL_MS = 60 * 60_000;
const MAX_APPLY = 500;
// Texts shorter than this (a scan without text, a one-line note) are compared by file only.
const MIN_TEXT = 200;

type Candidate = DocumentDedupEntry & { fullSha: string; text: string | null };

const caseNameOf = (item: { displayName?: string; caseKind: string }): string => item.displayName ?? (item.caseKind === "FIRM_KNOWLEDGE" ? "Wiedza kancelarii" : "Sprawa bez nazwy");

export class DocumentDedupService {
  private readonly reports = new Map<string, DocumentDedupReport>();

  constructor(private readonly dependencies: DocumentDedupDependencies) {}

  private get threshold(): number {
    return this.dependencies.threshold ?? SAME_DOCUMENT_CONTAIN;
  }

  private now(): number {
    return this.dependencies.now?.() ?? Date.now();
  }

  /** The user's latest report (null when none or expired). */
  latest(context: AuthenticatedContext): DocumentDedupReport | null {
    const report = this.reports.get(context.user.userId) ?? null;
    return report && this.now() - Date.parse(report.createdAt) <= DOCUMENT_DEDUP_REPORT_TTL_MS ? report : null;
  }

  /** The protected (pseudonymised) text of an upload's document, or null when there is none to read. */
  private async textOf(caseId: string, caseDataKey: Buffer, keyVersion: number, upload: StoredUpload): Promise<string | null> {
    if (upload.archive || !this.dependencies.protectedDocuments) return null;
    try {
      const ingestion = await this.dependencies.protectedDocuments.loadProtected({ caseId, documentId: documentIdFromSha256(upload.sha256), caseDataKey, keyVersion });
      const text = ingestion.chunks.map((chunk) => chunk.text).join("\n");
      return text.length >= MIN_TEXT ? text : null;
    } catch {
      return null;
    }
  }

  private canWrite(context: AuthenticatedContext, caseId: string): boolean {
    try {
      this.dependencies.caseAccessService.assertAccess(context, caseId, "WRITE");
      return true;
    } catch {
      return false;
    }
  }

  private agreementOf(a: { fullSha: string; text: string | null }, b: { fullSha: string; text: string | null }): { method: "SAME_FILE" | "SAME_TEXT"; agreement: number; contain: number; dice: number } | null {
    if (a.fullSha === b.fullSha) return { method: "SAME_FILE", agreement: 1, contain: 1, dice: 1 };
    if (!a.text || !b.text) return null;
    // Both measures at the threshold: a short excerpt of a longer document is not its copy.
    const shorter = Math.min(a.text.length, b.text.length);
    const longer = Math.max(a.text.length, b.text.length);
    if (shorter / longer < this.threshold - 0.06) return null;
    const agreement = textAgreement(a.text, b.text);
    if (!agreement.identical && (agreement.contain < this.threshold || agreement.dice < this.threshold)) return null;
    return { method: "SAME_TEXT", agreement: agreement.identical ? 1 : agreement.dice, contain: agreement.contain, dice: agreement.dice };
  }

  /** Reads the uploads of every case the user belongs to and groups the copies; changes nothing. */
  async inspect(context: AuthenticatedContext): Promise<DocumentDedupReport> {
    const access = this.dependencies.caseAccessService;
    const candidates: Candidate[] = [];
    let cases = 0;
    let unreadable = 0;
    for (const item of access.listCases(context)) {
      try {
        access.assertAccess(context, item.caseId, "READ");
        const canRemove = this.canWrite(context, item.caseId);
        const listed = await access.withCaseDataKey(context, item.caseId, "READ", async (caseDataKey) => {
          const uploads = await this.dependencies.uploads.listUploads({ caseId: item.caseId, caseDataKey, keyVersion: item.keyVersion });
          const out: Candidate[] = [];
          for (const upload of uploads) {
            out.push({
              caseId: item.caseId,
              caseName: caseNameOf(item),
              caseKind: item.caseKind,
              uploadId: upload.uploadId,
              filename: upload.filename,
              storedAt: upload.storedAt,
              bytes: upload.bytes,
              sha256: upload.sha256.slice(0, 16),
              canRemove,
              fullSha: upload.sha256,
              text: await this.textOf(item.caseId, caseDataKey, item.keyVersion, upload)
            });
          }
          return out;
        });
        candidates.push(...listed);
        cases += 1;
      } catch {
        // A case whose key cannot be opened now (rotated, no access) is left out of the report.
        unreadable += 1;
      }
    }
    candidates.sort((a, b) => a.storedAt.localeCompare(b.storedAt) || a.caseId.localeCompare(b.caseId) || a.uploadId.localeCompare(b.uploadId));
    const anchors: Array<{ original: Candidate; copies: DocumentDedupCopy[] }> = [];
    let compared = 0;
    for (const candidate of candidates) {
      let joined = false;
      for (const anchor of anchors) {
        compared += 1;
        const found = this.agreementOf(anchor.original, candidate);
        if (!found) continue;
        const sameCase = candidate.caseId === anchor.original.caseId;
        // A matter's own file stays in its files when the same file sits in another case:
        // only a copy in the same case or in the firm library is removable.
        const entry = publicEntry(candidate);
        anchor.copies.push({ ...entry, canRemove: entry.canRemove && removableCopy(sameCase, candidate.caseKind), ...found, sameCase });
        joined = true;
        break;
      }
      if (!joined) anchors.push({ original: candidate, copies: [] });
    }
    const createdAt = new Date(this.now()).toISOString();
    const report: DocumentDedupReport = {
      reportId: `ddoc_${createdAt.replace(/\D/g, "").slice(0, 17)}_${randomBytes(4).toString("hex")}`,
      createdAt,
      threshold: this.threshold,
      cases,
      documents: candidates.length,
      compared,
      unreadable,
      groups: anchors.filter((anchor) => anchor.copies.length).map((anchor, index) => ({ groupId: `g${index + 1}`, original: publicEntry(anchor.original), copies: anchor.copies }))
    };
    this.reports.set(context.user.userId, report);
    return report;
  }

  /**
   * Removes the chosen copies. Each is checked again on the server: WRITE in its case, the
   * original still held with the same file, the copy still held with the same file, the texts
   * still agreeing. An original is never removed.
   */
  async apply(context: AuthenticatedContext, input: { reportId: string; items: ReadonlyArray<{ caseId: string; uploadId: string }> }): Promise<{ results: Array<{ caseId: string; uploadId: string; status: DocumentDedupItemStatus }>; removed: number }> {
    const report = this.latest(context);
    if (!report || report.reportId !== input.reportId) throw new DocumentDedupError("DOCUMENT_DEDUP_REPORT_STALE", 409);
    if (input.items.length > MAX_APPLY) throw new DocumentDedupError("DOCUMENT_DEDUP_REQUEST_INVALID", 400);
    const originals = new Set(report.groups.map((group) => `${group.original.caseId}/${group.original.uploadId}`));
    const groupOf = new Map<string, { group: DocumentDedupGroup; copy: DocumentDedupCopy }>();
    for (const group of report.groups) for (const copy of group.copies) groupOf.set(`${copy.caseId}/${copy.uploadId}`, { group, copy });
    const results: Array<{ caseId: string; uploadId: string; status: DocumentDedupItemStatus }> = [];
    const seen = new Set<string>();
    for (const item of input.items) {
      const key = `${item.caseId}/${item.uploadId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let status: DocumentDedupItemStatus;
      try {
        status = originals.has(key) ? "ORIGINAL_PROTECTED" : groupOf.has(key) ? await this.removeOne(context, groupOf.get(key)!.group, groupOf.get(key)!.copy) : "NOT_IN_REPORT";
      } catch {
        status = "FAILED";
      }
      results.push({ caseId: item.caseId, uploadId: item.uploadId, status });
    }
    const gone = new Set(results.filter((item) => item.status === "REMOVED" || item.status === "ALREADY_REMOVED").map((item) => `${item.caseId}/${item.uploadId}`));
    if (gone.size) {
      report.groups = report.groups
        .map((group) => ({ ...group, copies: group.copies.filter((copy) => !gone.has(`${copy.caseId}/${copy.uploadId}`)) }))
        .filter((group) => group.copies.length);
    }
    return { results, removed: results.filter((item) => item.status === "REMOVED").length };
  }

  private async removeOne(context: AuthenticatedContext, group: DocumentDedupGroup, copy: DocumentDedupCopy): Promise<DocumentDedupItemStatus> {
    const access = this.dependencies.caseAccessService;
    if (!removableCopy(copy.caseId === group.original.caseId, copy.caseKind)) return "OTHER_MATTER";
    if (!this.canWrite(context, copy.caseId)) return "ACCESS_DENIED";
    const original = group.original;
    // The original read first, under its own case's key (released before the copy's case is
    // locked: one case may hold both, and its lock is not taken twice).
    let originalState: { fullSha: string; text: string | null } | null;
    try {
      access.assertAccess(context, original.caseId, "READ");
      originalState = await access.withCaseDataKey(context, original.caseId, "READ", async (caseDataKey) => {
        const keyVersion = this.keyVersionOf(context, original.caseId);
        const uploads = await this.dependencies.uploads.listUploads({ caseId: original.caseId, caseDataKey, keyVersion });
        const held = uploads.find((upload) => upload.uploadId === original.uploadId);
        if (!held || held.sha256.slice(0, 16) !== original.sha256) return null;
        return { fullSha: held.sha256, text: copy.method === "SAME_TEXT" ? await this.textOf(original.caseId, caseDataKey, keyVersion, held) : null };
      });
    } catch {
      return "ORIGINAL_MISSING";
    }
    if (!originalState) return "ORIGINAL_MISSING";
    const keptOriginal = originalState;
    return await access.withCaseDataKey(context, copy.caseId, "WRITE", async (caseDataKey) => {
      const keyVersion = this.keyVersionOf(context, copy.caseId);
      const uploads = await this.dependencies.uploads.listUploads({ caseId: copy.caseId, caseDataKey, keyVersion });
      if (copy.caseId === original.caseId && !uploads.some((upload) => upload.uploadId === original.uploadId)) return "ORIGINAL_MISSING";
      const held = uploads.find((upload) => upload.uploadId === copy.uploadId);
      if (!held) return "ALREADY_REMOVED";
      if (held.sha256.slice(0, 16) !== copy.sha256) return "NO_LONGER_SAME";
      const found = this.agreementOf(keptOriginal, { fullSha: held.sha256, text: copy.method === "SAME_TEXT" ? await this.textOf(copy.caseId, caseDataKey, keyVersion, held) : null });
      if (!found) return "NO_LONGER_SAME";
      await removeCaseUpload(this.dependencies, { caseId: copy.caseId, caseDataKey, keyVersion, upload: held, uploads });
      return "REMOVED";
    });
  }

  private keyVersionOf(context: AuthenticatedContext, caseId: string): number {
    const item = this.dependencies.caseAccessService.listCases(context).find((entry) => entry.caseId === caseId);
    if (!item) throw new Error("CASE_ACCESS_DENIED");
    return item.keyVersion;
  }
}

function publicEntry(candidate: Candidate): DocumentDedupEntry {
  const { fullSha: _fullSha, text: _text, ...entry } = candidate;
  return entry;
}
