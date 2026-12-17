import { randomBytes } from "node:crypto";
import { SAME_DOCUMENT_CONTAIN, textAgreement } from "./case-law-agreement.js";
import type { CoreLawIndex } from "./core-law-index.js";
import { officialTextStore, type OfficialTextStore } from "./official-text-store.js";
import { caseLawRepository, type CaseLawRepository } from "./case-law-store.js";
import { ETHICS_CODES } from "./courts/ethics-codes.js";

/**
 * Deduplication of the legal texts held locally (user 2026-12-16: "deduplikacja RAG ... akty
 * prawne"), administrator only, with the mechanics of the rulings database (case-law-dedup.ts):
 * an inspection that changes nothing, then the removal of the chosen copies, each checked again
 * on the server; the original is never removed. Three places:
 *  - CORE_LAW: the copy of the core law (core-law-index.ts). The original is the served text of
 *    an act (its newest consolidated text from ELI, or the same file from the installer's seed);
 *    the copy is the map number's older file left after a newer t.j. replaced it, with the same
 *    text. Amendments and texts another act uses are never copies.
 *  - OFFICIAL_TEXT: official texts outside ELI (official-text-store.ts): two keys holding the same
 *    file (sha256) or text. The original is the key a known source reads (ETHICS_CODES), else the
 *    earliest download; a key a source reads is never removed (it would be downloaded again).
 *  - CASE_LAW_CACHE: the rulings repository (case-law-store.ts): the same card in library/ (the
 *    original, served while the library is on) and in downloaded/ (a cache). The copies kept per
 *    case are never touched.
 */

export type LawDedupKind = "CORE_LAW" | "OFFICIAL_TEXT" | "CASE_LAW_CACHE";

export type LawDedupEntry = { ref: string; label: string; fetchedAt: string | null; chars: number };
export type LawDedupCopy = LawDedupEntry & { identical: boolean; contain: number; dice: number };
export type LawDedupGroup = { groupId: string; kind: LawDedupKind; title: string; original: LawDedupEntry; copies: LawDedupCopy[] };

export type LawDedupReport = {
  reportId: string;
  createdAt: string;
  finishedAt: string;
  cancelled: boolean;
  threshold: number;
  checked: Record<LawDedupKind, number>;
  groups: LawDedupGroup[];
  copies: number;
  /** The library is off: its downloaded copies are the ones served, none is reported. */
  libraryOff: boolean;
};

export type LawDedupJob = { reportId: string; startedAt: string; done: number; total: number; current: string | null; cancelling: boolean; error?: string };

export type LawDedupItemStatus = "REMOVED" | "NOT_IN_REPORT" | "ORIGINAL_PROTECTED" | "ORIGINAL_MISSING" | "ALREADY_REMOVED" | "NO_LONGER_SAME" | "BUSY";

export class LawDedupError extends Error {
  constructor(readonly code: string, readonly httpStatus: number) {
    super(code);
  }
}

const MAX_APPLY = 5_000;
const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

export class LawDedupService {
  private job: (LawDedupJob & { cancel: boolean }) | null = null;
  private failure: LawDedupJob | null = null;
  private report: LawDedupReport | null = null;

  constructor(
    private readonly options: {
      coreLaw?: () => CoreLawIndex | null;
      officialTexts?: () => OfficialTextStore | null;
      repository?: () => CaseLawRepository | null;
      /** Keys of official texts a source reads (never removed). */
      sourceKeys?: () => ReadonlySet<string>;
      threshold?: number;
    } = {}
  ) {}

  private get threshold(): number {
    return this.options.threshold ?? SAME_DOCUMENT_CONTAIN;
  }

  private coreLaw(): CoreLawIndex | null {
    return this.options.coreLaw?.() ?? null;
  }

  private officialTexts(): OfficialTextStore | null {
    return this.options.officialTexts ? this.options.officialTexts() : officialTextStore();
  }

  private repository(): CaseLawRepository | null {
    return this.options.repository ? this.options.repository() : caseLawRepository();
  }

  private sourceKeys(): ReadonlySet<string> {
    return this.options.sourceKeys ? this.options.sourceKeys() : new Set(ETHICS_CODES.map((code) => code.key));
  }

  /** The agreement of two texts when they are one document (identical, or contain and dice at the threshold). */
  private same(original: string, copy: string): { identical: boolean; contain: number; dice: number } | null {
    const agreement = textAgreement(original, copy);
    if (agreement.identical) return { identical: true, contain: 1, dice: 1 };
    // Both ways: an excerpt is not a copy of the whole, nor the whole of an excerpt.
    return agreement.contain >= this.threshold && agreement.dice >= this.threshold ? { identical: false, contain: agreement.contain, dice: agreement.dice } : null;
  }

