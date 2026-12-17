import { randomBytes } from "node:crypto";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import {
  CaseLawDatabase,
  caseLawBuilderElsewhere,
  defaultCaseLawDbDir,
  hasCaseLawDatabase,
  normalizeSignature,
  sameRulingKind,
  sharedCaseLawDatabase,
  type DedupDocument
} from "./case-law-db.js";
import { sharedSemanticIndex, type SemanticIndex } from "./case-law-semantic.js";
import { caseLawWritesInProgress } from "./case-law-sync.js";

/**
 * Deduplication of the rulings database run by the administrator (user 2026-12-16: "operacja
 * polecenia deduplikacji ... najważniejszy do zachowania zawsze jest oryginał"). Two steps:
 * an inspection that changes nothing and reports groups of one ruling held more than once (same
 * signature, date and kind, texts agreeing at SAME_DOCUMENT_CONTAIN), each with its original;
 * then the removal of the copies the administrator chose, each checked again against the
 * database as it is now. The original is never removed: a document read from an official source
 * is never a copy, and among copies the earliest one is kept.
 */

/** What a held document is: read from an official source, an open copy of one, SAOS, or a secondary base. */
export type CaseLawDedupClass = "OFFICIAL" | "COPY" | "UNOFFICIAL" | "SECONDARY";

const RANK: Record<CaseLawDedupClass, number> = { OFFICIAL: 0, COPY: 1, UNOFFICIAL: 2, SECONDARY: 3 };

export function caseLawDedupClass(document: Pick<DedupDocument, "source" | "origin">): CaseLawDedupClass {
  if (document.source === "PRAWMI" || document.origin === "prawmi") return "SECONDARY";
  if (document.source === "SAOS") return "UNOFFICIAL";
  if (document.origin) return "COPY";
  return "OFFICIAL";
}

export type CaseLawDedupEntry = {
  id: string;
  source: string;
  origin: string | null;
  class: CaseLawDedupClass;
  court: string;
  kind: string | null;
  signatures: string[];
  date: string | null;
  fetchedAt: string;
  letters: number;
};

export type CaseLawDedupCopy = CaseLawDedupEntry & { identical: boolean; contain: number; dice: number };

export type CaseLawDedupGroup = {
  groupId: string;
  signature: string;
  date: string;
  original: CaseLawDedupEntry;
  copies: CaseLawDedupCopy[];
};

export type CaseLawDedupReport = {
  reportId: string;
  createdAt: string;
  finishedAt: string;
  cancelled: boolean;
  threshold: number;
  keys: number;
  compared: number;
  untested: number;
  groups: CaseLawDedupGroup[];
  truncated: boolean;
  copies: number;
  orphanVectors: number;
  /** Sources writing into the database during the inspection (the report may be out of date sooner). */
  writing: string[];
};

export type CaseLawDedupJob = {
  reportId: string;
  startedAt: string;
  done: number;
  total: number;
  current: string | null;
  cancelling: boolean;
  error?: string;
};

export type CaseLawDedupItemStatus =
  | "REMOVED"
  | "NOT_IN_REPORT"
  | "ORIGINAL_PROTECTED"
  | "ORIGINAL_MISSING"
  | "ALREADY_REMOVED"
  | "COPY_NOW_OFFICIAL"
  | "NO_LONGER_SAME"
  // The copy's or its original's source is writing now: the copy stays this time (the rest goes).
  | "SOURCE_BUSY";

export class CaseLawDedupError extends Error {
  constructor(readonly code: string, readonly httpStatus: number) {
    super(code);
  }
}

const MAX_GROUPS = 2_000;
const MAX_APPLY = 5_000;
const SLICE_MS = 100;

const entryOf = (document: DedupDocument): CaseLawDedupEntry => ({
  id: document.id,
  source: document.source,
  origin: document.origin,
  class: caseLawDedupClass(document),
  court: document.court,
  kind: document.kind,
  signatures: document.signatures,
  date: document.date,
  fetchedAt: document.fetchedAt,
  letters: document.text?.length ?? 0
});

