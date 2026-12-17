import { randomBytes } from "node:crypto";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import { CaseLawDatabase, caseLawBuilderElsewhere, defaultCaseLawDbDir, hasCaseLawDatabase, normalizeSignature, sameRulingKind, sharedCaseLawDatabase } from "./case-law-db.js";
import { sharedSemanticIndex } from "./case-law-semantic.js";
import { caseLawWritesInProgress } from "./case-law-sync.js";
const RANK = { OFFICIAL: 0, COPY: 1, UNOFFICIAL: 2, SECONDARY: 3 };
export function caseLawDedupClass(document) {
    if (document.source === "PRAWMI" || document.origin === "prawmi")
        return "SECONDARY";
    if (document.source === "SAOS")
        return "UNOFFICIAL";
    if (document.origin)
        return "COPY";
    return "OFFICIAL";
}
export class CaseLawDedupError extends Error {
    code;
    httpStatus;
    constructor(code, httpStatus) {
        super(code);
        this.code = code;
        this.httpStatus = httpStatus;
    }
}
const MAX_GROUPS = 2_000;
const MAX_APPLY = 5_000;
const SLICE_MS = 100;
const entryOf = (document) => ({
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
const order = (a, b) => RANK[caseLawDedupClass(a)] - RANK[caseLawDedupClass(b)] || a.fetchedAt.localeCompare(b.fetchedAt) || a.id.localeCompare(b.id);
/**
 * The groups of one key: documents in order (official first, then the earliest copy); each copy
 * joins the first kept document it agrees with, an official document is always kept.
 */
export function groupKey(documents, threshold = SAME_DOCUMENT_CONTAIN) {
    const kept = [];
    let compared = 0;
    let untested = 0;
    for (const document of [...documents].sort(order)) {
        let joined = false;
        if (caseLawDedupClass(document) !== "OFFICIAL") {
            for (const group of kept) {
                if (!sameRulingKind(group.original.kind, document.kind))
                    continue;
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
        if (!joined)
            kept.push({ original: document, copies: [] });
    }
    return { groups: kept.filter((group) => group.copies.length), compared, untested };
}
const pause = () => new Promise((resolve) => setImmediate(resolve));
export class CaseLawDedupService {
    options;
    job = null;
    failure = null;
    report = null;
    constructor(options = {}) {
        this.options = options;
    }
    database() {
        if (this.options.database)
            return this.options.database();
        const directory = defaultCaseLawDbDir();
        return sharedCaseLawDatabase() ?? (hasCaseLawDatabase(directory) ? new CaseLawDatabase(directory) : null);
    }
    semantic() {
        return this.options.semantic ? this.options.semantic() : sharedSemanticIndex();
    }
    busy() {
        if (this.options.busy)
            return this.options.busy();
        const writing = caseLawWritesInProgress();
        const other = caseLawBuilderElsewhere(defaultCaseLawDbDir());
        return other === null ? writing : [...writing, `proces ${other}`];
    }
    get threshold() {
        return this.options.threshold ?? SAME_DOCUMENT_CONTAIN;
    }
    status() {
        return { job: this.job ? this.publicJob(this.job) : null, failed: this.failure, report: this.report, busy: this.busy() };
    }
    cancel() {
        if (this.job)
            this.job.cancel = this.job.cancelling = true;
        return this.job ? this.publicJob(this.job) : null;
    }
    /** Starts the inspection (changes nothing); the report replaces the previous one when done. */
    start() {
        if (this.job)
            throw new CaseLawDedupError("CASE_LAW_DEDUP_ALREADY_RUNNING", 409);
        const database = this.database();
        if (!database)
            throw new CaseLawDedupError("CASE_LAW_DATABASE_EMPTY", 404);
        const now = new Date();
        const reportId = `dd_${now.toISOString().replace(/\D/g, "").slice(0, 17)}_${randomBytes(4).toString("hex")}`;
        const job = { reportId, startedAt: now.toISOString(), done: 0, total: 0, current: null, cancelling: false, cancel: false };
        this.job = job;
        this.failure = null;
        void this.inspect(database, job)
            .then((report) => {
            this.report = report;
            this.job = null;
        })
            .catch((error) => {
            job.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
            this.job = null;
            this.failure = this.publicJob(job);
        });
        return this.publicJob(job);
    }
    async inspect(database, job) {
        // The request that started the inspection is answered first (202), then the base is read.
        await pause();
        const writing = this.busy();
        const keys = typeof database.duplicateKeysInSlices === "function"
            ? await database.duplicateKeysInSlices(pause, (found) => { job.current = `wyszukiwanie powtórzonych sygnatur: ${found}`; })
            : database.duplicateKeys();
        job.total = keys.length;
        const seen = new Set();
        const groups = [];
        let compared = 0;
        let untested = 0;
        let copies = 0;
        let truncated = false;
        let started = Date.now();
        for (const key of keys) {
            if (job.cancel)
                break;
            job.current = `${key.signature} ${key.date}`;
            const documents = database.keyDocuments(key.signature, key.date).filter((item) => !seen.has(item.id));
            const found = groupKey(documents, this.threshold);
            compared += found.compared;
            untested += found.untested;
            for (const group of found.groups) {
                seen.add(group.original.id);
                for (const copy of group.copies)
                    seen.add(copy.document.id);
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
                if (!ids.length || job.cancel)
                    break;
                orphanVectors += ids.filter((id) => !database.holdsDocument(id)).length;
                after = ids[ids.length - 1];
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
    apply(input) {
        if (this.job)
            throw new CaseLawDedupError("CASE_LAW_DEDUP_ALREADY_RUNNING", 409);
        const report = this.report;
        if (!report || report.reportId !== input.reportId)
            throw new CaseLawDedupError("CASE_LAW_DEDUP_REPORT_STALE", 409);
        if (input.ids.length > MAX_APPLY)
            throw new CaseLawDedupError("CASE_LAW_DEDUP_REQUEST_INVALID", 400);
        // Another process building the database holds it whole; a source downloading here holds only its
        // own documents (user 2026-12-17: 387 copies greyed out for the whole download of four sources).
        const writing = this.busy();
        if (writing.some((item) => item.startsWith("proces ")) || (input.orphanVectors && writing.length))
            throw new CaseLawDedupError("CASE_LAW_DEDUP_BUSY", 409);
        const busySources = new Set(writing);
        const database = this.database();
        if (!database)
            throw new CaseLawDedupError("CASE_LAW_DATABASE_EMPTY", 404);
        const originals = new Set(report.groups.map((group) => group.original.id));
        const groupOf = new Map();
        for (const group of report.groups)
            for (const copy of group.copies)
                groupOf.set(copy.id, group);
        const results = [];
        const removed = [];
        for (const id of new Set(input.ids)) {
            const group = groupOf.get(id);
            const copySource = group?.copies.find((copy) => copy.id === id)?.source;
            const status = group && (busySources.has(group.original.source) || (copySource !== undefined && busySources.has(copySource)))
                ? "SOURCE_BUSY"
                : this.removeOne(database, id, originals, group);
            results.push({ id, status });
            if (status === "REMOVED")
                removed.push(id);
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
                if (!ids.length)
                    break;
                orphanVectorsRemoved += semantic.forget(ids.filter((item) => !database.holdsDocument(item)));
                after = ids[ids.length - 1];
            }
            report.orphanVectors = 0;
        }
        return { results, removed: removed.length, vectorsRemoved, orphanVectorsRemoved };
    }
    removeOne(database, id, originals, group) {
        if (originals.has(id))
            return "ORIGINAL_PROTECTED";
        if (!group)
            return "NOT_IN_REPORT";
        const original = database.dedupDocument(group.original.id);
        if (!original)
            return "ORIGINAL_MISSING";
        const copy = database.dedupDocument(id);
        if (!copy)
            return "ALREADY_REMOVED";
        // Read again from its official source since the inspection: no longer a copy.
        if (caseLawDedupClass(copy) === "OFFICIAL")
            return "COPY_NOW_OFFICIAL";
        // The original must still come before the copy, and both still be one ruling.
        if (order(original, copy) >= 0)
            return "NO_LONGER_SAME";
        const keys = new Set(original.signatures.map(normalizeSignature));
        if (original.date !== copy.date || !copy.signatures.some((signature) => keys.has(normalizeSignature(signature))) || !sameRulingKind(original.kind, copy.kind))
            return "NO_LONGER_SAME";
        if (!original.text || !copy.text)
            return "NO_LONGER_SAME";
        const agreement = textAgreement(original.text, copy.text);
        if (!agreement.identical && agreement.contain < this.threshold)
            return "NO_LONGER_SAME";
        return database.removeDocument(id) ? "REMOVED" : "ALREADY_REMOVED";
    }
    publicJob(job) {
        const { cancel: _cancel, ...rest } = job;
        return { ...rest };
    }
}