  status(): { job: LawDedupJob | null; failed: LawDedupJob | null; report: LawDedupReport | null; busy: boolean } {
    return { job: this.job ? publicJob(this.job) : null, failed: this.failure, report: this.report, busy: this.coreLaw()?.isRefreshing() ?? false };
  }

  cancel(): LawDedupJob | null {
    if (this.job) this.job.cancel = this.job.cancelling = true;
    return this.job ? publicJob(this.job) : null;
  }

  start(): LawDedupJob {
    if (this.job) throw new LawDedupError("LAW_DEDUP_ALREADY_RUNNING", 409);
    const now = new Date();
    const job: LawDedupJob & { cancel: boolean } = {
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
      .catch((error: unknown) => {
        job.error = error instanceof Error ? error.message.slice(0, 200) : String(error);
        this.job = null;
        this.failure = publicJob(job);
      });
    return publicJob(job);
  }

  private async inspect(job: LawDedupJob & { cancel: boolean }): Promise<LawDedupReport> {
    // The request that started the inspection is answered first (202): listing and reading the
    // copies held the runtime past the desktop's 120 s (os error 10060, user 2026-12-17).
    await pause();
    const groups: LawDedupGroup[] = [];
    const checked: Record<LawDedupKind, number> = { CORE_LAW: 0, OFFICIAL_TEXT: 0, CASE_LAW_CACHE: 0 };
    const add = (kind: LawDedupKind, title: string, original: LawDedupEntry, copies: LawDedupCopy[]) => {
      if (copies.length) groups.push({ groupId: `g${groups.length + 1}`, kind, title, original, copies });
    };

    // Core law: an act's older file with the text it serves now.
    const core = this.coreLaw()?.duplicateFiles() ?? [];
    const official = this.officialTexts()?.list() ?? [];
    const repository = this.repository();
    const libraryOn = repository?.libraryEnabled() ?? false;
    const cards = repository && libraryOn ? new Set(repository.libraryCards()) : new Set<string>();
    const cached = repository && libraryOn ? repository.downloadedEntries().filter((item) => cards.has(item.cardUrl)) : [];
    job.total = core.length + official.length + cached.length;
    for (const item of core) {
      if (job.cancel) break;
      job.current = item.actEli;
      checked.CORE_LAW += 1;
      const found = this.same(item.original.text, item.copy.text);
      if (found) {
        add(
          "CORE_LAW",
          item.title ?? item.actEli,
          { ref: `core:${item.original.eli}`, label: item.original.eli, fetchedAt: item.original.fetchedAt, chars: item.original.text.length },
          [{ ref: `core:${item.actEli}`, label: item.actEli, fetchedAt: item.copy.fetchedAt, chars: item.copy.text.length, ...found }]
        );
      }
      job.done += 1;
      await pause();
    }

    // Official texts: keys holding one text.
    const store = this.officialTexts();
    if (store && !job.cancel) {
      const keys = this.sourceKeys();
      const read: Array<NonNullable<ReturnType<typeof store.get>>> = [];
      for (const meta of official) {
        if (job.cancel) break;
        const copy = store.get(meta.key);
        if (copy?.text) read.push(copy);
        if (read.length % 20 === 0) await pause();
      }
      const copies = read
        .sort((a, b) => Number(keys.has(b.key)) - Number(keys.has(a.key)) || a.fetchedAt.localeCompare(b.fetchedAt) || a.key.localeCompare(b.key));
      const anchors: Array<{ original: (typeof copies)[number]; copies: LawDedupCopy[] }> = [];
      for (const copy of copies) {
        if (job.cancel) break;
        checked.OFFICIAL_TEXT += 1;
        job.done += 1;
        job.current = copy.name;
        // Each copy is compared with every text kept so far: the runtime answers between them.
        await pause();
        let joined = false;
        if (!keys.has(copy.key)) {
          for (const anchor of anchors) {
            const found = copy.sha256 === anchor.original.sha256 ? { identical: true, contain: 1, dice: 1 } : this.same(anchor.original.text, copy.text);
            if (!found) continue;
            anchor.copies.push({ ref: `official:${copy.key}`, label: `${copy.name} (${copy.key})`, fetchedAt: copy.fetchedAt, chars: copy.text.length, ...found });
            joined = true;
            break;
          }
        }
        if (!joined) anchors.push({ original: copy, copies: [] });
      }
      for (const anchor of anchors) add("OFFICIAL_TEXT", anchor.original.name, { ref: `official:${anchor.original.key}`, label: `${anchor.original.name} (${anchor.original.key})`, fetchedAt: anchor.original.fetchedAt, chars: anchor.original.text.length }, anchor.copies);
    }

    // The rulings repository: a downloaded copy of a card the library holds.
    for (const item of cached) {
      if (job.cancel || !repository) break;
      job.current = item.signature;
      checked.CASE_LAW_CACHE += 1;
      job.done += 1;
      const original = repository.library.get(item.cardUrl);
      const copy = repository.downloaded.get(item.cardUrl);
      if (!original || !copy) continue;
      const found = original.sha256 === copy.sha256 ? { identical: true, contain: 1, dice: 1 } : this.same(original.text, copy.text);
      const label = [original.court, original.signature, original.date].filter(Boolean).join(" ") || original.cardUrl;
      if (found) add("CASE_LAW_CACHE", label, { ref: `library:${item.cardUrl}`, label, fetchedAt: original.fetchedAt, chars: original.text.length }, [{ ref: `cache:${item.cardUrl}`, label, fetchedAt: copy.fetchedAt, chars: copy.text.length, ...found }]);
      if (job.done % 50 === 0) await pause();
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
  apply(input: { reportId: string; refs: readonly string[] }): { results: Array<{ ref: string; status: LawDedupItemStatus }>; removed: number } {
    if (this.job) throw new LawDedupError("LAW_DEDUP_ALREADY_RUNNING", 409);
    const report = this.report;
    if (!report || report.reportId !== input.reportId) throw new LawDedupError("LAW_DEDUP_REPORT_STALE", 409);
    if (input.refs.length > MAX_APPLY) throw new LawDedupError("LAW_DEDUP_REQUEST_INVALID", 400);
    const originals = new Set(report.groups.map((group) => group.original.ref));
    const groupOf = new Map<string, LawDedupGroup>();
    for (const group of report.groups) for (const copy of group.copies) groupOf.set(copy.ref, group);
    if (input.refs.some((ref) => groupOf.get(ref)?.kind === "CORE_LAW") && this.coreLaw()?.isRefreshing()) throw new LawDedupError("LAW_DEDUP_BUSY", 409);
    const results: Array<{ ref: string; status: LawDedupItemStatus }> = [];
    for (const ref of new Set(input.refs)) {
      const group = groupOf.get(ref);
      const status: LawDedupItemStatus = originals.has(ref) ? "ORIGINAL_PROTECTED" : !group ? "NOT_IN_REPORT" : this.removeOne(group, ref);
      results.push({ ref, status });
    }
    const gone = new Set(results.filter((item) => item.status === "REMOVED" || item.status === "ALREADY_REMOVED").map((item) => item.ref));
    if (gone.size) {
      report.groups = report.groups.map((group) => ({ ...group, copies: group.copies.filter((copy) => !gone.has(copy.ref)) })).filter((group) => group.copies.length);
      report.copies = report.groups.reduce((sum, group) => sum + group.copies.length, 0);
    }
    return { results, removed: results.filter((item) => item.status === "REMOVED").length };
  }

  private removeOne(group: LawDedupGroup, ref: string): LawDedupItemStatus {
    const judge = (original: string, copy: string) => this.same(original, copy) !== null;
    if (group.kind === "CORE_LAW") {
      const index = this.coreLaw();
      if (!index) return "ORIGINAL_MISSING";
      return index.removeDuplicateFile(ref.slice("core:".length), judge);
    }
    if (group.kind === "OFFICIAL_TEXT") {
      const store = this.officialTexts();
      const key = ref.slice("official:".length);
      if (!store) return "ORIGINAL_MISSING";
      if (this.sourceKeys().has(key)) return "ORIGINAL_PROTECTED";
      const original = store.get(group.original.ref.slice("official:".length));
      if (!original?.text) return "ORIGINAL_MISSING";
      const copy = store.get(key);
      if (!copy) return "ALREADY_REMOVED";
      if (copy.sha256 !== original.sha256 && !judge(original.text, copy.text)) return "NO_LONGER_SAME";
      return store.remove(key) ? "REMOVED" : "ALREADY_REMOVED";
    }
    const repository = this.repository();
    const cardUrl = ref.slice("cache:".length);
    if (!repository) return "ORIGINAL_MISSING";
    // With the library off the downloaded copy is the one served: it stays.
    if (!repository.libraryEnabled() || !repository.libraryCards().includes(cardUrl)) return "ORIGINAL_MISSING";
    const original = repository.library.get(cardUrl);
    if (!original) return "ORIGINAL_MISSING";
    const copy = repository.downloaded.get(cardUrl);
    if (!copy) return "ALREADY_REMOVED";
    if (copy.sha256 !== original.sha256 && !judge(original.text, copy.text)) return "NO_LONGER_SAME";
    return repository.removeDownloaded(cardUrl) ? "REMOVED" : "ALREADY_REMOVED";
  }
}

function publicJob(job: LawDedupJob & { cancel?: boolean }): LawDedupJob {
  const { cancel: _cancel, ...rest } = job;
  return { ...rest };
}