const order = (a: DedupDocument, b: DedupDocument): number =>
  RANK[caseLawDedupClass(a)] - RANK[caseLawDedupClass(b)] || a.fetchedAt.localeCompare(b.fetchedAt) || a.id.localeCompare(b.id);

/**
 * The groups of one key: documents in order (official first, then the earliest copy); each copy
 * joins the first kept document it agrees with, an official document is always kept.
 */
export function groupKey(documents: readonly DedupDocument[], threshold = SAME_DOCUMENT_CONTAIN): { groups: Array<{ original: DedupDocument; copies: Array<{ document: DedupDocument; identical: boolean; contain: number; dice: number }> }>; compared: number; untested: number } {
  const kept: Array<{ original: DedupDocument; copies: Array<{ document: DedupDocument; identical: boolean; contain: number; dice: number }> }> = [];
  let compared = 0;
  let untested = 0;
  for (const document of [...documents].sort(order)) {
    let joined = false;
    if (caseLawDedupClass(document) !== "OFFICIAL") {
      for (const group of kept) {
        if (!sameRulingKind(group.original.kind, document.kind)) continue;
        if (!group.original.text || !document.text) {
          untested += 1;
          continue;
        }
        compared += 1;
        const agreement = textAgreement(group.original.text, document.text);
        if (agreement.identical || agreement.contain >= threshold) {
          group.copies.push({ document, identical: agreement.identical, contain: agreement.contain, dice: agreement.dice });
          joined = true;
          break;
        }
      }
    }
    if (!joined) kept.push({ original: document, copies: [] });
  }
  return { groups: kept.filter((group) => group.copies.length), compared, untested };
}

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

export class CaseLawDedupService {
  private job: (CaseLawDedupJob & { cancel: boolean }) | null = null;
  private failure: CaseLawDedupJob | null = null;
  private report: CaseLawDedupReport | null = null;

  constructor(
    private readonly options: {
      database?: () => CaseLawDatabase | null;
      semantic?: () => SemanticIndex | null;
      /** Sources writing now, or another process building the database: removal answers BUSY. */
      busy?: () => string[];
      threshold?: number;
    } = {}
  ) {}

  private database(): CaseLawDatabase | null {
    if (this.options.database) return this.options.database();
    const directory = defaultCaseLawDbDir();
    return sharedCaseLawDatabase() ?? (hasCaseLawDatabase(directory) ? new CaseLawDatabase(directory) : null);
  }

  private semantic(): SemanticIndex | null {
    return this.options.semantic ? this.options.semantic() : sharedSemanticIndex();
  }

  private busy(): string[] {
    if (this.options.busy) return this.options.busy();
    const writing = caseLawWritesInProgress();
    const other = caseLawBuilderElsewhere(defaultCaseLawDbDir());
    return other === null ? writing : [...writing, `proces ${other}`];
  }

  private get threshold(): number {
    return this.options.threshold ?? SAME_DOCUMENT_CONTAIN;
  }

  status(): { job: CaseLawDedupJob | null; failed: CaseLawDedupJob | null; report: CaseLawDedupReport | null; busy: string[] } {
    return { job: this.job ? this.publicJob(this.job) : null, failed: this.failure, report: this.report, busy: this.busy() };
  }

  cancel(): CaseLawDedupJob | null {
    if (this.job) this.job.cancel = this.job.cancelling = true;
    return this.job ? this.publicJob(this.job) : null;
  }

  /** Starts the inspection (changes nothing); the report replaces the previous one when done. */
  start(): CaseLawDedupJob {
    if (this.job) throw new CaseLawDedupError("CASE_LAW_DEDUP_ALREADY_RUNNING", 409);
    const database = this.database();
    if (!database) throw new CaseLawDedupError("CASE_LAW_DATABASE_EMPTY", 404);
    const now = new Date();
    const reportId = `dd_${now.toISOString().replace(/\D/g, "").slice(0, 17)}_${randomBytes(4).toString("hex")}`;
    const job: CaseLawDedupJob & { cancel: boolean } = { reportId, startedAt: now.toISOString(), done: 0, total: 0, current: null, cancelling: false, cancel: false };
    this.job = job;
    this.failure = null;
    void this.inspect(database, job)
      .then((report) => {
        this.report = report;
        this.job = null;
      })
      .catch((error: unknown) => {
        job.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
        this.job = null;
        this.failure = this.publicJob(job);
      });
    return this.publicJob(job);
  }

