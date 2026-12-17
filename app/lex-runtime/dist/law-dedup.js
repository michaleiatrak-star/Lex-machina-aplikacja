import { randomBytes } from "node:crypto";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import { officialTextStore } from "./official-text-store.js";
import { caseLawRepository } from "./case-law-store.js";
import { ETHICS_CODES } from "./courts/ethics-codes.js";
export class LawDedupError extends Error {
    code;
    httpStatus;
    constructor(code, httpStatus) {
        super(code);
        this.code = code;
        this.httpStatus = httpStatus;
    }
}
const MAX_APPLY = 5_000;
const pause = () => new Promise((resolve) => setImmediate(resolve));
export class LawDedupService {
    options;
    job = null;
    failure = null;
    report = null;
    constructor(options = {}) {
        this.options = options;
    }
    get threshold() {
        return this.options.threshold ?? SAME_DOCUMENT_CONTAIN;
    }
    coreLaw() {
        return this.options.coreLaw?.() ?? null;
    }
    officialTexts() {
        return this.options.officialTexts ? this.options.officialTexts() : officialTextStore();
    }
    repository() {
        return this.options.repository ? this.options.repository() : caseLawRepository();
    }
    sourceKeys() {
        return this.options.sourceKeys ? this.options.sourceKeys() : new Set(ETHICS_CODES.map((code) => code.key));
    }
    /** The agreement of two texts when they are one document (identical, or contain and dice at the threshold). */
    same(original, copy) {
        const agreement = textAgreement(original, copy);
        if (agreement.identical)
            return { identical: true, contain: 1, dice: 1 };
        // Both ways: an excerpt is not a copy of the whole, nor the whole of an excerpt.
        return agreement.contain >= this.threshold && agreement.dice >= this.threshold ? { identical: false, contain: agreement.contain, dice: agreement.dice } : null;
    }
    status() {
        return { job: this.job ? publicJob(this.job) : null, failed: this.failure, report: this.report, busy: this.coreLaw()?.isRefreshing() ?? false };
    }
    cancel() {
        if (this.job)
            this.job.cancel = this.job.cancelling = true;
        return this.job ? publicJob(this.job) : null;
    }
    start() {
        if (this.job)
            throw new LawDedupError("LAW_DEDUP_ALREADY_RUNNING", 409);
        const now = new Date();
        const job = {
            reportId: `dl_${now.toISOString().replace(/\D/g, "").slice(0, 17)}_${randomBytes(4).toString("hex")}`,
            startedAt: now.toISOString(),
            done: 0,
            total: 0,
            current: null,
            cancelling: false,
            cancel: false
        };
        this.job = job;
        this.failure = null;
        void this.inspect(job)
            .then((report) => {
            this.report = report;
            this.job = null;
        })
            .catch((error) => {
            job.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
            this.job = null;
            this.failure = publicJob(job);
        });
        return publicJob(job);
    }
    async inspect(job) {
        // The request that started the inspection is answered first (202): listing and reading the
        // copies held the runtime past the desktop's 120 s (os error 10060, user 2026-12-17).
        await pause();
        const groups = [];
        const checked = { CORE_LAW: 0, OFFICIAL_TEXT: 0, CASE_LAW_CACHE: 0 };
        const add = (kind, title, original, copies) => {
            if (copies.length)
                groups.push({ groupId: `g${groups.length + 1}`, kind, title, original, copies });
        };
        // Core law: an act's older file with the text it serves now.
        const core = this.coreLaw()?.duplicateFiles() ?? [];
        const official = this.officialTexts()?.list() ?? [];
        const repository = this.repository();
        const libraryOn = repository?.libraryEnabled() ?? false;
        const cards = repository && libraryOn ? new Set(repository.libraryCards()) : new Set();
        const cached = repository && libraryOn ? repository.downloadedEntries().filter((item) => cards.has(item.cardUrl)) : [];
        job.total = core.length + official.length + cached.length;
        for (const item of core) {
            if (job.cancel)
                break;
            job.current = item.actEli;
            checked.CORE_LAW += 1;
            const found = this.same(item.original.text, item.copy.text);
            if (found) {
                add("CORE_LAW", item.title ?? item.actEli, { ref: `core:${item.original.eli}`, label: item.original.eli, fetchedAt: item.original.fetchedAt, chars: item.original.text.length }, [{ ref: `core:${item.actEli}`, label: item.actEli, fetchedAt: item.copy.fetchedAt, chars: item.copy.text.length, ...found }]);
            }
            job.done += 1;
            await pause();
        }
        // Official texts: keys holding one text.
        const store = this.officialTexts();
        if (store && !job.cancel) {
            const keys = this.sourceKeys();
            const read = [];
            for (const meta of official) {
                if (job.cancel)
                    break;
                const copy = store.get(meta.key);
                if (copy?.text)
                    read.push(copy);
                if (read.length % 20 === 0)
                    await pause();
            }
            const copies = read
                .sort((a, b) => Number(keys.has(b.key)) - Number(keys.has(a.key)) || a.fetchedAt.localeCompare(b.fetchedAt) || a.key.localeCompare(b.key));
            const anchors = [];
            for (const copy of copies) {
                if (job.cancel)
                    break;
                checked.OFFICIAL_TEXT += 1;
                job.done += 1;
                job.current = copy.name;
                // Each copy is compared with every text kept so far: the runtime answers between them.
                await pause();
                let joined = false;
                if (!keys.has(copy.key)) {
                    for (const anchor of anchors) {
                        const found = copy.sha256 === anchor.original.sha256 ? { identical: true, contain: 1, dice: 1 } : this.same(anchor.original.text, copy.text);
                        if (!found)
                            continue;
                        anchor.copies.push({ ref: `official:${copy.key}`, label: `${copy.name} (${copy.key})`, fetchedAt: copy.fetchedAt, chars: copy.text.length, ...found });
                        joined = true;
                        break;
                    }
                }
                if (!joined)
                    anchors.push({ original: copy, copies: [] });
            }
            for (const anchor of anchors)
                add("OFFICIAL_TEXT", anchor.original.name, { ref: `official:${anchor.original.key}`, label: `${anchor.original.name} (${anchor.original.key})`, fetchedAt: anchor.original.fetchedAt, chars: anchor.original.text.length }, anchor.copies);
        }
        // The rulings repository: a downloaded copy of a card the library holds.
        for (const item of cached) {
            if (job.cancel || !repository)
                break;
            job.current = item.signature;
            checked.CASE_LAW_CACHE += 1;
            job.done += 1;
            const original = repository.library.get(item.cardUrl);
            const copy = repository.downloaded.get(item.cardUrl);
            if (!original || !copy)
                continue;
            const found = original.sha256 === copy.sha256 ? { identical: true, contain: 1, dice: 1 } : this.same(original.text, copy.text);
            const label = [original.court, original.signature, original.date].filter(Boolean).join(" ") || original.cardUrl;
            if (found)
                add("CASE_LAW_CACHE", label, { ref: `library:${item.cardUrl}`, label, fetchedAt: original.fetchedAt, chars: original.text.length }, [{ ref: `cache:${item.cardUrl}`, label, fetchedAt: copy.fetchedAt, chars: copy.text.length, ...found }]);
            if (job.done % 50 === 0)
                await pause();
        }
        return {
            reportId: job.reportId,
            createdAt: job.startedAt,
            finishedAt: new Date().toISOString(),
            cancelled: job.cancel,
            threshold: this.threshold,
            checked,
            groups,
            copies: groups.reduce((sum, group) => sum + group.copies.length, 0),
            libraryOff: Boolean(repository) && !libraryOn
        };
    }
    /** Removes the chosen copies of the latest report, each checked again; never an original. */
    apply(input) {
        if (this.job)
            throw new LawDedupError("LAW_DEDUP_ALREADY_RUNNING", 409);
        const report = this.report;
        if (!report || report.reportId !== input.reportId)
            throw new LawDedupError("LAW_DEDUP_REPORT_STALE", 409);
        if (input.refs.length > MAX_APPLY)
            throw new LawDedupError("LAW_DEDUP_REQUEST_INVALID", 400);
        const originals = new Set(report.groups.map((group) => group.original.ref));
        const groupOf = new Map();
        for (const group of report.groups)
            for (const copy of group.copies)
                groupOf.set(copy.ref, group);
        if (input.refs.some((ref) => groupOf.get(ref)?.kind === "CORE_LAW") && this.coreLaw()?.isRefreshing())
            throw new LawDedupError("LAW_DEDUP_BUSY", 409);
        const results = [];
        for (const ref of new Set(input.refs)) {
            const group = groupOf.get(ref);
            const status = originals.has(ref) ? "ORIGINAL_PROTECTED" : !group ? "NOT_IN_REPORT" : this.removeOne(group, ref);
            results.push({ ref, status });
        }
        const gone = new Set(results.filter((item) => item.status === "REMOVED" || item.status === "ALREADY_REMOVED").map((item) => item.ref));
        if (gone.size) {
            report.groups = report.groups.map((group) => ({ ...group, copies: group.copies.filter((copy) => !gone.has(copy.ref)) })).filter((group) => group.copies.length);
            report.copies = report.groups.reduce((sum, group) => sum + group.copies.length, 0);
        }
        return { results, removed: results.filter((item) => item.status === "REMOVED").length };
    }
    removeOne(group, ref) {
        const judge = (original, copy) => this.same(original, copy) !== null;
        if (group.kind === "CORE_LAW") {
            const index = this.coreLaw();
            if (!index)
                return "ORIGINAL_MISSING";
            return index.removeDuplicateFile(ref.slice("core:".length), judge);
        }
        if (group.kind === "OFFICIAL_TEXT") {
            const store = this.officialTexts();
            const key = ref.slice("official:".length);
            if (!store)
                return "ORIGINAL_MISSING";
            if (this.sourceKeys().has(key))
                return "ORIGINAL_PROTECTED";
            const original = store.get(group.original.ref.slice("official:".length));
            if (!original?.text)
                return "ORIGINAL_MISSING";
            const copy = store.get(key);
            if (!copy)
                return "ALREADY_REMOVED";
            if (copy.sha256 !== original.sha256 && !judge(original.text, copy.text))
                return "NO_LONGER_SAME";
            return store.remove(key) ? "REMOVED" : "ALREADY_REMOVED";
        }
        const repository = this.repository();
        const cardUrl = ref.slice("cache:".length);
        if (!repository)
            return "ORIGINAL_MISSING";
        // With the library off the downloaded copy is the one served: it stays.
        if (!repository.libraryEnabled() || !repository.libraryCards().includes(cardUrl))
            return "ORIGINAL_MISSING";
        const original = repository.library.get(cardUrl);
        if (!original)
            return "ORIGINAL_MISSING";
        const copy = repository.downloaded.get(cardUrl);
        if (!copy)
            return "ALREADY_REMOVED";
        if (copy.sha256 !== original.sha256 && !judge(original.text, copy.text))
            return "NO_LONGER_SAME";
        return repository.removeDownloaded(cardUrl) ? "REMOVED" : "ALREADY_REMOVED";
    }
}
function publicJob(job) {
    const { cancel: _cancel, ...rest } = job;
    return { ...rest };
}