  private async inspect(database: CaseLawDatabase, job: CaseLawDedupJob & { cancel: boolean }): Promise<CaseLawDedupReport> {
    // The request that started the inspection is answered first (202), then the base is read.
    await pause();
    const writing = this.busy();
    const keys = typeof database.duplicateKeysInSlices === "function"
      ? await database.duplicateKeysInSlices(pause, (found) => { job.current = `wyszukiwanie powtórzonych sygnatur: ${found}`; })
      : database.duplicateKeys();
    job.total = keys.length;
    const seen = new Set<string>();
    const groups: CaseLawDedupGroup[] = [];
    let compared = 0;
    let untested = 0;
    let copies = 0;
    let truncated = false;
    let started = Date.now();
    for (const key of keys) {
      if (job.cancel) break;
      job.current = `${key.signature} ${key.date}`;
      const documents = database.keyDocuments(key.signature, key.date).filter((item) => !seen.has(item.id));
      const found = groupKey(documents, this.threshold);
      compared += found.compared;
      untested += found.untested;
      for (const group of found.groups) {
        seen.add(group.original.id);
        for (const copy of group.copies) seen.add(copy.document.id);
        copies += group.copies.length;
        if (groups.length >= MAX_GROUPS) {
          truncated = true;
          continue;
        }
        groups.push({
          groupId: `g${groups.length + 1}`,
          signature: key.signature,
          date: key.date,
          original: entryOf(group.original),
          copies: group.copies.map((copy) => ({ ...entryOf(copy.document), identical: copy.identical, contain: copy.contain, dice: copy.dice }))
        });
      }
      job.done += 1;
      if (Date.now() - started > SLICE_MS) {
        await pause();
        started = Date.now();
      }
    }
    // Vectors of documents no longer held (removed before removal dropped vectors too).
    let orphanVectors = 0;
    const semantic = this.semantic();
    if (semantic && !job.cancel) {
      job.current = null;
      let after = "";
      for (;;) {
        const ids = semantic.vectorIds(after, 2_000);
        if (!ids.length || job.cancel) break;
        orphanVectors += ids.filter((id) => !database.holdsDocument(id)).length;
        after = ids[ids.length - 1]!;
        await pause();
      }
    }
    return {
      reportId: job.reportId,
      createdAt: job.startedAt,
      finishedAt: new Date().toISOString(),
      cancelled: job.cancel,
      threshold: this.threshold,
      keys: keys.length,
      compared,
      untested,
      groups,
      truncated,
      copies,
      orphanVectors,
      writing
    };
  }

  /**
   * Removes the chosen copies of the report. Each is checked again: the report's original still
   * held, the copy still held and still a copy, the texts still agreeing. The original is never
   * removed. Refused as a whole when the report is not the latest or a source writes now.
   */
  apply(input: { reportId: string; ids: readonly string[]; orphanVectors?: boolean }): {
    results: Array<{ id: string; status: CaseLawDedupItemStatus }>;
    removed: number;
    vectorsRemoved: number;
    orphanVectorsRemoved: number;
  } {
    if (this.job) throw new CaseLawDedupError("CASE_LAW_DEDUP_ALREADY_RUNNING", 409);
    const report = this.report;
    if (!report || report.reportId !== input.reportId) throw new CaseLawDedupError("CASE_LAW_DEDUP_REPORT_STALE", 409);
    if (input.ids.length > MAX_APPLY) throw new CaseLawDedupError("CASE_LAW_DEDUP_REQUEST_INVALID", 400);
    // Another process building the database holds it whole; a source downloading here holds only its
    // own documents (user 2026-12-17: 387 copies greyed out for the whole download of four sources).
    const writing = this.busy();
    if (writing.some((item) => item.startsWith("proces ")) || (input.orphanVectors && writing.length)) throw new CaseLawDedupError("CASE_LAW_DEDUP_BUSY", 409);
    const busySources = new Set(writing);
    const database = this.database();
    if (!database) throw new CaseLawDedupError("CASE_LAW_DATABASE_EMPTY", 404);
    const originals = new Set(report.groups.map((group) => group.original.id));
    const groupOf = new Map<string, CaseLawDedupGroup>();
    for (const group of report.groups) for (const copy of group.copies) groupOf.set(copy.id, group);
    const results: Array<{ id: string; status: CaseLawDedupItemStatus }> = [];
    const removed: string[] = [];
    for (const id of new Set(input.ids)) {
      const group = groupOf.get(id);
      const copySource = group?.copies.find((copy) => copy.id === id)?.source;
      const status =
        group && (busySources.has(group.original.source) || (copySource !== undefined && busySources.has(copySource)))
          ? "SOURCE_BUSY"
          : this.removeOne(database, id, originals, group);
      results.push({ id, status });
      if (status === "REMOVED") removed.push(id);
    }
    // The report forgets what is gone, so a second removal of the same copy is not attempted.
    const gone = new Set([...removed, ...results.filter((item) => item.status === "ALREADY_REMOVED").map((item) => item.id)]);
    if (gone.size) {
      report.groups = report.groups
        .map((group) => ({ ...group, copies: group.copies.filter((copy) => !gone.has(copy.id)) }))
        .filter((group) => group.copies.length);
      report.copies = Math.max(0, report.copies - gone.size);
    }
    const semantic = this.semantic();
    const vectorsRemoved = semantic ? semantic.forget(removed) : 0;
    let orphanVectorsRemoved = 0;
    if (input.orphanVectors && semantic) {
      let after = "";
      for (;;) {
        const ids = semantic.vectorIds(after, 5_000);
        if (!ids.length) break;
        orphanVectorsRemoved += semantic.forget(ids.filter((item) => !database.holdsDocument(item)));
        after = ids[ids.length - 1]!;
      }
      report.orphanVectors = 0;
    }
    return { results, removed: removed.length, vectorsRemoved, orphanVectorsRemoved };
  }

  private removeOne(database: CaseLawDatabase, id: string, originals: ReadonlySet<string>, group: CaseLawDedupGroup | undefined): CaseLawDedupItemStatus {
    if (originals.has(id)) return "ORIGINAL_PROTECTED";
    if (!group) return "NOT_IN_REPORT";
    const original = database.dedupDocument(group.original.id);
    if (!original) return "ORIGINAL_MISSING";
    const copy = database.dedupDocument(id);
    if (!copy) return "ALREADY_REMOVED";
    // Read again from its official source since the inspection: no longer a copy.
    if (caseLawDedupClass(copy) === "OFFICIAL") return "COPY_NOW_OFFICIAL";
    // The original must still come before the copy, and both still be one ruling.
    if (order(original, copy) >= 0) return "NO_LONGER_SAME";
    const keys = new Set(original.signatures.map(normalizeSignature));
    if (original.date !== copy.date || !copy.signatures.some((signature) => keys.has(normalizeSignature(signature))) || !sameRulingKind(original.kind, copy.kind)) return "NO_LONGER_SAME";
    if (!original.text || !copy.text) return "NO_LONGER_SAME";
    const agreement = textAgreement(original.text, copy.text);
    if (!agreement.identical && agreement.contain < this.threshold) return "NO_LONGER_SAME";
    return database.removeDocument(id) ? "REMOVED" : "ALREADY_REMOVED";
  }

  private publicJob(job: CaseLawDedupJob & { cancel?: boolean }): CaseLawDedupJob {
    const { cancel: _cancel, ...rest } = job;
    return { ...rest };
  }
}
