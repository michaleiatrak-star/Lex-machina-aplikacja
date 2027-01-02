import { lawHistory } from "./law-history.js";
import { nsaProgress, nsaState, runNsaFile } from "./case-law-nsa-file.js";
import { userWork } from "./user-work.js";
import { sharedSemanticIndex } from "./case-law-semantic.js";
// Downloading whole official bases of rulings and interpretations into the local database (server
// mode). Official sources only: SAOS is an unofficial copy and is not downloaded. Each source has an
// adapter with its own state (cursor) saved in the database after every unit of work, so a run that
// stops (restart, network failure, budget spent) continues where it stopped; after the full pass an
// adapter only fetches what is new. One copy per ruling: a ruling held from another official source
// (same signature and date) is not stored again.
import { decodeEntities, plainText } from "./eli/readers.js";
import { zusAdapter } from "./case-law-zus.js";
import type { ImageOcrEngine } from "./image-ingestion.js";
import type { OcrEngine } from "./document-ingestion.js";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { openCheckBrowser, type CheckBrowser } from "./eli/check-browser.js";
import { readViewerDocument, readingText, type ViewerBrowser, type ViewerReading } from "./nil-viewer.js";
import { lawSourceSessionHeaders } from "./eli/law-source-sessions.js";
import { requestWindowPage, windowPageFetcher, windowPresent } from "./eli/law-source-window-pages.js";
import { checkedSourceFetcher, type CheckedSource, type CheckedSourceFetcher } from "./eli/checked-source-fetcher.js";
import tls from "node:tls";
import { lenientGet, malformedHeader } from "./lenient-fetch.js";
import { lettersLost, polishShare, repairEncoding } from "./case-law-text-repair.js";
import { RIO_CITY_SEEDS } from "./case-law-rio-seeds.js";
import { isIncompleteChain, missingIntermediates } from "./courts/tls-chain.js";
import { threadWatch } from "./thread-held.js";
import { CaseLawDatabase, caseLawDisk, SECONDARY_ORIGIN, SECONDARY_SOURCES, defaultCaseLawDbDir, otherCaseLawBuilder, sameRulingKind, setSharedCaseLawDatabase, sharedCaseLawDatabase, type CaseLawCard, type CaseLawSource, type SplitStatus } from "./case-law-db.js";
import { SAME_DOCUMENT_CONTAIN, duplicateProgress, textAgreement, type DuplicateCheck } from "./case-law-agreement.js";
import { SP_API_FIRST, SP_API_HOST, SP_API_PAGE, spApiCard, spApiList, spApiListUrl, spApiRecordUrl, spApiText, spApiTextUrl, type SpApiItem, type SpApiRange } from "./case-law-sp-api.js";
import { COPY_SETS, copyDifferences, copyProgress, copyState, freeBytesAt, recordCopyCheck, runCopy, type CopySet } from "./case-law-copies.js";
import { cbosaCaseNumber, cbosaDocIds, cbosaField, cbosaTotal, fetchCbosa, setBaseCompleteness, type CaseLawSearchFetch } from "./case-law-search.js";
import { supremeCourtFullTextHtml, supremeCourtRepositoryCount, supremeCourtSearch, type SupremeCourtSearchHit } from "./case-law-verifier.js";
import { gapsDue, gapsFailed, gapsPass, gapsProgress, gapState, splitWindow, yearWindows, type GapItem, type GapProbe, type GapWindow } from "./case-law-gaps.js";
import { firstWordDate } from "./polish-dates.js";
import { prawmiRuling, prawmiRulingUrl, prawmiSitemap, prawmiSitemapUrl, prawmiSourceOf } from "./case-law-prawmi.js";

export type SyncFetch = (input: string, init?: RequestInit) => Promise<Response>;

type Card = Omit<CaseLawCard, "id" | "fetchedAt" | "textSha256">;

// A neutral client name: the courts' portals (orzeczenia.*.gov.pl) refuse browser imitations.
const USER_AGENT = "Lex-Machina/0.1 (serwer bazy orzeczen)";

/** What an adapter is given for one run. */
const retryPauseMs = (attempt: number) => Number(process.env.LEX_SYNC_RETRY_MS ?? 5_000) * (attempt === 0 ? 1 : 3);

/**
 * Hosts that never answer a request asking for compression (Node's fetch asks for gzip, br, zstd by
 * default; curl does not): ipo.trybunal.gov.pl held every request until the timeout, so TK stood
 * on "brak połączenia ze źródłem" at nr 647 (user 2026-12-03; checked 2026-12-04: gzip — no answer
 * in 15 s, identity — 302 in 1 s).
 */
export const UNCOMPRESSED_HOSTS = new Set(["ipo.trybunal.gov.pl"]);

/** A failure of the connection, not an answer of the source. */
export function transientNetworkError(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
  const text = `${error instanceof Error ? `${error.name} ${error.message}` : String(error)} ${cause?.code ?? ""} ${cause?.message ?? ""}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket|TimeoutError|aborted due to timeout|network/iu.test(text);
}

/** The run's error with its network cause ("fetch failed (ECONNRESET)"), shown to the administrator. */
export function runErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const cause = (error as { cause?: { code?: string; message?: string } } | null)?.cause;
  // No answer within the request's time (AbortSignal.timeout): named, not a bare "brak połączenia".
  const timedOut = (error as { name?: string } | null)?.name === "TimeoutError";
  const detail = cause?.code ?? cause?.message ?? (timedOut ? "TIMEOUT" : undefined);
  return (detail && !message.includes(detail) ? `${message} (${detail})` : message).slice(0, 200);
}

const trustedIntermediates = new Set<string>();

/**
 * The missing intermediates of a host added to the process's default trust list (the roots stay
 * the only anchors: OpenSSL builds the chain up to a root it trusts). True when one was added.
 */
async function trustIntermediatesOf(host: string): Promise<boolean> {
  const found = await missingIntermediates(host).catch(() => []);
  if (!found.length) return false;
  const fresh = found.filter((pem) => !trustedIntermediates.has(pem));
  for (const pem of fresh) trustedIntermediates.add(pem);
  if (fresh.length) tls.setDefaultCACertificates([...tls.getCACertificates("default"), ...fresh]);
  return true;
}

/** A run that got no answer for this long is stopped and its build renews the connection. */
export const STALL_MS = 5 * 60_000;
/** The pause before an interrupted or stalled build connects again (user 2026-12-08: every 5 minutes). */
export const RECONNECT_MS = 5 * 60_000;
export const RUN_STALLED = "RUN_STALLED: brak odpowiedzi źródła przez 5 minut (zawieszone połączenie); odnowienie połączenia za 5 minut";
/** The disk of the databases, not the source, gave no answer for STALL_MS: the user is told which of the two to look at. */
export const DISK_SILENT = "DISK_SILENT: dysk z bazą orzeczeń nie odpowiada przez 5 minut (źródło działa albo nie było pytane); ponowienie za 5 minut";

/**
 * How long one build may hold its place while others wait: a budget of 600 requests is ten minutes of
 * a quick source, but hours of a slow one (a copy read a thousand rulings at a time, a portal that
 * answers in 5 s), and the rest stood on their first page all evening (user 2026-12-29).
 */
const turnMs = () => Number(process.env.LEX_CASE_LAW_TURN_MS) || 10 * 60_000;

const COOKIES_MAX = 4_000;

/**
 * How long one answer is waited for and how often asked again. eureka.mf.gov.pl answers within two seconds or not at
 * all (2026-12-29: 14 of 30 requests got nothing, the rest 0.2-1.7 s): 90 s for each of them, and three in a row
 * ended the run.
 */
const PATIENCE: Record<string, { answerMs: number; retries: number }> = {
  "eureka.mf.gov.pl": { answerMs: 15_000, retries: 7 },
  // Drops about three connections in four, whatever the pace (15 requests 1-12 s apart, 2027-01-01).
  "bip.lodz.rio.gov.pl": { answerMs: 60_000, retries: 9 }
};

/** An interface made for programs, one request at a time: 80 in a row at this pace answered without a refusal (2027-01-01). */
const HOST_GAP_MS: Record<string, number> = { [SP_API_HOST]: 300 };

const HELD_RETRIES = 5;
const HELD_NOTE = "przyczyna po stronie komputera: aplikacja lub komputer (uśpienie, duża operacja na bazie, zajęty dysk) stały w tym czasie i połączenia wygasły; pobieranie wznowi się samo";

export class SyncContext {
  requests = 0;
  stored = 0;
  duplicates = 0;
  waiting: string | null = null;
  /** The host of the last request (the diagnosis of a network failure names it). */
  lastHost: string | null = null;
  /** A run on the real network (runAdapter with a diagnosis): only such a run reads the open copies. */
  live = false;
  /** The checked source's routes so far (pages read directly, through the browser, refused). */
  route: { direct: number; browser: number; refused: number } | null = null;

  constructor(
    readonly db: CaseLawDatabase,
    readonly fetcher: SyncFetch,
    readonly budget: number,
    readonly gapMs: number,
    readonly now: () => Date,
    // Local OCR for scanned PDF rulings (pages without a text layer); none: such a ruling is held without text.
    readonly ocr: OcrEngine | null = null
  ) {}

  /** Set when the run stalled (no answer for STALL_MS): it stops and the build renews the connection. */
  halted = false;
  /** Whether the download is still wanted (not stopped by the administrator); a long file asks on its way. */
  wanted: () => boolean = () => true;
  /** Long files are read in a thread of their own (file-stream-thread.ts): the application, not a test's fetcher. */
  ownThread = false;
  /** When the last request ended or a document was stored (the stall check). */
  lastActivity = Date.now();
  /** Waits for the office's task (user-work.ts). */
  held = false;
  /** Pages of the document being read that stay without text (OCR missing, failed, a long scan left for later). */
  unreadPages = 0;
  /** Pages read by OCR in this run. */
  scansRead = 0;
  /** The computer had no room for OCR in this run: its further scans are left for later at once, the download goes on. */
  noRoomForOcr = false;
  /** When the last request through get() started (the pause the source is owed). */
  private lastStart = 0;

  /** Other builds wait for a place: a run longer than TURN_MS gives its own up (set by runAdapter's caller). */
  othersWait: () => boolean = () => false;
  /** Set once the run gave its place up: it has more to read, as one that spent its budget. */
  turnOver = false;
  /** The run reads a substitute until then (ms): its own work is due again. */
  until: number | null = null;
  private readonly started = Date.now();

  /** False once the run's request budget or its turn is spent: the adapter saves its state and returns. */
  get open(): boolean {
    if (!this.turnOver && ((Date.now() - this.started >= turnMs() && this.othersWait()) || (this.until !== null && this.now().getTime() >= this.until))) this.turnOver = true;
    return this.requests < this.budget && !this.waiting && !this.halted && !this.turnOver;
  }

  // Cookies per host: some portals (TK's IPO) answer only within a session they set by redirect.
  private readonly jars = new Map<string, Map<string, string>>();

  /** One request to the source, with the pause the source is owed; null for 404. */
  private async pace(host?: string): Promise<void> {
    // The place is taken before the wait: requests made side by side (inOrder) start one gap apart too.
    const owed = this.lastStart > 0 ? this.lastStart + Math.min(this.gapMs, HOST_GAP_MS[host ?? ""] ?? this.gapMs) - Date.now() : 0;
    this.lastStart = Date.now() + Math.max(0, owed);
    if (owed > 0) await new Promise((resolve) => setTimeout(resolve, owed));
    // The office's task goes first; the time it takes is no stall.
    if (userWork.paused()) {
      this.held = true;
      await userWork.idle();
      this.held = false;
      this.lastActivity = Date.now();
    }
    // Before each document: what is downloaded is stored on the runtime's thread, and a silent disk stops it.
    // A disk busy with another build's import answers late: the run waits for it. Before, one read of over 3 s ended
    // every running build at once with "brak odpowiedzi źródła przez 5 minut" (statuses of 2026-12-31, during the CBOSA file).
    if (!(await caseLawDisk.check(15_000))) await this.untilDiskAnswers();
    if (this.halted) throw new Error(RUN_STALLED);
    this.lastStart = Math.max(this.lastStart, Date.now());
  }

  private async untilDiskAnswers(limitMs = Number(process.env.LEX_DISK_WAIT_MS ?? STALL_MS)): Promise<void> {
    const since = Date.now();
    this.held = true;
    try {
      while (!(await caseLawDisk.check())) {
        if (this.halted || !this.wanted() || Date.now() - since >= limitMs) throw new Error(DISK_SILENT);
        await new Promise((resolve) => setTimeout(resolve, Math.min(5_000, limitMs)));
      }
    } finally {
      this.held = false;
      this.lastActivity = Date.now();
    }
  }

  /**
   * The run's fetcher with the pause the source is owed, for the readers that take a fetch of their
   * own: SN's repository was asked without any pause and answered 429, then 403 (2026-12-23).
   */
  readonly paced: SyncFetch = async (input, init) => {
    await this.pace();
    return this.fetcher(input, init);
  };

  async get(url: string, init: RequestInit = {}): Promise<Response | null> {
    // The pause the source is owed counts from the start of the previous request: a portal that takes
    // 2 s to answer is not made to wait another full second after it (one request at a time still).
    await this.pace(new URL(url).host);
    this.requests += 1;
    let target = url;
    let request = init;
    for (let hop = 0; ; hop += 1) {
      const host = new URL(target).host;
      this.lastHost = host;
      const jar = this.jars.get(host) ?? new Map<string, string>();
      this.jars.set(host, jar);
      // A site whose every answer adds cookies named after the last ones (RIO Rzeszów: 3, 6, 13...) refuses its own
      // header at the twentieth page (HTTP 400): a new visit begins before that.
      if ([...jar].reduce((size, [name, value]) => size + name.length + value.length + 3, 0) > COOKIES_MAX) jar.clear();
      const response = await this.fetchRetrying(target, {
        ...request,
        redirect: "manual",
        headers: {
          "user-agent": USER_AGENT,
          accept: "*/*",
          "accept-language": "pl-PL,pl;q=0.9",
          ...(UNCOMPRESSED_HOSTS.has(host) ? { "accept-encoding": "identity" } : {}),
          ...(jar.size ? { cookie: [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ") } : {}),
          ...(request.headers as Record<string, string> | undefined)
        }
      });
      for (const line of response.headers.getSetCookie?.() ?? []) {
        const pair = line.split(";")[0] ?? "";
        const at = pair.indexOf("=");
        if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location && hop < 8) {
        target = new URL(location, target).toString();
        request = {};
        continue;
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`HTTP_${response.status} ${url.slice(0, 120)}`);
      return response;
    }
  }

  /**
   * A network failure (reset, timeout, DNS) or 429/502/503/504 is tried again twice with a growing
   * pause before the run ends on it (user 2026-11-30: one dropped connection ended the run of
   * SAOS, CBOSA, TK and EUREKA with "brak połączenia ze źródłem").
   */
  private async fetchRetrying(target: string, init: RequestInit): Promise<Response> {
    const patience = PATIENCE[new URL(target).hostname] ?? { answerMs: 90_000, retries: 2 };
    let held = 0;
    for (let attempt = 0; ; attempt += 1) {
      const sent = Date.now();
      try {
        const response = await this.fetcher(target, { ...init, signal: init.signal ?? AbortSignal.timeout(patience.answerMs) });
        this.lastActivity = Date.now();
        if (attempt < 2 && [429, 502, 503, 504].includes(response.status)) {
          const after = Number(response.headers.get("retry-after"));
          await new Promise((resolve) => setTimeout(resolve, Number.isFinite(after) && after > 0 ? Math.min(after, 60) * 1000 : retryPauseMs(attempt)));
          continue;
        }
        return response;
      } catch (error) {
        // A host that sends its certificate without the intermediate one (edziennik.malopolska.uw.gov.pl,
        // checked 2026-12-04: UNABLE_TO_VERIFY_LEAF_SIGNATURE; the journal was never read): the
        // intermediate is taken from the address its certificate names, as a browser does, and the
        // request is sent again, still verified against the system's roots (courts/tls-chain.ts).
        if (attempt < 2 && isIncompleteChain(error) && (await trustIntermediatesOf(new URL(target).hostname))) continue;
        if (malformedHeader(error) && (init.method ?? "GET") === "GET") {
          const response = await lenientGet(target, init.headers, init.signal ?? AbortSignal.timeout(90_000));
          this.lastActivity = Date.now();
          return response;
        }
        // The application stood still meanwhile (thread-held.ts): asked again, not one of the source's failures.
        if (!init.signal && held < HELD_RETRIES && transientNetworkError(error) && threadWatch.heldSince(sent)) {
          held += 1;
          attempt -= 1;
          continue;
        }
        if (attempt >= patience.retries || !transientNetworkError(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryPauseMs(Math.min(attempt, 1))));
      }
    }
  }

  async html(url: string, init: RequestInit = {}): Promise<string | null> {
    const response = await this.get(url, init);
    return response ? response.text() : null;
  }

  /** Stores a document unless the same ruling is already held from another official source. */
  store(card: Card, text: string | null): boolean {
    if (this.unreadPages > 0) noteUnreadScan(this.db, card);
    this.unreadPages = 0;
    if (this.db.duplicateOf(card.source, card.signatures, card.date, card.kind ?? null, text && text.length > 40 ? text : null, card.origin === SECONDARY_ORIGIN)) {
      this.duplicates += 1;
      return false;
    }
    const body = text && text.length > 40 ? text : null;
    // A document held from an open copy: the official one replaces it, and where they differ is counted.
    const copy = card.origin ? null : this.db.heldCopy(`${card.source}:${card.sourceId}`);
    if (copy) recordCopyCheck(this.db, card.source, copy.card.id, copyDifferences(copy, { card, text: body }));
    const kept = this.db.upsert(card, body, []);
    if (kept) this.stored += 1;
    // An official ruling (or a copy of an official base) takes the place of PrawMi's copy of it.
    if (kept && !SECONDARY_SOURCES.has(card.source) && card.origin !== SECONDARY_ORIGIN) this.db.dropSecondary(card.signatures, card.date, card.kind ?? null, body, `${card.source}:${card.sourceId}`);
    // An original read from its source removes the other bases' open copies of the same ruling.
    if (kept && !card.origin && !SECONDARY_SOURCES.has(card.source)) this.db.dropOtherCopies(card.source, card.signatures, card.date, card.kind ?? null, body, `${card.source}:${card.sourceId}`);
    return kept;
  }

  today(): string {
    return this.now().toISOString().slice(0, 10);
  }
}

export type SyncAdapter = {
  source: CaseLawSource;
  label: string;
  run(ctx: SyncContext): Promise<void>;
  /** The state as text for the settings window. */
  progress(db: CaseLawDatabase): string;
  /**
   * The secondary source (PrawMi) of an official base, run on a fresh connection when the official
   * source broke off (network error, stall, the portal's check): another host still answers.
   */
  secondary?(ctx: SyncContext): Promise<void>;
};

// ── dates ──
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nextMonth(day: string): string {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  return date.toISOString().slice(0, 10);
}

function monthEnd(day: string): string {
  return addDays(nextMonth(day), -1);
}


/** "z dnia 16 czerwca 2005 r." -> "2005-06-16". */
export const polishDate = (text: string): string | null => firstWordDate(text);

const squeeze = (value: string): string => value.replace(/\s+/gu, " ").trim();

/** Day-window state: the full pass from the oldest day, then a rolling window of recent days. */
type DayState = { phase: "FULL" | "INCREMENTAL"; day: string; page: number; since: string | null; v?: number; span?: number };

function dayProgress(state: DayState | null, first: string): string {
  if (!state) return `nie rozpoczęto (od ${first})`;
  if (state.phase === "FULL") return `pełne pobieranie: ${state.day}, strona ${state.page}`;
  return `pobrane w całości (${state.since?.slice(0, 10) ?? "?"}); dociąganie nowych`;
}

/** Number-sequence state: documents by their number in the source, up to the newest known. */
type NumberState = { next: number; max: number | null; completedAt: string | null };

function numberProgress(state: NumberState | null, skipped = ""): string {
  if (!state) return "nie rozpoczęto";
  if (state.completedAt) return `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych od nr ${state.next}${skipped}`;
  return `pełne pobieranie: nr ${state.next}${state.max ? ` z ${state.max}` : ""}${skipped}`;
}

/**
 * One document of a number sequence. A document the source answers with an error page (KIO nr 9015:
 * HTTP_500, user 2026-12-02) is skipped at once; one that fails on the connection (TK nr 647:
 * "brak połączenia ze źródłem") is tried again in the next runs and skipped after the third. 401/403
 * and a source waiting for the user's session go up as before (the window flows wait on them).
 */
const ITEM_ATTEMPTS = 3;
const SERVER_ERROR = /HTTP_5\d\d/u;
type ItemFailure = { id: number | string; count: number };
type SkippedItems = { count: number; last: Array<number | string> };

export function skippedProgress(db: CaseLawDatabase, source: string): string {
  const skipped = db.state<SkippedItems>(`${source}:SKIP`);
  return skipped?.count ? `; pominięto ${skipped.count} (błąd źródła${skipped.last.length ? `, ostatnio nr ${skipped.last.at(-1)}` : ""})` : "";
}

async function guardedItem<T, I extends number | string = number>(ctx: SyncContext, source: string, id: I, one: (id: I) => Promise<T>, skippedValue: T, skipAnswered = true): Promise<T> {
  const key = `${source}:FAIL`;
  try {
    const result = await one(id);
    // Only this item's own count: the page read before a failing ruling succeeds every run and
    // cleared it, so the ruling was never skipped (SN 2016-03, page 28).
    if (ctx.db.state<ItemFailure>(key)?.id === id) ctx.db.saveState(key, null);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A wall or a changed answer of the whole source is no one item's failure: it goes up as it is.
    // 429 (too many requests) is the source slowing everyone down, never one item's fault: the run
    // ends and the next one asks for the same item (user 2026-12-08: SN skipped page after page).
    // Nor is a disk of this computer that does not answer.
    if (ctx.waiting || !caseLawDisk.answers || /HTTP_(40[13]|429)|BOT_PROTECTION|SCHEMA_DRIFT|_CAPTCHA/u.test(message)) throw error;
    // A source whose error pages come from load (sn.pl) passes skipAnswered=false: an error page
    // ends the run like a connection failure instead of skipping the item at once.
    if (!skipAnswered && /HTTP_5\d\d|UPSTREAM_ERROR/u.test(message)) throw error;
    const answered = /HTTP_(5\d\d|4\d\d)/u.test(message);
    const failure = ctx.db.state<ItemFailure>(key);
    const count = failure?.id === id ? failure.count + 1 : 1;
    if (!answered && count < ITEM_ATTEMPTS) {
      ctx.db.saveState(key, { id, count });
      throw error;
    }
    ctx.db.saveState(key, null);
    const skipped = ctx.db.state<SkippedItems>(`${source}:SKIP`) ?? { count: 0, last: [] };
    ctx.db.saveState(`${source}:SKIP`, { count: skipped.count + 1, last: [...skipped.last, id].slice(-20) });
    return skippedValue;
  }
}

/**
 * Several documents asked for side by side, recorded one after another in their order: `done` moves the saved place
 * only past documents already answered, so a failure ends the run at the first one that failed.
 */
async function inOrder<T>(ctx: SyncContext, source: string, ids: readonly number[], one: (id: number) => Promise<T>, skippedValue: T, done: (id: number, result: T) => void): Promise<void> {
  const answers = await Promise.allSettled(ids.map((id) => one(id)));
  for (const [index, answer] of answers.entries()) {
    done(ids[index]!, await guardedItem(ctx, source, ids[index]!, async () => {
      if (answer.status === "rejected") throw answer.reason;
      return answer.value;
    }, skippedValue));
  }
}

async function numberSequence(
  ctx: SyncContext,
  source: string,
  newest: () => Promise<number | null>,
  one: (id: number) => Promise<void>
): Promise<void> {
  let state = ctx.db.state<NumberState>(source) ?? { next: 1, max: null, completedAt: null };
  const max = await newest();
  if (max) state = { ...state, max: Math.max(max, state.max ?? 0) };
  ctx.db.saveState(source, state);
  while (ctx.open && state.max !== null && state.next <= state.max) {
    await guardedItem(ctx, source, state.next, one, undefined);
    state = { ...state, next: state.next + 1 };
    if (state.next > (state.max ?? 0) && !state.completedAt) state = { ...state, completedAt: ctx.now().toISOString() };
    ctx.db.saveState(source, state);
  }
}

/**
 * Number sequence walked from the newest number down, so the recent documents arrive first
 * (WSD: the newest rulings carry the highest numbers, the lowest ones are empty or pre-war WKD).
 * Numbers above the last known top are fetched before the walk down continues. A state saved by
 * numberSequence (ascending, `next`) is taken over: numbers below its `next` are not fetched again.
 */
type NewestFirstState = {
  order: "DESC";
  top: number;
  down: number;
  floor: number;
  max: number | null;
  /** Highest number found holding a document; `max` adds the margin above it. */
  hit?: number;
  completedAt: string | null;
};

function newestFirstState(state: NumberState | NewestFirstState | null): NewestFirstState | null {
  if (!state) return null;
  if ("order" in state) return state;
  const max = state.max ?? 0;
  return { order: "DESC", top: max, down: max, floor: Math.max(0, state.next - 1), max: state.max, completedAt: state.completedAt };
}

function newestFirstProgress(saved: NumberState | NewestFirstState | null): string {
  const state = newestFirstState(saved);
  if (!state) return "nie rozpoczęto";
  if (state.completedAt) return `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych od nr ${state.top + 1}`;
  return `pobieranie od najnowszych: nr ${state.down}${state.max ? ` (zakres 1–${state.max})` : ""}`;
}

async function newestFirstSequence(
  ctx: SyncContext,
  source: string,
  /** Highest number holding a document (searched from `known`); null when it cannot be read. */
  newest: (known: number) => Promise<number | null>,
  /** True when the number held a document. */
  one: (id: number) => Promise<boolean>,
  margin = 0,
  /** Numbers asked for side by side. */
  width = 1
): Promise<void> {
  const saved = newestFirstState(ctx.db.state<NumberState | NewestFirstState>(source));
  // `hit`, not `max`: max carries the margin, and searching from it would add the margin on every run.
  const found = await newest(saved?.hit ?? saved?.max ?? 0);
  let state = saved;
  if (!state) {
    if (!found) return;
    state = { order: "DESC", top: found, down: found, floor: 0, max: found + margin, hit: found, completedAt: null };
  } else if (found) {
    const hit = Math.max(found, state.hit ?? 0);
    state = { ...state, hit, max: Math.max(hit + margin, state.max ?? 0) };
  }
  ctx.db.saveState(source, state);
  const steps = (from: number, to: number, next: (id: number) => Partial<NewestFirstState>) => {
    const direction = to < from ? -1 : 1;
    const ids = Array.from({ length: Math.min(width, Math.abs(to - from) + 1) }, (_, index) => from + index * direction);
    return inOrder(ctx, source, ids, one, false, (id, held) => record(id, next(id), held));
  };
  const record = (id: number, next: Partial<NewestFirstState>, held: boolean) => {
    state = { ...state!, ...next, ...(held && id > (state!.hit ?? 0) ? { hit: id, max: Math.max(id + margin, state!.max ?? 0) } : {}) };
    ctx.db.saveState(source, state);
  };
  // 1. New numbers up to the highest one known to hold a document.
  while (ctx.open && state.top < (state.hit ?? 0)) await steps(state.top + 1, state.hit ?? 0, (id) => ({ top: id }));
  // 2. The walk down, newest first.
  while (ctx.open && state.down > state.floor) {
    await steps(state.down, state.floor + 1, (id) => ({ down: id - 1, ...(id - 1 <= state!.floor && !state!.completedAt ? { completedAt: ctx.now().toISOString() } : {}) }));
  }
  // 3. The margin above the last hit: numbers there may still hold documents.
  while (ctx.open && state.completedAt && state.max !== null && state.top < state.max) await steps(state.top + 1, state.max, (id) => ({ top: id }));
}

// ── Portal Orzeczeń Sądów Powszechnych (orzeczenia.ms.gov.pl) ──
export const SP_HOST = "orzeczenia.ms.gov.pl";
const SP = `https://${SP_HOST}`;
/**
 * The portal's picture code (too many requests), handled as sn.pl: the build waits, the portal's window
 * opens, the user types the code there and the build goes on with that window's session (user
 * 2026-12-05: "SP_CAPTCHA … wznowi się samo po przerwie" and it did not).
 */
export const SP_WAITING = "czeka na przepisanie kodu z obrazka w oknie Portalu Orzeczeń otwartym w przeglądarce (Edge/Chrome); po przejściu okno zamknie się samo, a pobieranie wznowi się samo (ponowienie co 5 minut)";
const SP_CAPTCHA_PAGE = /zbyt du\u017c\u0105 liczb\u0119 zapyta\u0144|kod z obrazka/iu;
/**
 * The portal's check: its picture code, or F5's rejection in front of it. A page with results or one
 * ruling is not, whatever its text says (user 2026-12-09: the system browser's window, as RPO).
 */
export const isSpCheck = (html: string) =>
  !/big_number|single_result/u.test(html) && (SP_CAPTCHA_PAGE.test(html) || isF5RejectPage(html));
/** The session the user opened in the portal's window, for every request of the build. */
const spInit = (): RequestInit => {
  const headers = lawSourceSessionHeaders(SP_HOST);
  return headers ? { headers } : {};
};
const SP_FIRST = "1950-01-01";

export function spSearchUrl(from: string | null, to: string | null, page: number, sort = "score/descending"): string {
  return `${SP}/search/advanced/${"$N/".repeat(7)}${from ?? "$N"}/${to ?? "$N"}/${"$N/".repeat(6)}${sort}/${page}`;
}

export type SpItem = { id: string; signature: string; kind: string | null; court: string; date: string | null; published: string | null; nonFinal: boolean };

// The portal's own "no hits" notice (checked against jamarpl21/prawo-pl-eli, orzeczenia-ms api.md,
// 2026-10-05): only this page is zero; a page without the counter and without it is not.
const SP_NO_HITS = /Nie znaleziono \u017cadnego wyniku pasuj\u0105cego do zapytania/u;

export function spResults(html: string): { total: number; items: SpItem[] } {
  // A page without the hit counter (an empty 200 answer of the portal, a changed page) is not "no
  // rulings": counting it as 0 skipped whole years with nothing stored (live check 2026-12-01).
  const counter = /big_number">\s*([\d\s]+)/u.exec(html)?.[1];
  // Too many requests: the portal answers a full page with a picture code instead of the results
  // (live check 2026-12-02). Read as "0 rulings" it skipped whole years: 460 of 462 032 documents.
  if (counter === undefined && SP_CAPTCHA_PAGE.test(html)) {
    throw new Error("SP_CAPTCHA: portal ograniczył liczbę zapytań (kod z obrazka); pobieranie wznowi się samo po przerwie");
  }
  if (counter === undefined) {
    if (SP_NO_HITS.test(squeeze(plainText(html)))) return { total: 0, items: [] };
    // A real page of the portal (menu, form, footer) is long; an empty or cut answer is not a page.
    if (html.trim().length < 2_000) throw new Error(`SP_PAGE_EMPTY: pusta odpowiedź portalu (${html.length} B) — portal nie odpowiedział treścią`);
    if (/\/TSPD\/|<title>\s*(?:Po\u0142\u0105czenie odrzucone|Request Rejected)/iu.test(html)) {
      throw new Error("SP_BOT_PROTECTION: portal odrzucił zapytanie (F5); pobieranie wznowi się samo po przerwie");
    }
    throw new Error("SP_PAGE_UNKNOWN: strona portalu bez liczby trafień i bez komunikatu o braku wyników");
  }
  const total = Number(counter.replace(/\s+/gu, ""));
  const items: SpItem[] = [];
  // A ruling not yet final has the class "single_result invalid" on some pages.
  for (const block of html.split(/<div class="single_result(?:\s[^"]*)?">/u).slice(1)) {
    // The link may carry the searched phrase in its path (/details/<phrase>/<ID>): the ID is its last segment.
    const id = /href="(?:https?:\/\/[^"/]+)?\/details\/[^"]*\/([^"/]+)"/u.exec(block)?.[1];
    const signature = plainText(/<h4>\s*<a[^>]*>([\s\S]*?)<\/a>/u.exec(block)?.[1] ?? "").trim();
    if (!id || !signature) continue;
    const all = [...block.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gu)].map((match) => squeeze(plainText(match[1]!)));
    const nonFinal = all.some((line) => /^orzeczenie\s+nieprawomocne$/iu.test(line));
    const lines = all.filter((line) => !/^orzeczenie\s+nieprawomocne$/iu.test(line));
    items.push({
      id,
      signature,
      kind: lines[0] ?? null,
      court: lines[1] ?? "",
      date: /Data orzeczenia:\s*(\d{4}-\d{2}-\d{2})/u.exec(block)?.[1] ?? null,
      published: /Data publikacji:\s*(\d{4}-\d{2}-\d{2})/u.exec(block)?.[1] ?? null,
      nonFinal
    });
  }
  return { total, items };
}

type SpMissing = { count: number; last: string[] };

async function spItem(ctx: SyncContext, item: SpItem): Promise<boolean> {
  if (ctx.db.has("SP", item.id) || (copyState(ctx.db, "SP")?.done && ctx.db.holds("SP", item.id))) return false;
  let html: string | null;
  try {
    html = await ctx.html(`${SP}/content/$N/${item.id}`, spInit());
    // The picture code instead of the text: never stored as the ruling's text.
    if (html !== null && !html.includes("single_result") && SP_CAPTCHA_PAGE.test(html)) {
      throw new Error("SP_CAPTCHA: portal ograniczył liczbę zapytań (kod z obrazka)");
    }
  } catch (error) {
    // The portal's "Błąd danych" (HTTP 400) on the text tab (jamarpl21/prawo-pl-eli: an MS outage,
    // 24.09-early 10.2026): the ruling is kept with its card and link, its text counted as missing.
    if (!/HTTP_400/u.test(error instanceof Error ? error.message : String(error))) throw error;
    html = null;
    const missing = ctx.db.state<SpMissing>("SP:NOTEXT") ?? { count: 0, last: [] };
    ctx.db.saveState("SP:NOTEXT", { count: missing.count + 1, last: [...missing.last, item.id].slice(-20) });
  }
  let text: string | null = null;
  if (html !== null) {
    const start = html.indexOf("single_result");
    const end = html.indexOf("Deklaracja dostępności", start);
    text = squeeze(plainText(html.slice(start >= 0 ? html.indexOf(">", start) + 1 : 0, end > start ? end : undefined)));
  }
  return ctx.store(
    {
      source: "SP", sourceId: item.id, court: item.court, courtType: "COMMON", division: null, signatures: [item.signature],
      date: item.date, kind: item.kind, judges: [], keywords: item.nonFinal ? ["orzeczenie nieprawomocne"] : [], legalBases: [], summary: null,
      url: `${SP}/details/$N/${item.id}`, modified: item.published
    },
    text
  );
}

/**
 * The portal does not fix the order of rulings with an equal sort key: one day's pages repeat some
 * and leave out others (jamarpl21/prawo-pl-eli measured 18-26 of 28 one-day rulings in one pass).
 * A day with more than one page is walked again until all its rulings are seen, at most this many
 * passes in a row without a new one.
 */
const SP_DAY_STALE_ROUNDS = 3;
type SpDay = { seen: string[]; total: number; stale: number; round: number };

/** The portal's own pages: read only when its interface (case-law-sp-api.ts) does not answer. */
export const spPortalAdapter: SyncAdapter = {
  source: "SP",
  label: "Portal Orzeczeń Sądów Powszechnych",
  progress: (db) => {
    const noText = db.state<SpMissing>("SP:NOTEXT")?.count ?? 0;
    const short = db.state<SpMissing>("SP:SHORT")?.count ?? 0;
    return dayProgress(db.state<DayState>("SP"), SP_FIRST)
      + (db.state("SP:waiting") ? `; ${SP_WAITING}` : "")
      + (noText ? `; bez treści ${noText} (portal: „Błąd danych”)` : "")
      + (short ? `; nieodczytane z list dziennych ${short} (portal nie podał ich na żadnej stronie)` : "")
      + skippedProgress(db, "SP");
  },
  async run(ctx) {
    let state = ctx.db.state<DayState>("SP") ?? { phase: "FULL", day: SP_FIRST, page: 1, since: null, v: 2 };
    // A pass completed before the picture-code page was recognised skipped years read as empty:
    // it is walked again (held rulings are not fetched twice).
    const save = () => ctx.db.saveState("SP", state);
    if (!state.v) {
      state = { phase: "FULL", day: SP_FIRST, page: 1, since: null, v: 2 };
      save();
    }
    // With the open copy read, its 436 thousand rulings are not asked for one by one: the portal wants its picture
    // code after some 20 texts, so the walk stood at it for good (user 2026-12-29). The check of counts (withGaps)
    // brings what the copy lacks, this run the new publications; a copied ruling is read at the portal when cited.
    if (state.phase === "FULL" && copyState(ctx.db, "SP")?.done) {
      state = { phase: "INCREMENTAL", day: ctx.today(), page: 1, since: ctx.now().toISOString(), v: 2 };
      save();
    }
    try {
      while (ctx.open) {
        if (state.phase === "INCREMENTAL") {
          // Newest publications first, over all dates, until a page brings nothing new.
          const html = await ctx.html(spSearchUrl(SP_FIRST, ctx.today(), state.page, "datapublikacji/descending"), spInit());
          const { items } = html === null ? { items: [] } : spResults(html);
          let fresh = 0;
          for (const item of items) if (ctx.open && (await guardedItem(ctx, "SP", item.id, () => spItem(ctx, item), false, false))) fresh += 1;
          if (!ctx.open) return save();
          state = fresh === 0 || items.length === 0 || state.page >= 500 ? { ...state, page: 1, since: ctx.now().toISOString() } : { ...state, page: state.page + 1 };
          save();
          if (state.page === 1) return;
          continue;
        }
        if (state.day > ctx.today()) {
          state = { phase: "INCREMENTAL", day: ctx.today(), page: 1, since: ctx.now().toISOString(), v: 2 };
          save();
          continue;
        }
        if (state.page === 1 && state.day.endsWith("-01-01")) {
          // An empty year is skipped with one request (the portal starts in the 1990s; month by month
          // from 1950 took the whole budget of several runs, user 2026-11-30).
          const year = spResults((await ctx.html(spSearchUrl(state.day, `${state.day.slice(0, 4)}-12-31`, 1), spInit())) ?? '<i class="big_number">0</i>');
          if (year.total === 0) {
            state = { ...state, day: `${Number(state.day.slice(0, 4)) + 1}-01-01` };
            save();
            continue;
          }
        }
        if (state.page === 1 && state.day.endsWith("-01")) {
          // An empty month is skipped with one request.
          const month = spResults((await ctx.html(spSearchUrl(state.day, monthEnd(state.day), 1), spInit())) ?? '<i class="big_number">0</i>');
          if (month.total === 0) {
            state = { ...state, day: nextMonth(state.day) };
            save();
            continue;
          }
        }
        const { total, items } = spResults((await ctx.html(spSearchUrl(state.day, state.day, state.page), spInit())) ?? '<i class="big_number">0</i>');
        const held = ctx.db.state<SpDay & { day: string; atStart: number }>("SP:DAY");
        // A changed hit count means the day's list changed: what was seen is counted again.
        let day = held && held.day === state.day && held.total === total ? held : { day: state.day, seen: [], total, stale: held?.day === state.day ? held.stale + 1 : 0, round: 1, atStart: 0 };
        for (const item of items) {
          if (!ctx.open) return save();
          // One ruling that fails on the connection run after run is skipped after the third (as KIO, SN).
          // An error page of the overloaded portal ends the run; the ruling is asked for again (user 2026-12-08).
          await guardedItem(ctx, "SP", item.id, () => spItem(ctx, item), false, false);
          if (!day.seen.includes(item.id)) day = { ...day, seen: [...day.seen, item.id] };
        }
        const nextDay = () => {
          ctx.db.saveState("SP:DAY", null);
          state = { ...state, day: addDays(state.day, 1), page: 1 };
        };
        if (state.page * 10 < total && items.length) {
          state = { ...state, page: state.page + 1 };
          ctx.db.saveState("SP:DAY", total > 10 ? day : null);
        } else if (total <= 10 || day.seen.length >= total) {
          nextDay();
        } else {
          const stale = day.seen.length > day.atStart ? 0 : day.stale + 1;
          if (stale >= SP_DAY_STALE_ROUNDS) {
            const short = ctx.db.state<{ count: number; last: string[] }>("SP:SHORT") ?? { count: 0, last: [] };
            ctx.db.saveState("SP:SHORT", { count: short.count + (total - day.seen.length), last: [...short.last, state.day].slice(-20) });
            nextDay();
          } else {
            ctx.db.saveState("SP:DAY", { ...day, stale, round: day.round + 1, atStart: day.seen.length });
            state = { ...state, page: 1 };
          }
        }
        save();
      }
    } catch (error) {
      // The picture code: the build waits for the user's window (as sn.pl) instead of failing run after run.
      // HTTP_403: the checked fetcher opened the system browser's window for the picture code.
      if (!/SP_CAPTCHA|HTTP_403/u.test(error instanceof Error ? error.message : String(error))) throw error;
      ctx.waiting = SP_WAITING;
      ctx.db.saveState("SP:waiting", { at: ctx.now().toISOString() });
      save();
    } finally {
      // The portal answered (every way out of the loop but the picture code): no longer waited for.
      if (!ctx.waiting && ctx.db.state("SP:waiting")) ctx.db.saveState("SP:waiting", null);
    }
  }
};

// ── the portal's official interface: the first source of the common courts ──
/** The open copy shows the portal as of this day (its revision is of 7 April 2025). */
const SP_COPY_DAY = "2025-04-01";
const SP_API_WINDOW_DAYS = 7;
/** So many runs in a row without an answer of the interface before the portal's pages are read instead. */
const SP_API_FAILURES = 3;
type SpWalk = { day: string; offset: number };
/** Two walks: by the day of publication (new rulings), by the day of the last change (corrected ones). */
type SpApiState = { published: SpWalk; updated: SpWalk; doneAt: string | null };

async function spApiRuling(ctx: SyncContext, item: SpApiItem): Promise<boolean> {
  let record: string | null = null;
  let content: string | null = null;
  try {
    record = await ctx.html(spApiRecordUrl(item.id));
    content = await ctx.html(spApiTextUrl(item.id));
  } catch (error) {
    // 400: the interface has the card and no file behind it; the ruling stays with its card and link.
    if (!/HTTP_400/u.test(error instanceof Error ? error.message : String(error))) throw error;
  }
  const text = content ? spApiText(content) : null;
  if (!text) {
    const missing = ctx.db.state<SpMissing>("SP:NOTEXT") ?? { count: 0, last: [] };
    ctx.db.saveState("SP:NOTEXT", { count: missing.count + 1, last: [...missing.last, item.id].slice(-20) });
  }
  return ctx.store(spApiCard(item, record, text), text);
}

const spApiPage = async (ctx: SyncContext, range: SpApiRange, offset: number, limit?: number) => spApiList((await ctx.html(spApiListUrl(range, offset, limit))) ?? "");

async function spApiRun(ctx: SyncContext): Promise<void> {
  const start = copyState(ctx.db, "SP")?.done ? SP_COPY_DAY : SP_API_FIRST;
  let state = ctx.db.state<SpApiState>("SP:API") ?? { published: { day: start, offset: 0 }, updated: { day: start, offset: 0 }, doneAt: null };
  const today = ctx.today();
  for (const walk of ["published", "updated"] as const) {
    const by = walk === "published" ? "publicationDate" : "lastUpdate";
    for (;;) {
      if (!ctx.open) return;
      const { day, offset } = state[walk];
      // Rulings of one day change their order between the interface's pages, and a list read page after page
      // missed some (3 029 of 460 908, 2027-01-01): a window is cut until its list fits on one page.
      let days = offset ? 1 : SP_API_WINDOW_DAYS;
      let to = addDays(day, days);
      let { total, items } = await spApiPage(ctx, { by, from: day, to }, offset);
      while (!offset && total > items.length && days > 1) {
        days = Math.floor(days / 2);
        to = addDays(day, days);
        ({ total, items } = await spApiPage(ctx, { by, from: day, to }, 0));
      }
      for (const item of items) {
        const known = ctx.db.cardOf("SP", item.id);
        if (known && (walk === "published" || (item.updated ?? "") <= (known.modified ?? ""))) continue;
        if (!ctx.open) return;
        await guardedItem(ctx, "SP", item.id, () => spApiRuling(ctx, item), false, false);
      }
      const last = offset + SP_API_PAGE >= total;
      // The last window is asked for again next time, from yesterday on: rulings still come in today.
      state = { ...state, [walk]: !last ? { day, offset: offset + SP_API_PAGE } : to > today ? { day: [day, addDays(today, -1)].sort().at(-1)!, offset: 0 } : { day: to, offset: 0 } };
      ctx.db.saveState("SP:API", state);
      if (last && to > today) break;
    }
  }
  const since = ctx.now().toISOString();
  ctx.db.saveState("SP:API", { ...state, doneAt: since });
  ctx.db.saveState("SP", { phase: "INCREMENTAL", day: today, page: 1, since, v: 2 });
}

export const spAdapter: SyncAdapter = {
  source: "SP",
  label: "Portal Orzeczeń Sądów Powszechnych",
  progress: (db) => {
    const state = db.state<SpApiState>("SP:API");
    if (!state || state.doneAt) return spPortalAdapter.progress(db);
    const day = `publikacje z ${state.published.day}`;
    return (copyState(db, "SP")?.done ? `pobrane z kopii; dociąganie nowszych: ${day}` : `pełne pobieranie: ${day}`) + skippedProgress(db, "SP");
  },
  async run(ctx) {
    const failures = ctx.db.state<{ count: number }>("SP:APIFAIL")?.count ?? 0;
    try {
      await spApiRun(ctx);
      if (failures) ctx.db.saveState("SP:APIFAIL", null);
      if (ctx.db.state("SP:waiting")) ctx.db.saveState("SP:waiting", null);
    } catch (error) {
      ctx.db.saveState("SP:APIFAIL", { count: failures + 1 });
      // A short break of the interface is waited out: the portal's pages end at its picture code after some 20 texts.
      if (failures + 1 < SP_API_FAILURES) throw error;
      await spPortalAdapter.run(ctx);
    }
  }
};

// ── CBOSA (orzeczenia.nsa.gov.pl): NSA and WSA ──
const CBOSA = "https://orzeczenia.nsa.gov.pl";
const CBOSA_FIRST = "1980-01-01";
const CBOSA_WINDOW_DAYS = 60;
// No answer within this time ends the run (renewed after 30 s) instead of hanging until the stall check.
const CBOSA_TIMEOUT_MS = 90_000;
// CBOSA is read past ctx.get (its own cookie session): the host is named for the diagnosis of a
// broken connection (user 2026-12-08: "brak połączenia ze źródłem" with no cause and no diagnosis).
const CBOSA_HOST = new URL(CBOSA).host;
/**
 * CBOSA drops the server's connections mid-exchange (reset, 502/503; user 2026-12-09: "połączenie bywa
 * zrywane"): the system browser's tab sends the same requests; a check it does not pass opens its window.
 */
export const CBOSA_WAITING = "czeka na CBOSA: serwer zrywa połączenia aplikacji, a przeglądarka bez okna nie przeszła weryfikacji, więc otwarto okno przeglądarki (Edge/Chrome); po przejściu okno zamknie się samo, a pobieranie wznowi się samo (ponowienie co 5 minut)";

/** A further page of CBOSA's results; an error page is not an empty page (it skipped its rulings). */
async function cbosaPage(ctx: SyncContext, page: number, cookies: string[]): Promise<string> {
  ctx.requests += 1;
  ctx.lastHost = CBOSA_HOST;
  const reply = await fetchCbosa(ctx.fetcher as CaseLawSearchFetch, `${CBOSA}/cbo/find?p=${page}`, { method: "GET", signal: AbortSignal.timeout(CBOSA_TIMEOUT_MS) }, cookies);
  if (!reply.response.ok) throw new Error(`CBOSA_HTTP_${reply.response.status}`);
  return reply.response.text();
}

async function cbosaSearch(ctx: SyncContext, from: string, to: string): Promise<{ html: string; cookies: string[] }> {
  ctx.requests += 2;
  ctx.lastHost = CBOSA_HOST;
  const warm = await fetchCbosa(ctx.fetcher as CaseLawSearchFetch, `${CBOSA}/cbo/query`, { method: "GET", signal: AbortSignal.timeout(CBOSA_TIMEOUT_MS) }, []);
  const form = new URLSearchParams({
    wszystkieSlowa: "", wystepowanie: "gdziekolwiek", odmiana: "on", sygnatura: "", sad: "dowolny", rodzaj: "dowolny",
    symbole: "", odDaty: from, doDaty: to, sedziowie: "", funkcja: "", submit: "Szukaj"
  });
  const first = await fetchCbosa(
    ctx.fetcher as CaseLawSearchFetch,
    `${CBOSA}/cbo/search`,
    { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: CBOSA, Referer: `${CBOSA}/cbo/query` }, body: form.toString(), signal: AbortSignal.timeout(CBOSA_TIMEOUT_MS) },
    warm.cookies
  );
  if (!first.response.ok) throw new Error(`CBOSA_HTTP_${first.response.status}`);
  return { html: await first.response.text(), cookies: first.cookies };
}

/**
 * The hit count of a CBOSA results page. Only the page "Nie znaleziono orzeczeń spełniających podany
 * warunek!" is a verified zero; a page without the counter ("Błąd przy szukaniu orzeczeń", an
 * overloaded server) is not: read as 0 it skipped whole months (the same class of error as the SP
 * portal). Contract after the MIT-licensed jamarpl21/prawo-pl-eli (prawo-pl-cbosa, references/api.md).
 */
export function cbosaCount(html: string): number {
  const total = cbosaTotal(html);
  if (total !== undefined) return total;
  if (/Nie znaleziono orzecze\u0144 spe\u0142niaj\u0105cych podany warunek/iu.test(squeeze(plainText(html)))) return 0;
  if (/Niepoprawny format daty/iu.test(html)) throw new Error("CBOSA_QUERY_REJECTED: niepoprawny format daty");
  throw new Error("CBOSA_PAGE_UNKNOWN: strona bez licznika wyników (awaria albo przeciążenie CBOSA) — miejsce zachowane");
}

/** "orzeczenie prawomocne" / "orzeczenie nieprawomocne" from the decision's date cell; null when absent. */
export function cbosaFinality(html: string): string | null {
  return /orzeczenie\s+(nie)?prawomocne/iu.exec(html)?.[0]?.replace(/\s+/gu, " ").toLocaleLowerCase("pl") ?? null;
}

async function cbosaDocument(ctx: SyncContext, id: string, cookies: string[]): Promise<void> {
  if (ctx.db.has("CBOSA", id)) return;
  ctx.requests += 1;
  ctx.lastHost = CBOSA_HOST;
  const reply = await fetchCbosa(ctx.fetcher as CaseLawSearchFetch, `${CBOSA}/doc/${id}`, { method: "GET", signal: AbortSignal.timeout(CBOSA_TIMEOUT_MS) }, cookies);
  // Only a missing ruling is passed over; an error page of the overloaded server dropped the ruling
  // without a trace (it was never asked for again): it now ends the run and is asked for again.
  if (reply.response.status === 404) return;
  if (!reply.response.ok) throw new Error(`CBOSA_HTTP_${reply.response.status}`);
  const html = await reply.response.text();
  const signatures = cbosaCaseNumber(html);
  if (!signatures.length) return;
  const date = cbosaField(html, "Data orzeczenia")?.trim().slice(0, 10) ?? null;
  const court = squeeze(cbosaField(html, "Sąd") ?? "");
  const kind = /<title\b[^>]*>[^<]*?-\s*(Wyrok|Postanowienie|Uchwała)/iu.exec(html)?.[1] ?? null;
  const body = html.replace(/<(?:nav|header|footer)\b[\s\S]*?<\/(?:nav|header|footer)>/giu, "");
  ctx.store(
    {
      source: "CBOSA", sourceId: id, court, courtType: "ADMINISTRATIVE", division: null, signatures, date, kind,
      judges: [], keywords: cbosaFinality(html) ? [cbosaFinality(html)!] : [], legalBases: [], summary: null, url: `${CBOSA}/doc/${id}`, modified: null
    },
    squeeze(plainText(body))
  );
}

export const cbosaAdapter: SyncAdapter = {
  source: "CBOSA",
  label: "CBOSA — orzeczenia NSA i WSA",
  progress: (db) => dayProgress(db.state<DayState>("CBOSA"), CBOSA_FIRST) + skippedProgress(db, "CBOSA"),
  async run(ctx) {
    try {
      await cbosaRun(ctx);
    } catch (error) {
      // CHECK_WAITING_STATUS of the checked fetcher: the user's window is open; the place is kept.
      if (!/CBOSA_HTTP_403/u.test(error instanceof Error ? error.message : String(error))) throw error;
      ctx.waiting = CBOSA_WAITING;
    }
  }
};

async function cbosaRun(ctx: SyncContext): Promise<void> {
    let state = ctx.db.state<DayState>("CBOSA") ?? { phase: "FULL", day: CBOSA_FIRST, page: 1, since: null };
    const save = () => ctx.db.saveState("CBOSA", state);
    while (ctx.open) {
      if (state.day > ctx.today()) {
        // Full pass (or a window of recent days) done: next runs read the last weeks again.
        state = { phase: "INCREMENTAL", day: addDays(ctx.today(), -CBOSA_WINDOW_DAYS), page: 1, since: ctx.now().toISOString() };
        save();
        return;
      }
      if (state.page === 1 && state.day.endsWith("-01")) {
        const month = await cbosaSearch(ctx, state.day, monthEnd(state.day));
        if (cbosaCount(month.html) === 0) {
          state = { ...state, day: nextMonth(state.day) };
          save();
          continue;
        }
      }
      // A search session per day: its first page comes with the search, the next ones by number.
      const search = await cbosaSearch(ctx, state.day, state.day);
      const total = cbosaCount(search.html);
      let page = 1;
      let html = search.html;
      while (page < state.page && ctx.open) {
        page += 1;
        html = await cbosaPage(ctx, page, search.cookies);
      }
      for (;;) {
        for (const id of cbosaDocIds(html)) {
          if (!ctx.open) return save();
          await guardedItem(ctx, "CBOSA", id, () => cbosaDocument(ctx, id, search.cookies), undefined, false);
        }
        if (page * 10 >= total || !ctx.open) break;
        page += 1;
        state = { ...state, page };
        save();
        html = await cbosaPage(ctx, page, search.cookies);
      }
      if (!ctx.open && page * 10 < total) return save();
      state = { ...state, day: addDays(state.day, 1), page: 1 };
      save();
    }
}

// ── EUREKA (eureka.mf.gov.pl): tax interpretations and other tax information ──
const EUREKA = "https://eureka.mf.gov.pl/api/public/v1";
const EUREKA_FIRST = "2000-01-01";
const EUREKA_PAGE = 100;
const EUREKA_WINDOW_DAYS = 30;
const EUREKA_SPAN_DAYS = 31;
const EUREKA_MAX_HITS = 9_900;

type EurekaField = { key?: string; value?: unknown };

export function eurekaText(document: { dokument?: { fields?: EurekaField[] } }): { text: string; fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const parts: string[] = [];
  for (const field of document.dokument?.fields ?? []) {
    if (!field.key || typeof field.value !== "string") continue;
    fields[field.key] = field.value;
    // KOM_BIP_OPIS is the BIP's note on the document's fate ("Interpretacja uchylona wyrokiem WSA ..."),
    // not its text: it goes to eurekaStatus.
    if (field.key === "KOM_BIP_OPIS") continue;
    if (/<[a-z]/iu.test(field.value) || field.value.length > 300) parts.push(squeeze(plainText(field.value)));
  }
  return { text: parts.join("\n\n"), fields };
}

// STATUS_INFORMACJI of the dictionary sid=3 (jamarpl21/prawo-pl-eli eureka api.md, checked live 2026-12-02).
const EUREKA_STATUS: Record<string, string> = { "27": "aktualna", "29": "nieaktualna / zmieniona / wygaszona", "30": "nieaktualna" };

/**
 * The state of an interpretation: "Aktualna" alone does not say it stood (0112-KDIL2-2.4011.893.2025.2.AA:
 * the BIP note "uchylona wyrokiem WSA w Poznaniu ... I SA/Po 763/26"), so the note goes with it.
 */
export function eurekaStatus(fields: Record<string, string>, status: unknown): string[] {
  const code = Array.isArray(status) ? String(status[0] ?? "") : status != null ? String(status) : fields.STATUS_INFORMACJI ?? "";
  const note = fields.KOM_BIP_OPIS ? squeeze(plainText(fields.KOM_BIP_OPIS)) : "";
  // The search gives the state in words (["Aktualna"]), the document its code: without the words 1,356 cards had no state.
  const state = EUREKA_STATUS[code] ?? (/\p{L}/u.test(code) ? squeeze(code) : "");
  return [state ? `status: ${state}` : "", note].filter(Boolean);
}

/** The search of a period of issue dates, one page (sorted by the document's number). */
async function eurekaSearch(ctx: SyncContext, from: string, to: string, page: number, size = EUREKA_PAGE): Promise<{ results?: Array<Record<string, unknown>>; totalHits?: number }> {
  const reply = await ctx.get(`${EUREKA}/wyszukiwarka/informacje/?size=${size}&page=${page}&sort=ID_INFORMACJI%2Casc`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({
      filter: { DT_WYD_start: from, DT_WYD_end: to },
      columns: ["ID_INFORMACJI", "SYG", "DT_WYD", "TEZA", "KATEGORIA_INFORMACJI", "STATUS_INFORMACJI"],
      searchInFullPhrase: false, searchInContent: false, searchInSynonyms: false, warunkiDodatkowe: []
    })
  });
  return (reply ? await reply.json() : {}) as { results?: Array<Record<string, unknown>>; totalHits?: number };
}

async function eurekaDocument(ctx: SyncContext, id: string, hit: Record<string, unknown>, day: string, source = "EUREKA"): Promise<void> {
  const read = await guardedItem(ctx, source, id, async () => {
    const reply = await ctx.get(`${EUREKA}/informacje/${id}`, { headers: { accept: "application/json" } });
    return reply ? eurekaText((await reply.json()) as { dokument?: { fields?: EurekaField[] } }) : null;
  }, null);
  if (!read) return;
  const { text, fields } = read;
  const list = (value: unknown) => (Array.isArray(value) ? value.map(String).join(", ") : value ? String(value) : null);
  const signature = list(hit.SYG) ?? fields.SYG ?? "";
  ctx.store(
    {
      source: "EUREKA", sourceId: id, court: "EUREKA (Ministerstwo Finansów)", courtType: "TAX", division: null,
      signatures: signature ? [signature] : [], date: (list(hit.DT_WYD) ?? fields.DT_WYD ?? day).slice(0, 10), kind: list(hit.KATEGORIA_INFORMACJI), judges: [], keywords: eurekaStatus(fields, hit.STATUS_INFORMACJI),
      legalBases: [], summary: list(hit.TEZA) ? squeeze(plainText(list(hit.TEZA)!)) : null,
      url: `https://eureka.mf.gov.pl/informacje/podglad/${id}`, modified: list(hit.STATUS_INFORMACJI)
    },
    text
  );
}

/**
 * A document held from the open copy with its text, and with the state the official list gives today, is not asked
 * for again: the walk read 534 thousand of them one by one (user 2026-12-29: "2007-12-24, strona 5" for weeks; 456
 * compared, none different in content). Without text, or with another state, it is read.
 */
function eurekaCopyStands(db: CaseLawDatabase, id: string, hit: Record<string, unknown>): boolean {
  const copy = db.heldCopy(`EUREKA:${id}`);
  if (!copy?.text) return false;
  const raw = Array.isArray(hit.STATUS_INFORMACJI) ? hit.STATUS_INFORMACJI.join(" ") : String(hit.STATUS_INFORMACJI ?? "");
  const today = (EUREKA_STATUS[raw.trim()] ?? raw).toLocaleLowerCase("pl").replace(/[^\p{L}]+/gu, " ").trim();
  const held = (copy.card.keywords.find((word) => word.startsWith("status: ")) ?? "").slice("status: ".length).toLocaleLowerCase("pl").replace(/[^\p{L}]+/gu, " ").trim();
  return today !== "" && today === held;
}

export const eurekaAdapter: SyncAdapter = {
  source: "EUREKA",
  label: "EUREKA — interpretacje i informacje podatkowe",
  progress: (db) => dayProgress(db.state<DayState>("EUREKA"), EUREKA_FIRST) + skippedProgress(db, "EUREKA"),
  async run(ctx) {
    let state = ctx.db.state<DayState>("EUREKA") ?? { phase: "FULL", day: EUREKA_FIRST, page: 0, since: null };
    const save = () => ctx.db.saveState("EUREKA", state);
    while (ctx.open) {
      if (state.day > ctx.today()) {
        state = { phase: "INCREMENTAL", day: addDays(ctx.today(), -EUREKA_WINDOW_DAYS), page: 0, since: ctx.now().toISOString() };
        save();
        return;
      }
      // The issue date is filtered by DT_WYD_start/DT_WYD_end (the form of eureka.mf.gov.pl, read
      // 2026-12-03): with the exact field DT_WYD the search does not answer at all, so the build
      // stood on its first request with one document (user 2026-12-03). The search pages at most
      // 10 000 hits: a period of 31 days (2 315 in 2025-03), one day when a period holds more.
      const span = state.span ?? EUREKA_SPAN_DAYS;
      const end = [addDays(state.day, span - 1), ctx.today()].sort()[0]!;
      const page = await eurekaSearch(ctx, state.day, end, state.page);
      if (span > 1 && Number(page.totalHits ?? 0) > EUREKA_MAX_HITS) {
        state = { ...state, span: 1, page: 0 };
        save();
        continue;
      }
      const results = page.results ?? [];
      for (const hit of results) {
        if (!ctx.open) return save();
        const id = String(hit.ID_INFORMACJI ?? "");
        if (!id || ctx.db.has("EUREKA", id) || eurekaCopyStands(ctx.db, id, hit)) continue;
        await eurekaDocument(ctx, id, hit, state.day);
      }
      // The next period starts the full width again; a crowded day keeps its own pages.
      state = results.length === EUREKA_PAGE ? { ...state, page: state.page + 1 } : (({ span: _span, ...rest }) => ({ ...rest, day: addDays(end, 1), page: 0 }))(state);
      save();
    }
  }
};

// ── UODO (orzeczenia.uodo.gov.pl): decisions of the President of UODO ──
const UODO = "https://orzeczenia.uodo.gov.pl";

/** "urn:ndoc:gov:pl:uodo:2023:dkn_5131_27" -> "DKN.5131.27.2023". */
export function uodoSignature(urn: string): string | null {
  const match = /uodo:(\d{4}):([a-z]+(?:_[a-z0-9]+)*)$/iu.exec(urn);
  return match ? `${match[2]!.replace(/_/gu, ".").toUpperCase()}.${match[1]}` : null;
}

type PageState = { phase: "FULL" | "INCREMENTAL"; page: number; since: string | null; missed?: string[] };

type UodoDate = { date?: string; use?: string; status?: string; refid?: string; text?: string };
const UODO_USE: Record<string, string> = { repealed: "uchylona przez sąd", defended: "skarga oddalona", trial: "rozpatrzenie przez sąd", validation: "kontrola sądowa" };

/**
 * The decision's date and the court's review of it. The court's review is only in dates[] of the
 * API's meta.json: publication.status "final" does not mean the fine stood (ZSPR.421.3.2018: final,
 * with dates[] "repealed" II SA/Wa 1030/19) and is not updated after the decision becomes final
 * (jamarpl21/prawo-pl-eli uodo api.md).
 */
export function uodoReview(meta: { dates?: UodoDate[]; publication?: { status?: string } }): { date: string | null; keywords: string[] } {
  const dates = Array.isArray(meta.dates) ? meta.dates : [];
  const keywords = dates
    .filter((item) => item.use && UODO_USE[item.use])
    .map((item) => [UODO_USE[item.use!], item.date, item.status === "final" && item.use === "validation" ? "prawomocna" : "", item.text, item.refid?.replace(/^urn:ndoc:[^:]+:[^:]+:/u, "")].filter(Boolean).join(" "));
  const status = meta.publication?.status;
  if (status) keywords.unshift(`status w portalu: ${status === "final" ? "prawomocna" : status === "nonfinal" ? "nieprawomocna" : status === "repealed" ? "uchylona" : status}`);
  return { date: dates.find((item) => item.use === "announcement")?.date ?? null, keywords };
}

export const uodoAdapter: SyncAdapter = {
  source: "UODO",
  label: "UODO — decyzje Prezesa UODO",
  progress: (db) => {
    const state = db.state<PageState>("UODO");
    if (!state) return "nie rozpoczęto";
    return state.phase === "FULL" ? `pełne pobieranie: strona ${state.page}` : `pobrane w całości (${state.since?.slice(0, 10) ?? "?"}); dociąganie nowych`;
  },
  async run(ctx) {
    let state = ctx.db.state<PageState>("UODO") ?? { phase: "FULL", page: 1, since: null };
    // Once a week the whole list again: a held decision costs no request, a gap left by an earlier
    // run (or a decision published further down the list) is taken.
    if (state.phase === "INCREMENTAL" && state.since && ctx.now().getTime() - Date.parse(state.since) > 7 * 24 * 3600_000) {
      state = { ...state, phase: "FULL", page: 1 };
    }
    const save = () => ctx.db.saveState("UODO", state);
    // A decision whose page did not come (an error of the source) is tried again in the next runs:
    // before, it was skipped for good, as the following runs read only the first page (user
    // 2026-12-04: 593 held of 594 listed).
    const fetchDecision = async (urn: string): Promise<boolean> => {
      const page = await ctx.html(`${UODO}/document/${urn}/content`).catch(() => null);
      if (!page) {
        state = { ...state, missed: [...new Set([...(state.missed ?? []), urn])].slice(-200) };
        return false;
      }
      if (state.missed?.includes(urn)) state = { ...state, missed: state.missed.filter((item) => item !== urn) };
        const text = squeeze(plainText(page.replace(/<(?:nav|header|footer)\b[\s\S]*?<\/(?:nav|header|footer)>/giu, "")));
        const signature = uodoSignature(urn);
        const metaReply = await ctx.get(`${UODO}/api/documents/public/items/${urn}/meta.json`, { headers: { accept: "application/json" } }).catch(() => null);
        const review = metaReply ? uodoReview((await metaReply.json().catch(() => ({}))) as Parameters<typeof uodoReview>[0]) : { date: null, keywords: [] };
        if (
          ctx.store(
            {
              source: "UODO", sourceId: urn, court: "Prezes Urzędu Ochrony Danych Osobowych", courtType: "AUTHORITY", division: null,
              signatures: signature ? [signature] : [], date: review.date ?? polishDate(/Warszawa,?\s+(?:dnia\s+)?\d{1,2}\s+\S+\s+\d{4}/u.exec(text)?.[0] ?? ""), kind: "decyzja", judges: [], keywords: review.keywords, legalBases: [], summary: null,
              url: `${UODO}/document/${urn}/content`, modified: null
            },
            text
          )
        )
          return true;
      return false;
    };
    for (const urn of [...(state.missed ?? [])]) {
      if (!ctx.open) return save();
      if (ctx.db.has("UODO", urn)) state = { ...state, missed: state.missed!.filter((item) => item !== urn) };
      else await fetchDecision(urn);
    }
    save();
    // New decisions by their date of publication in the portal (the portal's API; differential test
    // against prawo-pl-eli 2026-12-04: the list is not in publication order, a decision published
    // this month stood on page 2 while page 1 had nothing new, and the run stopped at page 1).
    if (state.phase === "INCREMENTAL" && state.since) {
      const from = new Date(Date.parse(state.since) - 14 * 24 * 3600_000).toISOString().slice(0, 10);
      const reply = await ctx.get(`${UODO}/api/documents/search/PublicDocument/,/date_publication:ge:${from}?count=500&order=-id&fields=refid,kind`, { headers: { accept: "application/json" } }).catch(() => null);
      const items = reply ? ((await reply.json().catch(() => null)) as Array<{ refid?: string; kind?: string }> | null) : null;
      if (Array.isArray(items)) {
        for (const item of items) {
          if (!ctx.open) return save();
          if (item.kind !== "decision" || !item.refid?.startsWith("urn:ndoc:gov:pl:uodo:") || ctx.db.has("UODO", item.refid)) continue;
          await fetchDecision(item.refid);
        }
        state = { ...state, since: ctx.now().toISOString() };
        save();
        return;
      }
    }
    while (ctx.open) {
      const html = (await ctx.html(`${UODO}/search?page=${state.page}`)) ?? "";
      const urns = [...new Set([...html.matchAll(/\/document\/(urn:[^/"?]+)\/content/gu)].map((match) => match[1]!))];
      let fresh = 0;
      for (const urn of urns) {
        if (!ctx.open) return save();
        if (ctx.db.has("UODO", urn)) continue;
        if (await fetchDecision(urn)) fresh += 1;
      }
      const end = urns.length === 0 || (state.phase === "INCREMENTAL" && fresh === 0);
      state = end ? { phase: "INCREMENTAL", page: 1, since: ctx.now().toISOString(), ...(state.missed?.length ? { missed: state.missed } : {}) } : { ...state, page: state.page + 1 };
      save();
      if (end) return;
    }
  }
};

// ── KIO (orzeczenia.uzp.gov.pl): rulings of the National Appeal Chamber, by number ──
const KIO = "https://orzeczenia.uzp.gov.pl";

export type KioDetails = { signature: string | null; date: string | null; kind: string | null; court: string | null; reviewed: string | null };

/**
 * The service holds the Chamber's rulings and the courts' rulings on complaints against them
 * ("Sygnatura akt / Sygnatura KIO / Sposób rozstrzygnięcia V Ca 1209/11 / KIO/KD 29/11 / odrzuca
 * skargę"). The second kind and the signatures "KIO/UZP 12/08", "KIO/W 1/23" were passed over
 * without a trace: 11 of 220 pages drawn at random, 35 801 held of 37 104 (checked 2026-12-23).
 */
export function kioDetails(html: string): KioDetails {
  const text = squeeze(plainText(html));
  const kio = /Sygnatura akt(?: \/ Sposób rozstrzygnięcia)?\s+(KIO(?:\s*\/\s*[A-Z]+)?\s*\d+\/\d{2,4})/u.exec(text)?.[1] ?? /Sygnatura akt(?: \/ Sposób rozstrzygnięcia)?\s+(KIO[^/]*?\d+\/\d{2,4})/u.exec(text)?.[1];
  const complaint = kio ? null : /Sygnatura akt \/ Sygnatura KIO \/ Sposób rozstrzygnięcia\s+([IVXL]+\s+\p{L}{1,5}(?:\s+\p{L}{1,4})?\s+\d+\/\d{2,4})\s*\/\s*([^\s/](?:[^/]|\/(?=\S))*?)\s+\/\s/u.exec(text);
  const signature = squeeze(kio ?? complaint?.[1] ?? "") || null;
  const court = complaint ? squeeze(/Organ wydający\s+(.+?)\s+Rodzaj dokumentu/u.exec(text)?.[1] ?? "") || "Sąd Okręgowy" : null;
  const dmy = /Data wydania(?: rozstrzygnięcia)?\s+(\d{2})-(\d{2})-(\d{4})/u.exec(text);
  const kind = /Rodzaj dokumentu\s+(wyrok|postanowienie|uchwała)/iu.exec(text)?.[1] ?? null;
  return { signature, date: dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : null, kind, court, reviewed: complaint?.[2]?.replace(/[\]\s]+$/u, "") ?? null };
}

/** One page of the service by its number; false when the number holds no ruling. */
async function kioDocument(ctx: SyncContext, id: number): Promise<boolean> {
  const details = await ctx.html(`${KIO}/Home/Details/${id}`);
  const meta = details ? kioDetails(details) : null;
  if (!meta?.signature) return false;
  const content = await ctx.html(`${KIO}/Home/ContentHtml/${id}?Kind=KIO`);
  ctx.store(
    {
      // A court's ruling on a complaint keeps its own court and signature; the Chamber's one it reviews is a keyword.
      source: "KIO", sourceId: String(id), court: meta.court ?? "Krajowa Izba Odwoławcza", courtType: meta.court ? "COMMON" : "KIO", division: null, signatures: [meta.signature],
      date: meta.date, kind: meta.kind, judges: [], keywords: meta.reviewed ? [`skarga na orzeczenie KIO: ${meta.reviewed}`] : [], legalBases: [], summary: null, url: `${KIO}/Home/Details/${id}`, modified: null
    },
    content ? squeeze(plainText(content)) : null
  );
  return true;
}

export const kioAdapter: SyncAdapter = {
  source: "KIO",
  label: "KIO — orzeczenia Krajowej Izby Odwoławczej",
  progress: (db) => numberProgress(db.state<NumberState>("KIO"), skippedProgress(db, "KIO")),
  async run(ctx) {
    await numberSequence(
      ctx,
      "KIO",
      async () => {
        const list = await ctx.html(`${KIO}/Home/GetResults`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", "x-requested-with": "XMLHttpRequest" },
          body: "Pg=1&CountStats=True&SCnt=1&Fle=1"
        });
        const ids = [...(list ?? "").matchAll(/\/Home\/Details\/(\d+)/gu)].map((match) => Number(match[1]));
        return ids.length ? Math.max(...ids) : null;
      },
      async (id) => {
        if (ctx.db.has("KIO", String(id))) return;
        await kioDocument(ctx, id);
      }
    );
  }
};

// ── TK (ipo.trybunal.gov.pl): case pages by number, each with its documents ──
const TK = "https://ipo.trybunal.gov.pl/ipo";
const TK_RULING = /wyrok|postanowienie|uchwał|orzeczenie|sygnalizacj|rozstrzygnięci/iu;

export function tkDocuments(html: string): { signature: string | null; documents: Array<{ tab: string; title: string; text: string }> } {
  const titles = new Map<string, string>();
  for (const match of html.matchAll(/<a\b[^>]*href="#sprawaForm:tabView:dok_(\d+)"[^>]*>([^<]*)/giu)) {
    if (!titles.has(match[1]!)) titles.set(match[1]!, squeeze(plainText(match[2]!)));
  }
  const starts = [...html.matchAll(/<div\b[^>]*\bid="sprawaForm:tabView:dok_(\d+)"/giu)].map((match) => ({ tab: match[1]!, at: match.index! }));
  const documents = starts.map(({ tab, at }, index) => {
    let end = index + 1 < starts.length ? starts[index + 1]!.at : html.length;
    const form = html.indexOf("</form>", at);
    if (form !== -1) end = Math.min(end, form);
    return { tab, title: titles.get(tab) ?? "", text: squeeze(plainText(html.slice(at, end))) };
  });
  const signature = /Sygnatura\s+((?:K|P|SK|U|Kp|Kpt|Pp|Ts|Tw|S)\s+\d{1,4}\/\d{2,4})/u.exec(squeeze(plainText(html)))?.[1] ?? null;
  return { signature, documents };
}

/**
 * For a number without a case the portal often waits half a minute before it says so (2026-12-30: 6 of 11 such numbers,
 * 10-31 s; four asked for at once: about 1 s each), and most of the 29 557 numbers have none: one by one the walk took
 * days, from the oldest. The pause between requests stays.
 */
const TK_WIDTH = 6;

/** One case page with its rulings; false for a number without a case. */
async function tkCase(ctx: SyncContext, id: number): Promise<boolean> {
  const page = await ctx.html(`${TK}/view/sprawa.xhtml?pokaz=dokumenty&sprawa=${id}`);
  if (!page) return false;
  const { signature, documents } = tkDocuments(page);
  if (!signature) return false;
  const rulings = documents.filter((document) => TK_RULING.test(document.title));
  for (const [index, document] of rulings.entries()) {
    ctx.store(
      {
        source: "TK", sourceId: `${id}-${index}`, court: "Trybunał Konstytucyjny", courtType: "CONSTITUTIONAL_TRIBUNAL", division: null,
        signatures: [signature], date: polishDate(document.title), kind: document.title.split(/\s+z dnia/u)[0] ?? null,
        judges: [], keywords: [], legalBases: [], summary: null,
        // The ruling itself (its tab is its document number), not only the case (as the SIP Leksio cards, 2026-12-08).
        url: `${TK}/Sprawa?dokument=${document.tab}&sprawa=${id}`, modified: null
      },
      document.text
    );
  }
  return true;
}

/**
 * The portal numbers cases, not rulings: a case read before its ruling, or before a later one, was
 * never read again. The newest cases (about five years of them, 2026-12-23) are read again every
 * two weeks, and first the ones the walk skipped.
 */
type TkRecheck = { next: number; last: number; skipped: number[]; finishedAt: string | null };
const TK_RECHECK_CASES = 4_000;
const TK_RECHECK_DAYS = 14;
async function tkRecheck(ctx: SyncContext): Promise<void> {
  let state = ctx.db.state<TkRecheck>("TK:RECHECK");
  if (state?.finishedAt && ctx.now().getTime() - Date.parse(state.finishedAt) < TK_RECHECK_DAYS * 86_400_000) return;
  const last = ctx.db.state<NumberState>("TK")?.max ?? 0;
  if (!last) return;
  if (!state || state.finishedAt) {
    // Taken over from the lists of skipped cases; one that fails again is listed again.
    const skipped = ["TK:SKIP", "TK:RECHECK:SKIP"].flatMap((key) => {
      const held = ctx.db.state<SkippedItems>(key);
      if (held) ctx.db.saveState(key, held.count > held.last.length ? { count: held.count - held.last.length, last: [] } : null);
      return (held?.last ?? []).map(Number);
    });
    state = { next: Math.max(1, last - TK_RECHECK_CASES + 1), last, skipped: [...new Set(skipped)], finishedAt: null };
    ctx.db.saveState("TK:RECHECK", state);
  }
  while (ctx.open && (state.skipped.length || state.next <= state.last)) {
    const { next, last: end } = state;
    const ids = state.skipped.length ? state.skipped.slice(0, TK_WIDTH) : Array.from({ length: Math.min(TK_WIDTH, end - next + 1) }, (_, index) => next + index);
    await inOrder(ctx, "TK:RECHECK", ids, (id) => tkCase(ctx, id), false, () => {
      state = state!.skipped.length ? { ...state!, skipped: state!.skipped.slice(1) } : { ...state!, next: state!.next + 1 };
      if (!state.skipped.length && state.next > state.last) state = { ...state, finishedAt: ctx.now().toISOString() };
      ctx.db.saveState("TK:RECHECK", state);
    });
  }
}

export const tkAdapter: SyncAdapter = {
  source: "TK",
  label: "Trybunał Konstytucyjny (IPO)",
  progress: (db) => {
    const recheck = db.state<TkRecheck>("TK:RECHECK");
    return newestFirstProgress(db.state<NumberState | NewestFirstState>("TK")) + skippedProgress(db, "TK") + (!recheck ? "" : recheck.finishedAt ? `; ponowne sprawdzenie nowszych spraw ${recheck.finishedAt.slice(0, 10)}` : `; ponowne sprawdzanie nowszych spraw: nr ${recheck.next} z ${recheck.last}`);
  },
  async run(ctx) {
    await newestFirstSequence(
      ctx,
      "TK",
      async () => {
        const page = await ctx.html(`${TK}/Szukaj?cid=1`);
        const ids = [...(page ?? "").matchAll(/sprawa=(\d+)/gu)].map((match) => Number(match[1]));
        return ids.length ? Math.max(...ids) : null;
      },
      async (id) => {
        return ctx.db.has("TK", `${id}-0`) || tkCase(ctx, id);
      },
      0,
      TK_WIDTH
    );
    if (ctx.open) await tkRecheck(ctx);
  }
};

// ── Portal Orzecznictwa Dyscyplinarnego Adwokatury (wsd.adwokatura.pl), by page number ──
const WSD = "https://wsd.adwokatura.pl";
const WSD_PROBE_STEP = 20;
const WSD_PROBE_MISSES = 4;

export function wsdRuling(html: string): { title: string; signature: string | null; text: string } | null {
  const crumbs = squeeze(plainText(/<(?:ol|ul|div)\b[^>]*(?:breadcrumb|okruszki)[^>]*>([\s\S]*?)<\/(?:ol|ul|div)>/iu.exec(html)?.[1] ?? ""));
  const article = /<article\b[\s\S]*?<\/article>/u.exec(html)?.[0] ?? "";
  const text = squeeze(plainText(article));
  if (!/Orzecznictwo/u.test(crumbs + " " + text.slice(0, 200))) return null;
  const title = squeeze(plainText(/<h1\b[^>]*>([\s\S]*?)<\/h1>/u.exec(html)?.[1] ?? ""));
  const signature = /Sygnatura:\s*([^\n]+?)(?:\s+Tagi\b|$)/u.exec(text)?.[1]?.trim() ?? null;
  return { title, signature, text };
}

export const wsdAdapter: SyncAdapter = {
  source: "WSD",
  label: "Wyższy Sąd Dyscyplinarny Adwokatury (WSD) i kasacje SN — wsd.adwokatura.pl",
  progress: (db) => newestFirstProgress(db.state<NumberState | NewestFirstState>("WSD")),
  async run(ctx) {
    await newestFirstSequence(
      ctx,
      "WSD",
      async (known) => {
        // The register's first page lists only the oldest 30 rulings (WKD, numbers up to ~1700);
        // the WSD rulings of recent years carry higher numbers (user, 2026-11-15: no WSD in the
        // database). The highest number is found by probing upward until several steps hold nothing.
        const page = await ctx.html(`${WSD}/rejestry/showMain/orzecznictwo-19`);
        const ids = [...(page ?? "").matchAll(/rejestry\/show\/[^"#?]*?-(\d+)["#?]/gu)].map((match) => Number(match[1]));
        let top = Math.max(known, ...ids, 0);
        if (!top) return null;
        for (let probe = top + WSD_PROBE_STEP, misses = 0; misses < WSD_PROBE_MISSES && ctx.open; probe += WSD_PROBE_STEP) {
          const html = await ctx.html(`${WSD}/rejestry/show/${probe}`);
          // An empty number is a page too, with "Orzecznictwo" in its menu: only a signature is a ruling.
          if (html && wsdRuling(html)?.signature) {
            top = probe;
            misses = 0;
          } else {
            misses++;
          }
        }
        return top;
      },
      async (id) => {
        if (ctx.db.has("WSD", String(id))) return true;
        const html = await ctx.html(`${WSD}/rejestry/show/${id}`);
        const ruling = html ? wsdRuling(html) : null;
        if (!ruling || !ruling.signature) return false;
        ctx.store(
          {
            source: "WSD", sourceId: String(id),
            court: /Sądu Najwyższego/u.test(ruling.title) ? "Sąd Najwyższy" : "Sądownictwo dyscyplinarne adwokatury",
            courtType: "DISCIPLINARY", division: null, signatures: [ruling.signature], date: polishDate(ruling.title),
            kind: ruling.title.split(/\s+z dnia/u)[0] ?? null, judges: [], keywords: [], legalBases: [], summary: null,
            url: `${WSD}/rejestry/show/${id}`, modified: null
          },
          ruling.text
        );
        return true;
      },
      // Numbers past the last hit, below the next probe, may still hold rulings.
      WSD_PROBE_STEP
    );
  }
};

// ── SN (sn.pl): with the session the user verified in the app's sn.pl window ──
const SN_FIRST = "1995-01-01";
const SN_WINDOW_DAYS = 60;
const SN_PAGE = 25;

/** The chamber named in a ruling's opening, or null. */
export function snChamber(html: string | null): string | null {
  if (!html) return null;
  const text = squeeze(plainText(html.replace(/<style[\s\S]*?<\/style>/giu, ""))).slice(0, 1500);
  const chamber = /Sąd Najwyższy w Izbie ([\p{L} ]+?)\s+w składzie/u.exec(text)?.[1];
  // Only the first word is in the locative ("Cywilnej", "Karnej"); "Kontroli Nadzwyczajnej i Spraw
  // Publicznych", "Pracy i Ubezpieczeń Społecznych" keep theirs.
  return chamber ? `Izba ${chamber.replace(/^(\p{L}+?)([nw])ej\b/u, "$1$2a")}` : null;
}

/** "Waiting for the user" message when sn.pl asks for its human check. */
export const SN_WAITING = "czeka na potwierdzenie w oknie sn.pl (przycisk „Zweryfikuj w sn.pl” przy źródle albo czat); potem pobieranie wznowi się samo";

/** One ruling of the search stored with its text; the sources' names of a failing one go under `source`. */
async function snRuling(ctx: SyncContext, hit: SupremeCourtSearchHit, fetcher: typeof fetch, source = "SN"): Promise<void> {
  ctx.requests += 1;
  // A ruling sn.pl lists without its text (or with none at its address) is held by its card.
  // One ruling whose text fails on the connection run after run is skipped after the third
  // (user 2026-12-04, SN 2016-03 page 28); error pages and 429 end the run instead.
  const held = await guardedItem(ctx, source, hit.signature || hit.id, async () => ({
    html: await supremeCourtFullTextHtml(hit.cardUrl, fetcher).catch((error: unknown) => {
      if (/SN_FULL_TEXT_(UNAVAILABLE|HTTP_404)/u.test(String(error))) return null;
      throw error;
    })
  }), null, false);
  ctx.lastActivity = Date.now();
  if (held === null) return;
  const { html } = held;
  ctx.store(
    {
      // The chamber from the ruling's opening ("Sąd Najwyższy w Izbie Cywilnej w składzie").
      source: "SN", sourceId: hit.id, court: "Sąd Najwyższy", courtType: "SUPREME", division: snChamber(html), signatures: [hit.signature],
      date: hit.date ?? null, kind: hit.form ?? null, judges: [], keywords: [], legalBases: [], summary: null, url: hit.cardUrl, modified: null
    },
    html ? squeeze(plainText(html)) : null
  );
}

export const snAdapter: SyncAdapter = {
  source: "SN",
  label: "Sąd Najwyższy (repozytorium orzeczeń SN; zapasowo sn.pl)",
  progress: (db) => {
    const waiting = db.state<{ at: string }>("SN:waiting");
    const base = dayProgress(db.state<DayState>("SN"), SN_FIRST) + skippedProgress(db, "SN");
    return waiting ? `${base}; ${SN_WAITING}` : base;
  },
  async run(ctx) {
    let state = ctx.db.state<DayState>("SN") ?? { phase: "FULL", day: SN_FIRST, page: 1, since: null };
    // 0.2.24-0.2.30 skipped whole search pages (25 rulings each) on sn.pl's error pages and slow
    // answers (user 2026-12-08: 57 000 before, about 300 after a few days). Once, the search is
    // walked again from the start; rulings already held are not fetched again.
    if (!ctx.db.state("SN:REWALK1")) {
      if (ctx.db.state<SkippedItems>("SN:SKIP")?.count) {
        state = { phase: "FULL", day: SN_FIRST, page: 1, since: null };
        ctx.db.saveState("SN:SKIP", null);
        ctx.db.saveState("SN:FAIL", null);
        ctx.db.saveState("SN", state);
      }
      ctx.db.saveState("SN:REWALK1", { at: ctx.now().toISOString() });
    }
    const save = () => ctx.db.saveState("SN", state);
    const fetcher = ctx.paced as unknown as typeof fetch;
    try {
      while (ctx.open) {
        if (state.day > ctx.today()) {
          state = { phase: "INCREMENTAL", day: addDays(ctx.today(), -SN_WINDOW_DAYS), page: 1, since: ctx.now().toISOString() };
          save();
          return;
        }
        // A month at a time (the search pages by 25).
        const to = monthEnd(state.day);
        ctx.requests += 1;
        // A search page is never skipped (as in 0.2.16): it holds 25 rulings, and sn.pl's error
        // pages and slow answers come from load. A failure ends the run; the next run (5 minutes
        // later) asks for the same page (user 2026-12-08: skipped pages left about 300 of 57 000).
        const hits = await supremeCourtSearch({ data_wydania_od: state.day, data_wydania_do: to < ctx.today() ? to : ctx.today(), strona: state.page, rozmiar_strony: SN_PAGE }, fetcher);
        // The search answered: the session works, "czeka na potwierdzenie" is not shown any longer.
        if (ctx.db.state("SN:waiting")) ctx.db.saveState("SN:waiting", null);
        for (const hit of hits) {
          if (!ctx.open) return save();
          if (ctx.db.has("SN", hit.id)) continue;
          await snRuling(ctx, hit, fetcher);
        }
        state = hits.length === SN_PAGE ? { ...state, page: state.page + 1 } : { ...state, day: nextMonth(state.day), page: 1 };
        save();
      }
      ctx.db.saveState("SN:waiting", null);
    } catch (error) {
      // sn.pl's human check: no way around it; the run waits for the user's window and resumes.
      if (/403|BOT_PROTECTION|HTTP_4\d\d/u.test(error instanceof Error ? error.message : String(error))) {
        ctx.waiting = SN_WAITING;
        ctx.db.saveState("SN:waiting", { at: ctx.now().toISOString() });
        save();
        return;
      }
      throw error;
    }
  }
};

// ── First-instance disciplinary courts of the bar and the legal advisers' chambers ──
// Each chamber publishes on its own site, in its own way (a page of PDF files, year pages, articles,
// posts); the seeds below are the pages found, checked 2026-11-14 (DR-12 mod-ustawa-odpowiedzialnosc-
// dyscyplinarna-zawodow lists the chambers and which publish). A run reads a chamber's list pages and
// fetches the rulings not held yet; the next chamber continues in the next run.
export type CrawlSeed = {
  id: string; body: string; start: string; listing: RegExp | null; item: RegExp;
  // More start pages (search result pages), hosts the files are served from, the page limit of one pass.
  starts?: string[]; itemHosts?: string[]; pageLimit?: number;
  // Search results: a page with at least `full` links matching `link` has a next one (?page=N+1).
  paged?: { link: RegExp; full: number };
  // The item is a page whose first link matching this holds the document (RIO: the article and its attachment).
  attachment?: RegExp;
  /** Kind of document stored (default: "orzeczenie" for a disciplinary court, "decyzja" for an authority). */
  kind?: string;
};
type WpSeed = {
  id: string; body: string; site: string; search: string; title: RegExp;
  /** Rulings put only in the site's file library, with no post: their search and file title. */
  files?: { search: string; title: RegExp };
  /** Rulings no search finds (a file named by the scanner, linked from nowhere), with the title read from the file. */
  known?: Array<{ url: string; title: string }>;
};
/** A portal closed by its owner whose files the Internet Archive kept: every PDF kept under the prefix. */
type ArchiveSeed = { id: string; body: string; archive: string; /** The head of a file that is this court's ruling. */ head: RegExp; file: RegExp };
export type DisciplinarySeed = CrawlSeed | WpSeed | ArchiveSeed;

export const DISCIPLINARY_SEEDS: DisciplinarySeed[] = [
  { id: "oirp-lublin", body: "Okręgowy Sąd Dyscyplinarny OIRP w Lublinie", start: "https://oirp.lu/o-izbie/okregowy-sad-dyscyplinarny/orzeczenia-okregowego-sadu-dyscyplinarnego/", listing: null, item: /\/wp-content\/uploads\/.+\.pdf$/iu },
  { id: "oirp-warszawa", body: "Okręgowy Sąd Dyscyplinarny OIRP w Warszawie", start: "https://www.oirpwarszawa.pl/dla-radcow-prawnych/odpowiedzialnosc-dyscyplinarna/okregowy-sad-dyscyplinarny-oirp-w-warszawie-2/orzeczenia-dyscyplinarne/", listing: /orzeczenia-dyscyplinarne\/\?temidium_page=\d+$/u, item: /\/temidium\/artykul\/(?:orzeczenie|postanowienie|wyrok)/iu },
  { id: "oirp-szczecin", body: "Okręgowy Sąd Dyscyplinarny OIRP w Szczecinie", start: "https://oirp.szczecin.pl/izba/orzeczenia-postanowienia-sadu-dyscyplinarnego/", listing: /\/orzeczenie_sadu\/\d{4}\/?$/u, item: /\/wp-content\/uploads\/.+OSD[^/]*\.pdf$/iu },
  { id: "oirp-gdansk", body: "Okręgowy Sąd Dyscyplinarny OIRP w Gdańsku", start: "https://oirp.gda.pl/izba/orzeczenia-okregowego-sadu-dyscyplinarnego/", listing: /\/orzeczenia-okregowego-sadu-dyscyplinarnego\/[^/]+\/?$/u, item: /\/media\/.+\.pdf$/iu },
  { id: "oirp-wroclaw", body: "Okręgowy Sąd Dyscyplinarny OIRP we Wrocławiu", start: "https://oirp.wroclaw.pl/akty-prawne/orzeczenia-postanowienia-osd", listing: null, item: /\/uploads\/pdf\/.+\.pdf$/iu },
  { id: "oirp-rzeszow", body: "Okręgowy Sąd Dyscyplinarny OIRP w Rzeszowie", start: "https://www.oirp.rzeszow.pl/radcowie/odpowiedzialnosc-dyscyplinarna", listing: /\/radcowie\/odpowiedzialnosc-dyscyplinarna\/\d{4}$/u, item: /\/item\.php\?id=\d+$/u },
  { id: "oirp-kielce", body: "Okręgowy Sąd Dyscyplinarny OIRP w Kielcach", start: "https://www.oirpkielce.pl/o-izbie/odpowiedzialnosc-dyscyplinarna/orzeczenia-osd", listing: /\/orzeczenia-osd\/\d{4}[^/]*$/u, item: /\.pdf$/iu },
  { id: "oirp-katowice", body: "Okręgowy Sąd Dyscyplinarny OIRP w Katowicach", start: "https://www.oirp.katowice.pl/orzeczenia-sadu-dyscyplinarnego/orzeczenia-sadu-dyscyplinarnego.html", listing: /\/orzeczenia-sadu-dyscyplinarnego\/\d{4}-orzeczenia-sadu-dyscyplinarnego\.html$/u, item: /\/add\/vrecord\/.+\.pdf$/iu },
  { id: "ora-poznan", body: "Sąd Dyscyplinarny Izby Adwokackiej w Poznaniu", site: "https://ora.poznan.pl", search: "orzeczenie sądu dyscyplinarnego", title: /(?:orzeczeni|postanowieni)\w* Sądu Dyscyplinarnego Izby Adwokackiej/iu,
    // SD 30/21 stands only in the file library ("orzeczenie SD 30 21", user's report 2026-12-22).
    files: { search: "orzeczenie", title: /(?:orzeczeni|postanowieni)\w*[\s_-]+SD[\s._-]*\d/iu },
    // All 798 PDF files of the library read 2026-12-22: SD 20/22 is a scan named "skan0118".
    known: [{ url: "https://ora.poznan.pl/wp-content/uploads/2022/10/skan0118.pdf", title: "Orzeczenie SD 20/22 z dnia 7 czerwca 2022 r." }] },
  // The court closed its portal (every address redirects to kirp.pl, checked 2026-12-22) and publishes
  // the rulings nowhere else; the copies kept by the Internet Archive are the only ones left to read.
  { id: "wsd-kirp", body: "Wyższy Sąd Dyscyplinarny Krajowej Izby Radców Prawnych", archive: "wsd.kirp.pl/wp-content/uploads/", head: /Wyższ\w+\s+S[ąa]d\w*\s+Dyscyplinarn/iu, file: /(?:^|[^a-z])wo[\s._-]*\d/iu }
];
/** Origin of a ruling read from the Internet Archive's copy of a closed official portal. */
export const ARCHIVE_ORIGIN = "internet-archive";

const SIGNATURE_AFTER_SYGN = /sygn(?:atura)?\.?\s*(?:akt)?\s*:?\s*((?:[A-Z]{1,4}\.?\s*){1,2}\d{1,4}\s*\/\s*\d{2,4})/iu;
const DISCIPLINARY_SIGNATURE = /\b((?:WO|OSD|SD|OS|D|O|SDI|ZK|WSD)(?:[.\s-]*OSD)?[.\s-]*\d{1,4}\s*[/_.\s-]\s*\d{2,4})(?![\d])/u;

/** "OS-1_26-an" -> "OS 1/26", "OSD 32 25" -> "OSD 32/25", "Sygn. akt D 210/19" -> "D 210/19". */
export function disciplinarySignature(...texts: string[]): string | null {
  for (const text of texts) {
    const sygn = SIGNATURE_AFTER_SYGN.exec(text.normalize("NFKC"))?.[1];
    if (sygn) return squeeze(sygn);
  }
  for (const text of texts) {
    const found = DISCIPLINARY_SIGNATURE.exec(text.normalize("NFKC"))?.[1];
    if (found) {
      const match = /^(.*?\D)[.\s-]*(\d{1,4})\s*[/_.\s-]\s*(\d{2,4})$/u.exec(found);
      return match ? `${squeeze(match[1]!.replace(/[.-]+/gu, " "))} ${match[2]}/${match[3]}` : squeeze(found);
    }
  }
  return null;
}

/** The ruling's date: "z dnia 14 maja 2024 r." / "dnia 14.05.2024", not the first date of a cited act. */
/** The date of an authority's document: its place-and-date line ("Warszawa, dnia 3 listopada 2026 r."). */
export function letterDate(text: string): string | null {
  const found = /\b\p{Lu}[\p{L}-]+(?: \p{Lu}[\p{L}-]+)?,\s*(?:dnia\s+)?(\d{1,2}\s+\p{L}+\s+\d{4}|\d{1,2}[.-]\d{1,2}[.-]\d{4})/u.exec(text.slice(0, 1500))?.[1];
  return found ? polishDate(found) ?? numericDate(found) : null;
}

export function rulingDate(text: string): string | null {
  // The header only (up to the bench): a date further on is a cited act's or a party's letter's.
  const bench = text.search(/w\s+składzie|skład\s+orzekający/iu);
  const head = text.slice(0, bench > 0 ? bench : 400);
  const after = /(?:(?:z\s+)?[Dd]nia|z\s+dn\.?)\s+(\d{1,2}\s+\p{L}+\s+\d{4}|\d{1,2}[.-]\d{1,2}[.-]\d{4})/u.exec(head)?.[1];
  if (after) return polishDate(after) ?? numericDate(after);
  return null;
}

function numericDate(text: string): string | null {
  const match = /(\d{1,2})[.-](\d{1,2})[.-](\d{4})\s*r?/u.exec(text);
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : null;
}

let pdfExtractor: { extract(data: Uint8Array): Promise<{ text: string; pageTexts?: string[] }> } | null = null;
const OCR_MAX_PAGES = 60;
// Reports of the authorities pass the 16 MB of an uploaded file (Rzecznik Finansowy, user 2026-12-24).
const DOWNLOADED_PDF_LIMITS = { maxBytes: 64 * 1024 * 1024, maxPages: 2_000, maxTextChars: 20_000_000 };

/** Scans whose pages stay unread: the document's identifier, how many times it was read again and when last. */
type UnreadScans = Record<string, { tries: number; at: string | null }>;
const UNREAD_SCANS_MAX = 5_000;
const UNREAD_SCAN_TRIES = 4;
const UNREAD_SCANS_A_RUN = 3;
// Read again from the document's own address. The others ask for the user's session (NIL, RF, UOKIK) or have their own weekly reading (OSD).
const READ_AGAIN: ReadonlySet<CaseLawSource> = new Set<CaseLawSource>(["KNF", "RPO", "RIO", "URE", "UKE", "KRRIT", "DZU", "SEJM", "OSD", "RF", "ZUS"]);
// A scan longer than OCR_MAX_PAGES takes hours: it does not hold the download, it is read after it.
const LONG_SCAN_MAX_PAGES = 1_000;

function noteUnreadScan(db: CaseLawDatabase, card: Card): void {
  // A document inside an archive has no address of its own to be read again from.
  if (!READ_AGAIN.has(card.source) || !card.url || card.url.includes("#")) return;
  const list = db.state<UnreadScans>(`${card.source}:UNREAD`) ?? {};
  if (list[card.sourceId] || Object.keys(list).length >= UNREAD_SCANS_MAX) return;
  db.saveState(`${card.source}:UNREAD`, { ...list, [card.sourceId]: { tries: 0, at: null } });
}

/**
 * Numbers of the pages whose content is only in their picture: no text layer, or nothing in it but the running header
 * the other pages have too. URE's bulletin prints its header over the scanned annexes: 8 572 of 9 305 decisions passed
 * for read with 73 thousand such pages (2027-01-01). Or a layer that lost its letters (lettersLost).
 */
export function pagesWithoutText(pages: string[]): number[] {
  const size = (text: string) => text.replace(/[\s\p{Pd}_.]+/gu, "").length;
  const linesOf = pages.map((page) => page.split("\n").map((line) => line.replace(/\d+/gu, "#").replace(/\s+/gu, " ").trim()).filter(Boolean));
  const on = new Map<string, number>();
  for (const lines of linesOf) for (const line of new Set(lines)) on.set(line, (on.get(line) ?? 0) + 1);
  return pages.flatMap((page, index) => {
    if (size(page) < 30 || lettersLost(page)) return [index + 1];
    // A longer page that repeats another is a second copy, not a header.
    if (size(page) > 400) return [];
    return size(linesOf[index]!.filter((line) => on.get(line) === 1).join("")) < 30 ? [index + 1] : [];
  });
}

/**
 * A PDF's text; pages without a text layer (scans) are read by the local OCR when there is one, each kept
 * as it is read: an interrupted scan goes on from its next page, and one page that fails does not cost the
 * others. Pages left unread are counted in ctx.unreadPages. `again`: whether the source's scans are read again
 * later (READ_AGAIN); without it a computer with no room for OCR ends the run, as the document would stay without text.
 */
async function pdfText(ctx: SyncContext, data: Uint8Array, { maxPages = OCR_MAX_PAGES, again = true }: { maxPages?: number; again?: boolean } = {}): Promise<string> {
  if (!pdfExtractor) {
    const { LocalPdfTextExtractor } = await import("./pdf-text-extractor.js");
    pdfExtractor = new LocalPdfTextExtractor(DOWNLOADED_PDF_LIMITS, { lines: true, allowEmpty: true, raised: true });
  }
  const extracted = await pdfExtractor.extract(data);
  const pages = extracted.pageTexts ?? [extracted.text];
  const scanned = pagesWithoutText(pages);
  if (!scanned.length) return squeeze(repairEncoding(pages.join("\n")));
  const key = `SCAN:${createHash("sha256").update(data).digest("hex").slice(0, 32)}`;
  const read: Record<number, string> = ctx.db.state<Record<number, string>>(key) ?? {};
  const todo = scanned.filter((page) => typeof read[page] !== "string");
  if (todo.length && ctx.ocr && scanned.length <= maxPages && !ctx.noRoomForOcr) {
    // Reading a long scan is this computer's work, not a silent source.
    const working = setInterval(() => { ctx.lastActivity = Date.now(); }, 30_000);
    try {
      let failures = 0;
      for (const page of todo) {
        if (ctx.halted || !ctx.wanted()) break;
        try {
          const result = (await ctx.ocr.recognizePages(data, [page])).find((item) => item.page === page);
          if (result) {
            read[page] = result.text;
            ctx.scansRead += 1;
            ctx.db.saveState(key, read);
          }
          failures = 0;
        } catch (error) {
          if (error instanceof Error && error.message.startsWith("BACKGROUND_WORK_DEFERRED")) {
            if (!again) throw error;
            ctx.noRoomForOcr = true;
            break;
          }
          // OCR missing or broken: three pages in a row, and the rest is not tried now.
          if ((failures += 1) >= 3) break;
        }
      }
    } finally {
      clearInterval(working);
    }
  }
  // A page with a layer of its own keeps it unless the picture gives more of the Polish letters (a page of figures).
  for (const page of scanned) if (typeof read[page] === "string" && (!lettersLost(pages[page - 1]!) || polishShare(read[page]!) > polishShare(pages[page - 1]!))) pages[page - 1] = read[page]!;
  const unread = scanned.filter((page) => typeof read[page] !== "string").length;
  ctx.unreadPages += unread;
  if (!unread && Object.keys(read).length) ctx.db.saveState(key, null);
  return squeeze(repairEncoding(pages.join("\n")));
}

/** An unreadable file costs the document that file's text; a computer without room for OCR ends the run instead. */
function unlessDeferred(error: unknown): string {
  if (error instanceof Error && error.message.startsWith("BACKGROUND_WORK_DEFERRED")) throw error;
  return "";
}

type UnreadSweep = { after: string; finishedAt: string | null };

/** Documents held without text (an earlier version, an imported package, a download that failed) join the list, once a week. */
async function findUnreadScans(ctx: SyncContext, source: CaseLawSource): Promise<void> {
  // DZU has read its own again (dzuTexts); most of its acts by title alone have no text to read.
  if (source === "DZU") return;
  let sweep = ctx.db.state<UnreadSweep>(`${source}:UNREAD:SWEEP`) ?? { after: `${source}:`, finishedAt: null };
  if (sweep.finishedAt && ctx.now().getTime() - Date.parse(sweep.finishedAt) >= SCAN_RETRY_DAYS * 86_400_000) sweep = { after: `${source}:`, finishedAt: null };
  while (!sweep.finishedAt && !ctx.halted) {
    const { cards, last } = ctx.db.titleOnly(source, sweep.after, 2_000);
    for (const card of cards) if (/\.(?:pdf|docx)$|[/?](?:attachment|item\.php)\b|p_p_resource_id=getFile/iu.test(card.url ?? "") || (source === "SEJM" && card.sourceId.startsWith("druk:"))) noteUnreadScan(ctx.db, card);
    sweep = last ? { ...sweep, after: last } : { ...sweep, finishedAt: ctx.now().toISOString() };
    ctx.db.saveState(`${source}:UNREAD:SWEEP`, sweep);
    ctx.lastActivity = Date.now();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** The file of a document held without text; a page in its place (moved, a check of the visitor) is not its text. */
async function unreadFileText(ctx: SyncContext, url: string): Promise<string | null> {
  const response = await ctx.get(url);
  if (!response || (/\.pdf$/iu.test(url) && /html/iu.test(response.headers.get("content-type") ?? ""))) return null;
  return responseText(ctx, response, LONG_SCAN_MAX_PAGES);
}

/** Reads again a few scans held without (all of) their text, each at most once a week and four times. */
async function readUnreadScans(ctx: SyncContext, source: CaseLawSource): Promise<void> {
  if (!READ_AGAIN.has(source) || ctx.noRoomForOcr || ctx.waiting) return;
  await findUnreadScans(ctx, source);
  const due = Object.entries(ctx.db.state<UnreadScans>(`${source}:UNREAD`) ?? {})
    .filter(([, entry]) => entry.tries < UNREAD_SCAN_TRIES && (!entry.at || ctx.now().getTime() - Date.parse(entry.at) >= SCAN_RETRY_DAYS * 86_400_000));
  // Hours of OCR are rationed; a file whose download had failed has its text at once, with or without OCR.
  let scans = 0;
  for (const [sourceId, entry] of due) {
    if (!ctx.open || ctx.halted || ctx.noRoomForOcr || !ctx.wanted() || scans >= UNREAD_SCANS_A_RUN) break;
    const id = `${source}:${sourceId}`;
    const card = ctx.db.cardOf(source, sourceId);
    ctx.unreadPages = 0;
    const scansBefore = ctx.scansRead;
    let failed = false;
    const text = card?.url
      ? await (source === "SEJM" ? sejmPrintAgain(ctx, card.sourceId, card.url) : unreadFileText(ctx, card.url)).catch((error: unknown) => {
        if (transientNetworkError(error)) throw error;
        failed = true;
        return null;
      })
      : null;
    const complete = !failed && ctx.unreadPages === 0 && (text?.length ?? 0) > 40;
    if (!complete || ctx.scansRead !== scansBefore) scans += 1;
    ctx.unreadPages = 0;
    if (card && text && text.length > Math.max(40, (ctx.db.texts([id]).get(id) ?? "").length)) {
      const { id: _id, fetchedAt: _fetchedAt, textSha256: _sha, ...rest } = card;
      if (ctx.db.upsert(rest, text, [])) ctx.stored += 1;
    }
    const list = { ...(ctx.db.state<UnreadScans>(`${source}:UNREAD`) ?? {}) };
    // No room or stopped halfway: the pages read are kept, the try does not count.
    if (!complete && (ctx.noRoomForOcr || ctx.halted || !ctx.wanted())) break;
    // Kept with its tries used up, or the next look for documents without text would put it back.
    if (complete) delete list[sourceId];
    else list[sourceId] = { tries: entry.tries + 1, at: ctx.now().toISOString() };
    ctx.db.saveState(`${source}:UNREAD`, list);
  }
}

/** For the settings window: scans still to be read by OCR. */
export function unreadScansProgress(db: CaseLawDatabase, source: CaseLawSource): string {
  const waiting = Object.values(db.state<UnreadScans>(`${source}:UNREAD`) ?? {}).filter((entry) => entry.tries < UNREAD_SCAN_TRIES).length;
  return waiting ? `; skany do odczytania OCR: ${waiting}` : "";
}

/** The text of a published ruling: a PDF file or a page (its article or main part). */
/**
 * A document's text, or null when the source does not give it. A dropped connection is not such an
 * answer: the document was stored for good without its text (its title alone), and nothing asked
 * for it again. Now the run ends and the next one tries again; null only after the third failure.
 */
async function textOrRetry<T>(ctx: SyncContext, source: string, id: string, read: () => Promise<T | null>): Promise<T | null> {
  return guardedItem<T | null, string>(ctx, `${source}:TEXT`, id, () => read().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (ctx.halted || transientNetworkError(error) || /HTTP_429|RUN_STALLED|DISK_SILENT|BACKGROUND_WORK_DEFERRED/u.test(message)) throw error;
    return null;
  }), null);
}

async function documentText(ctx: SyncContext, url: string, maxPages?: number): Promise<string | null> {
  const response = await ctx.get(url);
  return response ? responseText(ctx, response, maxPages) : null;
}

const PAGE_FRAME = /<(nav|header|footer|aside|script|style)\b[\s\S]*?<\/\1>/giu;
/**
 * The part of a page that is its document: its article or its main part. A page whose document stands outside any
 * article has only cards of other documents in them: the first one ("Czytaj więcej") passed for the ruling in all
 * 663 rulings of the Warsaw chamber (2027-01-01). So the longest article, unless the main part says more without them.
 */
export function pageContent(html: string): string {
  const size = (part: string) => squeeze(plainText(part)).length;
  const main = (/<main\b[\s\S]*<\/main>/iu.exec(html)?.[0] ?? /<div\b[^>]*id="content"[\s\S]*?(?=<footer\b|$)/iu.exec(html)?.[0])?.replace(PAGE_FRAME, "");
  const articles = [...html.matchAll(/<article\b[\s\S]*?<\/article>/giu)].map((match) => match[0].replace(PAGE_FRAME, ""));
  const article = articles.sort((a, b) => size(b) - size(a))[0];
  if (!article) return main ?? html.replace(PAGE_FRAME, "");
  const rest = main?.replace(/<article\b[\s\S]*?<\/article>/giu, "");
  return rest && size(rest) > size(article) ? rest : article;
}
export const pageContentText = (html: string): string => squeeze(plainText(pageContent(html)));

async function responseText(ctx: SyncContext, response: Response, maxPages?: number): Promise<string | null> {
  const type = response.headers.get("content-type") ?? "";
  // A PDF is known by its first bytes: some chambers send it as application/octet-stream
  // (OIRP Rzeszów, item.php?id=N with the file name only in content-disposition).
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return pdfText(ctx, bytes, maxPages ? { maxPages } : {});
  // Word files among a source's decisions (UKE's annexes).
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return squeeze(docxText(bytes)) || null;
  if (!/html|text/iu.test(type)) return null;
  const html = new TextDecoder("utf-8").decode(bytes);
  return pageContentText(html);
}

// A scan held without text (OCR was not installed at the time) is read again once a week when OCR is there.
const SCAN_RETRY_DAYS = 7;

/** Whether a chamber's ruling is held and needs no request. */
function heldRuling(ctx: SyncContext, url: string): boolean {
  if (!ctx.db.holds("OSD", url)) return false;
  const id = `OSD:${url}`;
  const text = ctx.db.texts([id]).get(id) ?? "";
  // A page held as the card of another ruling is read again (pageContent), with or without OCR.
  const teaser = text.length > 0 && text.length < 400 && /Czytaj więcej\s*$/iu.test(text);
  if (!teaser && (!ctx.ocr || text)) return true;
  const tried = ctx.db.state<Record<string, string>>("OSD:SCANS") ?? {};
  if (tried[url] && ctx.now().getTime() - Date.parse(tried[url]) < SCAN_RETRY_DAYS * 86_400_000) return true;
  ctx.db.saveState("OSD:SCANS", { ...tried, [url]: ctx.now().toISOString() });
  return false;
}

function storeDisciplinary(ctx: SyncContext, seed: DisciplinarySeed, url: string, label: string, text: string | null, source: CaseLawSource = "OSD"): void {
  const head = (text ?? "").slice(0, 2000);
  const card: Card = {
    source, sourceId: url, court: seed.body, courtType: source === "OSD" ? "DISCIPLINARY" : "AUTHORITY", division: null,
    signatures: [(source === "OSD" ? disciplinarySignature(label, head, decodeURIComponent(url.split("/").pop() ?? "")) : authoritySignature(label, head)) ?? label.slice(0, 80)].filter(Boolean)
      // The legal advisers' higher court writes "WO-104/23": found under both spellings.
      .flatMap((signature) => (/^WO \d/u.test(signature) ? [signature.replace(" ", "-"), signature] : [signature])),
    date: source === "OSD" ? rulingDate(head) ?? rulingDate(label) : letterDate(head) ?? rulingDate(head), kind: ("kind" in seed ? seed.kind : undefined) ?? (source === "OSD" ? (/postanowieni/iu.test(head.slice(0, 300)) ? "postanowienie" : "orzeczenie") : "decyzja"),
    judges: [], keywords: [], legalBases: [], summary: null, url, modified: null,
    ...("archive" in seed ? { origin: ARCHIVE_ORIGIN } : {})
  };
  // A scan held without text gets its text in place (store() would count it as its own duplicate).
  if (ctx.db.holds(source, url)) {
    if (text && text.length > 40 && ctx.db.upsert(card, text, [])) ctx.stored += 1;
  } else ctx.store(card, text);
}

/** Where a seed's walk stopped (budget spent): the pages still to read and those already queued. */
type SeedCursor = { queue: string[]; seen: string[] };

/**
 * One page of a listing. One the source answers with an error page is passed over after the third
 * run; a site that does not answer never is, nor a seed's first page: the walk would end as complete
 * with nothing read.
 */
async function listingPage(ctx: SyncContext, source: CaseLawSource, page: string, first: boolean): Promise<string | null> {
  try {
    return await ctx.html(page);
  } catch (error) {
    if (first || !SERVER_ERROR.test(error instanceof Error ? error.message : String(error))) throw error;
    const key = `${source}:PAGE:FAIL`;
    const failure = ctx.db.state<ItemFailure>(key);
    const count = failure?.id === page ? failure.count + 1 : 1;
    ctx.db.saveState(key, count < ITEM_ATTEMPTS ? { id: page, count } : null);
    if (count < ITEM_ATTEMPTS) throw error;
    return null;
  }
}

type ArchivedFile = { name: string; bytes: () => Buffer };
/** A ZIP that holds documents (a year's resolutions in one file, Olsztyn 2026); null for anything else, a Word file too. */
async function archivedFiles(response: Response): Promise<ArchivedFile[] | null> {
  const data = new Uint8Array(await response.arrayBuffer());
  if (data[0] !== 0x50 || data[1] !== 0x4b) return null;
  const files = [...zipEntries(data)];
  return files.some(({ name }) => name === "word/document.xml") ? null : files.filter(({ name }) => /\.(?:pdf|docx)$/iu.test(name));
}
const ARCHIVES_READ_MAX = 2_000;
const archiveRead = (ctx: SyncContext, source: CaseLawSource, url: string): boolean => (ctx.db.state<string[]>(`${source}:ZIP`) ?? []).includes(url);
/** Each document of an archive stored as its own; false when the run ended before the last one. */
async function storeArchived(ctx: SyncContext, seed: CrawlSeed, url: string, files: ArchivedFile[], source: CaseLawSource): Promise<boolean> {
  for (const { name, bytes } of files) {
    if (!ctx.open) return false;
    const id = `${url}#${encodeURIComponent(name)}`;
    if (ctx.db.has(source, id)) continue;
    const data = new Uint8Array(bytes());
    const text = data[0] === 0x50 ? docxText(data) : await pdfText(ctx, data).catch(unlessDeferred);
    storeDisciplinary(ctx, seed, id, squeeze(name.replace(/^.*\//u, "").replace(/\.\w+$/u, "").replace(/_/gu, " ")), text || null, source);
  }
  ctx.db.saveState(`${source}:ZIP`, [...(ctx.db.state<string[]>(`${source}:ZIP`) ?? []), url].slice(-ARCHIVES_READ_MAX));
  return true;
}

async function crawlSeed(ctx: SyncContext, seed: CrawlSeed, source: CaseLawSource = "OSD", resume?: { cursor?: SeedCursor | null | undefined; save: (cursor: SeedCursor | null) => void }): Promise<boolean> {
  const fresh = [seed.start, ...(seed.starts ?? [])];
  // A walk cut by the budget resumes where it stopped (2026-12-18: UKE and RIO walked part 1 from its
  // first page every run, the budget went on pages already read and the build never reached part 2).
  const queue = resume?.cursor?.queue.length ? [...resume.cursor.queue] : fresh;
  const seen = new Set(resume?.cursor?.queue.length ? [...resume.cursor.seen, ...queue] : queue);
  let reading: string | undefined;
  const keep = (current?: string) => resume?.save({ queue: current ? [current, ...queue] : [...queue], seen: [...seen] });
  const hosts = new Set([new URL(seed.start).host, ...(seed.itemHosts ?? [])]);
  const links = (html: string, page: string) =>
    // Joomla sites minified by a plug-in (Wrocław) write addresses without quotation marks.
    [...html.matchAll(/<a\b[^>]*?\bhref=(?:"([^"#]+)"|([^\s"'>#]+))[^>]*>([\s\S]*?)<\/a>/giu)].flatMap((match) => {
      try {
        const link = new URL((match[1] ?? match[2])!.replace(/&amp;/gu, "&"), page);
        // "?v=3" counts a file's versions, or hits of its page: the document is the same one.
        if (/[?&]v=\d+(?:&|$)/u.test(link.search)) link.searchParams.delete("v");
        return hosts.has(link.host) ? [{ href: link.toString(), match: { index: match.index, label: match[3]! } }] : [];
      } catch {
        return [];
      }
    });
  // Items are stored page by page, so a pass cut by the budget keeps what it downloaded; the next
  // pass walks the listing again and skips what is held.
  try {
    while (queue.length && ctx.open && seen.size <= (seed.pageLimit ?? 300)) {
      // Kept page by page: the application closed in the middle of a run goes on from this page.
      keep();
      const page = queue.shift()!;
      reading = page;
      const html = await listingPage(ctx, source, page, fresh.includes(page));
      if (!ctx.open && !html) {
        keep(page);
        return false;
      }
      if (!html) continue;
      const items = new Map<string, string>();
      for (const { href, match } of links(html, page)) {
        if (seed.item.test(href)) {
          // The link's own text, or (a bare "Pobierz") the table row it sits in.
          let label = squeeze(plainText(match.label));
          if (label.length < 12) {
            const row = html.lastIndexOf("<tr", match.index);
            const end = html.indexOf("</tr>", match.index);
            if (row >= 0 && end > row) label = squeeze(plainText(html.slice(row, end)));
          }
          items.set(href, label);
        } else if (seed.listing?.test(href) && !seen.has(href)) {
          seen.add(href);
          queue.push(href);
        }
      }
      if (seed.paged && new Set(links(html, page).map(({ href }) => href).filter((href) => seed.paged!.link.test(href))).size >= seed.paged.full) {
        const next = new URL(page);
        next.searchParams.set("page", String(Number(next.searchParams.get("page") ?? 0) + 1));
        if (!seen.has(next.toString())) {
          seen.add(next.toString());
          queue.unshift(next.toString());
        }
      }
      for (const [url, label] of items) {
        if (!ctx.open) {
          // The page's items not all read: it is read again first (held items cost no request).
          keep(page);
          return false;
        }
        if (source === "OSD" ? heldRuling(ctx, url) : ctx.db.has(source, url) || archiveRead(ctx, source, url)) continue;
        let documentUrl = url;
        let title = label;
        if (seed.attachment) {
          const itemPage = (await guardedItem<string | null, string>(ctx, `${source}:ITEM`, url, () => ctx.html(url), null)) ?? "";
          title = squeeze(plainText(/<h1\b[\s\S]*?<\/h1>/u.exec(itemPage)?.[0] ?? "")) || label;
          const files = links(itemPage, url).filter(({ href }) => seed.attachment!.test(href));
          // A question and its answer under one item: the chamber's document is the answer.
          const file = files.find(({ match }) => /stanowisk|wyja[śs]nieni|odpowied/iu.test(plainText(match.label))) ?? files[0];
          if (!file) continue;
          documentUrl = file.href;
        }
        let inside: ArchivedFile[] | null = null;
        const text = await textOrRetry(ctx, source, documentUrl, async () => {
          const response = await ctx.get(documentUrl);
          if (!response) return null;
          inside = await archivedFiles(response.clone());
          return inside ? null : responseText(ctx, response);
        });
        if (inside) {
          if (!(await storeArchived(ctx, seed, url, inside, source))) {
            keep(page);
            return false;
          }
          continue;
        }
        storeDisciplinary(ctx, seed, url, title, text, source);
      }
      reading = undefined;
    }
  } catch (error) {
    // A dropped connection or a silent disk in the middle of a page: the walk goes on from this page.
    // Without it every such error sent RIO, UKE and URE back to the first page of the part (user 2026-12-24).
    keep(reading);
    throw error;
  }
  if (!ctx.open) {
    keep();
    return false;
  }
  resume?.save(null);
  return true;
}

async function wpSeed(ctx: SyncContext, seed: WpSeed): Promise<boolean> {
  for (const { url, title } of seed.known ?? []) {
    if (!ctx.open) return false;
    if (heldRuling(ctx, url)) continue;
    const response = await ctx.get(url).catch(() => null);
    // Taken down by the chamber: nothing to hold.
    if (response) storeDisciplinary(ctx, seed, url, title, await responseText(ctx, response).catch(() => null));
  }
  return (await wpPosts(ctx, seed)) && (await wpFiles(ctx, seed));
}

type ArchiveState = { files: Array<{ url: string; name: string }>; next: number; listedAt: string };
const ARCHIVE_LIST_DAYS = 30;

/**
 * The files the Internet Archive kept of a closed portal: its index once a month, then each PDF not
 * held yet (the copy as it was served, "id_"). A file that is no ruling of the court is passed over.
 */
async function archiveSeed(ctx: SyncContext, seed: ArchiveSeed): Promise<boolean> {
  const key = `OSD:ARCHIVE:${seed.id}`;
  let state = ctx.db.state<ArchiveState>(key);
  if (!state || ctx.now().getTime() - Date.parse(state.listedAt) > ARCHIVE_LIST_DAYS * 86_400_000) {
    const reply = await ctx.get(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(`${seed.archive}*`)}&output=json&fl=original,timestamp&filter=statuscode:200&filter=mimetype:application/pdf&collapse=urlkey&limit=5000`);
    const rows = reply ? ((await reply.json()) as string[][]) : [];
    const files = rows.flatMap(([original, timestamp]) =>
      original && /^\d{14}$/u.test(timestamp ?? "") && /\.pdf$/iu.test(original)
        ? [{ url: `https://web.archive.org/web/${timestamp}id_/${original}`, name: original.split("/").pop() ?? "" }]
        : []);
    if (!files.length) return true;
    state = { files, next: 0, listedAt: ctx.now().toISOString() };
    ctx.db.saveState(key, state);
  }
  while (state.next < state.files.length) {
    if (!ctx.open) return false;
    const { url, name } = state.files[state.next]!;
    if (!heldRuling(ctx, url)) {
      const response = await ctx.get(url);
      const text = response ? await responseText(ctx, response).catch(() => null) : null;
      if (response && (seed.head.test((text ?? "").slice(0, 3000)) || (!text && seed.file.test(name)))) {
        storeDisciplinary(ctx, seed, url, name.replace(/\.pdf$/iu, ""), text);
      }
    }
    state = { ...state, next: state.next + 1 };
    ctx.db.saveState(key, state);
  }
  return true;
}

async function runSeed(ctx: SyncContext, seed: DisciplinarySeed): Promise<boolean> {
  if ("archive" in seed) return archiveSeed(ctx, seed);
  return "site" in seed ? wpSeed(ctx, seed) : crawlSeed(ctx, seed);
}

async function wpFiles(ctx: SyncContext, seed: WpSeed): Promise<boolean> {
  const wanted = seed.files;
  if (!wanted) return true;
  for (let page = 1; ctx.open; page += 1) {
    const reply = await textOrRetry(ctx, "OSD", `${seed.site} media ${page}`, () => ctx.get(`${seed.site}/wp-json/wp/v2/media?search=${encodeURIComponent(wanted.search)}&per_page=50&page=${page}&_fields=source_url,title`));
    let files: Array<{ source_url?: string; title?: { rendered?: string } }> = [];
    try {
      files = reply ? ((await reply.json()) as typeof files) : [];
    } catch {
      return true;
    }
    if (!Array.isArray(files) || !files.length) return true;
    for (const file of files) {
      const title = squeeze(plainText(file.title?.rendered ?? ""));
      const url = file.source_url?.replace(/^http:/u, "https:");
      if (!url || !/\.pdf$/iu.test(url) || !wanted.title.test(title) || heldRuling(ctx, url)) continue;
      storeDisciplinary(ctx, seed, url, title, await textOrRetry(ctx, "OSD", url, () => documentText(ctx, url)));
    }
    if (files.length < 50) return true;
  }
  return false;
}

async function wpPosts(ctx: SyncContext, seed: WpSeed): Promise<boolean> {
  for (let page = 1; ctx.open; page += 1) {
    const reply = await textOrRetry(ctx, "OSD", `${seed.site} posts ${page}`, () => ctx.get(`${seed.site}/wp-json/wp/v2/posts?search=${encodeURIComponent(seed.search)}&per_page=50&page=${page}&_fields=link,title,content,date`));
    let posts: Array<{ link?: string; title?: { rendered?: string }; content?: { rendered?: string } }> = [];
    try {
      posts = reply ? ((await reply.json()) as typeof posts) : [];
    } catch {
      return true;
    }
    if (!Array.isArray(posts) || !posts.length) return true;
    for (const post of posts) {
      const title = squeeze(plainText(post.title?.rendered ?? ""));
      if (!post.link || !seed.title.test(title) || heldRuling(ctx, post.link)) continue;
      const content = post.content?.rendered ?? "";
      let text = squeeze(plainText(content));
      // A post that only links the ruling ("Treść orzeczenia" -> PDF): the PDF is the text.
      const pdf = /href="([^"]+\.pdf)"/iu.exec(content)?.[1];
      if (pdf && text.length < 400) text = (await textOrRetry(ctx, "OSD", pdf, () => documentText(ctx, new URL(pdf.replace(/^http:/u, "https:"), seed.site).toString()))) ?? text;
      storeDisciplinary(ctx, seed, post.link, title, text);
    }
    if (posts.length < 50) return true;
  }
  return false;
}

type SeedState = { seed: number; rounds: number; lastRoundAt: string | null; cursor?: SeedCursor | null };

/**
 * Chambers without a public archive of first-instance disciplinary rulings (DR-12, table of the
 * chambers, checked 2026-07-16 and 2026-10-03): shown in the database window beside the chambers
 * downloaded, so a missing chamber reads as "does not publish", not as a gap of the application.
 */
export const DISCIPLINARY_NOT_PUBLISHED: Array<{ body: string; reason: string }> = [
  ...["we Wrocławiu", "w Gdańsku", "w Katowicach", "w Warszawie", "w Lublinie", "w Szczecinie", "w Rzeszowie", "w Bydgoszczy", "w Zielonej Górze", "w Białymstoku", "w Bielsku-Białej", "w Koszalinie", "w Kielcach", "w Łodzi", "w Opolu", "w Płocku", "w Radomiu", "w Siedlcach", "w Toruniu"].map((place) => ({
    body: `Sąd Dyscyplinarny Izby Adwokackiej ${place}`,
    reason: "izba nie publikuje orzeczeń (na stronie ORA tylko skład sądu dyscyplinarnego; sprawdzono 2026-12-22)"
  })),
  ...["w Krakowie", "w Olsztynie", "w Wałbrzychu", "w Częstochowie"].map((place) => ({
    body: `Sąd Dyscyplinarny Izby Adwokackiej ${place}`,
    reason: "nie znaleziono archiwum orzeczeń na stronie ORA (strona odczytana tylko częściowo albo odmówiła odczytu, sprawdzono 2026-12-22)"
  })),
  { body: "Okręgowy Sąd Dyscyplinarny OIRP w Krakowie", reason: "izba publikuje tylko statystyki postępowań, bez orzeczeń" },
  ...["Białymstoku", "Olsztynie", "Zielonej Górze", "Łodzi", "Poznaniu", "Bydgoszczy", "Wałbrzychu", "Koszalinie", "Opolu"].map((city) => ({
    body: `Okręgowy Sąd Dyscyplinarny OIRP w ${city}`,
    reason: "nie znaleziono publicznego archiwum orzeczeń na stronie izby"
  })),
  { body: "Okręgowy Sąd Dyscyplinarny OIRP w Toruniu", reason: "lista orzeczeń ładowana skryptem (menedżer plików), bez adresów do pobrania" }
];

/** One chamber's run ("Pobierz teraz" beside the chamber in the database window). */
export function disciplinarySeedAdapter(id: string): SyncAdapter | null {
  const seed = DISCIPLINARY_SEEDS.find((item) => item.id === id);
  if (!seed) return null;
  return {
    source: `OSD:${seed.id}` as CaseLawSource,
    label: seed.body,
    progress: () => "",
    async run(ctx) {
      await runSeed(ctx, seed);
    }
  };
}

export const disciplinaryAdapter: SyncAdapter = {
  source: "OSD",
  label: "Sądy dyscyplinarne izb adwokackich i izb radców prawnych (I instancja)",
  progress: (db) => {
    const state = db.state<SeedState>("OSD");
    if (!state) return "nie rozpoczęto";
    const head = state.rounds ? `pełny przegląd izb zakończony ${state.lastRoundAt?.slice(0, 10)}; ` : "";
    if (state.rounds && state.seed === 0) return `${head}następny przegląd zacznie się od początku`;
    return `${head}izba ${state.seed + 1} z ${DISCIPLINARY_SEEDS.length} (${DISCIPLINARY_SEEDS[state.seed]?.body ?? ""})`;
  },
  // The chambers in turn (user 2026-11-30: only Lublin was downloaded): a chamber that fails or
  // uses the run's budget does not hold the others; the next run starts at the next chamber and a
  // chamber not finished is taken up again in its turn (what it holds is skipped).
  async run(ctx) {
    let state = ctx.db.state<SeedState>("OSD") ?? { seed: 0, rounds: 0, lastRoundAt: null };
    ctx.db.saveState("OSD", state);
    for (let turn = 0; turn < DISCIPLINARY_SEEDS.length && ctx.open; turn += 1) {
      const seed = DISCIPLINARY_SEEDS[state.seed]!;
      try {
        await runSeed(ctx, seed);
      } catch {
        // This chamber's site failed: the others go on; it is tried again in its next turn.
      }
      const next = state.seed + 1;
      state = next >= DISCIPLINARY_SEEDS.length ? { seed: 0, rounds: state.rounds + 1, lastRoundAt: ctx.now().toISOString() } : { ...state, seed: next };
      ctx.db.saveState("OSD", state);
    }
  }
};

// ── Sejm (api.sejm.gov.pl): prints (bills with their justifications) and legislative processes ──
// The current term first, then the earlier ones; after the full pass every run re-reads the current
// term's lists and fetches what changed (changeDate) since the previous run.
const SEJM = "https://api.sejm.gov.pl/sejm";
const SEJM_PDF_MAX = 24 * 1024 * 1024;

type SejmPrint = { number: string; title?: string; documentDate?: string; changeDate?: string; attachments?: string[] };
type SejmProcess = { number: string; title?: string; processStartDate?: string; changeDate?: string; documentType?: string; ELI?: string; passed?: boolean; stages?: Array<{ stageName?: string; date?: string; children?: Array<{ stageName?: string; date?: string }> }> };
type SejmState = { phase: "FULL" | "INCREMENTAL"; term: number; kind: "prints" | "processes"; index: number; since: string | null; current: number };

async function sejmPrintText(ctx: SyncContext, term: number, print: SejmPrint, maxPages?: number): Promise<string> {
  const parts: string[] = [];
  let lost = false;
  for (const name of (print.attachments ?? []).filter((file) => /\.pdf$/iu.test(file))) {
    // Read whole even past the run's budget: a print stored with some of its files is never read again.
    const url = `${SEJM}/term${term}/prints/${encodeURIComponent(print.number)}/${encodeURIComponent(name)}`;
    // The body is read within the retry too: a file cut off on its way three times costs the print
    // that file, not the whole print. One over the limit is not downloaded (term 6, print 527: 57 MB,
    // cut at 90 s each time, the print skipped; user 2026-12-29).
    const bytes = await textOrRetry(ctx, "SEJM", url, async () => {
      const reply = await ctx.get(url);
      if (!reply) return null;
      if (Number(reply.headers.get("content-length")) > SEJM_PDF_MAX) {
        await reply.body?.cancel();
        return null;
      }
      return new Uint8Array(await reply.arrayBuffer());
    });
    const unread = ctx.unreadPages;
    const text = bytes && bytes.length <= SEJM_PDF_MAX ? await pdfText(ctx, bytes, maxPages ? { maxPages } : {}).catch(unlessDeferred) : "";
    parts.push(text);
    if (!text || ctx.unreadPages > unread) lost = true;
  }
  // The same print in Word files, next to a PDF that is a scan, damaged or too large (print 420 of term 10).
  if (lost) for (const name of (print.attachments ?? []).filter((file) => /\.docx$/iu.test(file))) {
    const url = `${SEJM}/term${term}/prints/${encodeURIComponent(print.number)}/${encodeURIComponent(name)}`;
    parts.push((await textOrRetry(ctx, "SEJM", url, async () => {
      const reply = await ctx.get(url);
      return reply ? responseText(ctx, reply) : null;
    })) ?? "");
  }
  return parts.filter(Boolean).join("\n\n");
}

/** A print held without its scans' text, read again: its files are named in the print's own record. */
async function sejmPrintAgain(ctx: SyncContext, sourceId: string, url: string): Promise<string | null> {
  const term = Number(/^druk:(\d+)\//u.exec(sourceId)?.[1]);
  if (!term) return null;
  const reply = await ctx.get(url, { headers: { accept: "application/json" } });
  return reply ? sejmPrintText(ctx, term, (await reply.json()) as SejmPrint, LONG_SCAN_MAX_PAGES) : null;
}

async function sejmPrint(ctx: SyncContext, term: number, print: SejmPrint): Promise<void> {
  const text = await sejmPrintText(ctx, term, print);
  ctx.store(
    {
      source: "SEJM", sourceId: `druk:${term}/${print.number}`, court: "Sejm RP", courtType: "LEGISLATIVE", division: `${term}. kadencja`,
      signatures: [`druk nr ${print.number} (${term}. kadencja)`], date: print.documentDate ?? null, kind: "druk sejmowy", judges: [], keywords: [],
      legalBases: [], summary: print.title ?? null, url: `${SEJM}/term${term}/prints/${encodeURIComponent(print.number)}`, modified: print.changeDate ?? null
    },
    text || print.title || null
  );
}

async function sejmProcess(ctx: SyncContext, term: number, number: string): Promise<void> {
  const reply = await ctx.get(`${SEJM}/term${term}/processes/${encodeURIComponent(number)}`, { headers: { accept: "application/json" } });
  if (!reply) return;
  const process = (await reply.json()) as SejmProcess;
  const stages = (process.stages ?? []).flatMap((stage) => [`${stage.date ?? ""} ${stage.stageName ?? ""}`, ...(stage.children ?? []).map((child) => `  ${child.date ?? ""} ${child.stageName ?? ""}`)]);
  ctx.store(
    {
      source: "SEJM", sourceId: `proces:${term}/${number}`, court: "Sejm RP", courtType: "LEGISLATIVE", division: `${term}. kadencja`,
      signatures: [`proces nr ${number} (${term}. kadencja)`, ...(process.ELI ? [process.ELI] : [])], date: process.processStartDate ?? null,
      kind: `przebieg procesu legislacyjnego${process.documentType ? ` — ${process.documentType}` : ""}`, judges: [], keywords: [], legalBases: [],
      summary: process.title ?? null, url: `${SEJM}/term${term}/processes/${encodeURIComponent(number)}`, modified: process.changeDate ?? null
    },
    [process.title ?? "", process.passed === undefined ? "" : process.passed ? "uchwalono" : "", ...stages].filter(Boolean).join("\n")
  );
}

export const sejmAdapter: SyncAdapter = {
  source: "SEJM",
  label: "Sejm — druki i przebieg procesów legislacyjnych",
  progress: (db) => {
    const state = db.state<SejmState>("SEJM");
    if (!state) return "nie rozpoczęto";
    if (state.phase === "INCREMENTAL") return `pobrane w całości (${state.since?.slice(0, 10) ?? "?"}); dociąganie zmian bieżącej kadencji`;
    return `pełne pobieranie: ${state.term}. kadencja, ${state.kind === "prints" ? "druki" : "procesy"}, pozycja ${state.index + 1}${skippedProgress(db, "SEJM")}`;
  },
  async run(ctx) {
    const terms = (await (await ctx.get(`${SEJM}/term`, { headers: { accept: "application/json" } }))?.json()) as Array<{ num: number; current?: boolean }> | undefined;
    const current = terms?.find((term) => term.current)?.num ?? terms?.at(-1)?.num ?? 10;
    let state = ctx.db.state<SejmState>("SEJM") ?? { phase: "FULL", term: current, kind: "prints", index: 0, since: null, current };
    const save = () => ctx.db.saveState("SEJM", state);
    // Only 404 is "no such list". A dropped connection was read as an empty list too, and the walk
    // went on to the next one: whole terms were left out (user 2026-12-23: 6 026 documents at the
    // 6th term, 24 000 published for the terms 7-10); it now ends the run, and the place is kept.
    const list = async <T>(term: number, kind: "prints" | "processes"): Promise<T[]> => {
      const reply = await ctx.get(`${SEJM}/term${term}/${kind}${kind === "processes" ? "?limit=5000" : ""}`, { headers: { accept: "application/json" } });
      return reply ? ((await reply.json()) as T[]) : [];
    };
    if (state.phase === "INCREMENTAL") {
      // The current term's lists, only what changed since the previous run (a new term starts its full pass).
      const since = state.since ?? "";
      const startedAt = ctx.now().toISOString();
      if (current !== state.current) state = { phase: "FULL", term: current, kind: "prints", index: 0, since: null, current };
      else {
        for (const print of await list<SejmPrint>(current, "prints")) {
          if (!ctx.open) return save();
          if ((print.changeDate ?? "") > since.slice(0, 19)) await guardedItem(ctx, "SEJM", `druk:${current}/${print.number}`, () => sejmPrint(ctx, current, print), undefined);
        }
        for (const process of await list<SejmProcess>(current, "processes")) {
          if (!ctx.open) return save();
          if ((process.changeDate ?? "") > since.slice(0, 19)) await guardedItem(ctx, "SEJM", `proces:${current}/${process.number}`, () => sejmProcess(ctx, current, process.number), undefined);
        }
        state = { ...state, since: startedAt };
        return save();
      }
    }
    while (ctx.open) {
      const items = state.kind === "prints" ? await list<SejmPrint>(state.term, "prints") : await list<SejmProcess>(state.term, "processes");
      for (; state.index < items.length && ctx.open; state.index += 1) {
        const item = items[state.index]!;
        const id = `${state.kind === "prints" ? "druk" : "proces"}:${state.term}/${item.number}`;
        if (!ctx.db.has("SEJM", id)) {
          // One print or process the API answers with an error (term8/processes/963: HTTP_500, user
          // 2026-12-03) is skipped, not the end of the build.
          const term = state.term;
          await guardedItem(ctx, "SEJM", id, () => (state.kind === "prints" ? sejmPrint(ctx, term, item as SejmPrint) : sejmProcess(ctx, term, item.number)), undefined);
        }
        save();
      }
      if (state.index < items.length) return save();
      if (state.kind === "prints") state = { ...state, kind: "processes", index: 0 };
      else if (state.term > 1) state = { ...state, term: state.term - 1, kind: "prints", index: 0 };
      else state = { phase: "INCREMENTAL", term: current, kind: "prints", index: 0, since: ctx.now().toISOString(), current };
      save();
      if (state.phase === "INCREMENTAL") return;
    }
  }
};

// ── DOCX text (word/document.xml) without a zip library ──
export function docxText(data: Uint8Array): string {
  for (const entry of zipEntries(data)) {
    if (entry.name === "word/document.xml") return squeeze(plainText(entry.bytes().toString("utf8").replace(/<\/w:p>/gu, "</p>").replace(/<w:tab\/>/gu, " ")));
  }
  return "";
}

/** The files of a ZIP archive, read from its central directory. */
export function* zipEntries(data: Uint8Array): Generator<{ name: string; bytes: () => Buffer }> {
  const buffer = Buffer.from(data);
  // End of central directory: the last "PK\x05\x06".
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66_000); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return;
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  for (let n = 0; n < count && at + 46 <= buffer.length; n += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extra = buffer.readUInt16LE(at + 30);
    const comment = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    yield {
      name,
      bytes: () => {
        const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
        const raw = buffer.subarray(start, start + size);
        return method === 8 ? inflateRawSync(raw) : raw;
      }
    };
    at += 46 + nameLength + extra + comment;
  }
  return;
}

// ── NIL (Portal Orzeczeń Sądowych, SharePoint): on the session the user opened in the application ──
export const NIL_HOST = "naczelnaizbalekarska.sharepoint.com";
const NIL_SITE = `https://${NIL_HOST}/sites/POS`;
const NIL_SHARE_LINK = `https://${NIL_HOST}/:f:/s/POS/EiRRs6eE8sNGtSJJRT69kHwBLaKO5R-jbumgeU3WZObHgg?e=VKXz6e`;
const NIL_FOLDERS: Array<[string, string]> = [["NSL", "Naczelny Sąd Lekarski"], ["OSL", "Okręgowe sądy lekarskie"]];
export const NIL_WAITING = "link do folderu NIL nie odpowiada; otwórz folder w oknie aplikacji (Baza orzeczeń → „Otwórz folder NIL”), pobieranie wznowi się samo na Twojej sesji";

type NilFile = { Name: string; ServerRelativeUrl: string; TimeLastModified?: string; UniqueId?: string };
/**
 * The view-only folder. `complete`: the files read with every page; `pending`: those still to be read; `gaps`: those whose
 * missing pages the viewer refused NIL_TRIES times. A state without `complete` comes from before 2026-12-31, when Word files
 * were never tried and a reading cut short in the window passed for the whole ruling: its files are read again.
 */
type NilViewOnly = { complete?: string[]; pending?: string[]; gaps?: string[]; tries?: Record<string, number> };
const NIL_OCR_MAX_PAGES = 400;
const NIL_TRIES = 3;
type NilPages = { total: number; pages: Record<string, string> };
const nilPagesKey = (file: NilFile): string => `NIL:PAGES:${file.UniqueId}`;

/**
 * The text of a view-only ruling as NIL's own viewer shows it: every page as a picture of what the user sees there, then
 * OCR (user 2026-12-02: "rób zrzuty i OCR"). The pages are read in the background by the installation's Edge or Chrome,
 * PDF and Word alike; without one, a PDF is read in the application's window. The pages read are kept, so an interrupted
 * ruling goes on from where it stopped. Null when nothing could be read now.
 */
function nilViewer(ctx: SyncContext): { read(file: NilFile): Promise<ViewerReading | null>; close(): Promise<void> } {
  let browser: CheckBrowser | null | undefined;
  // Documents in a row the viewer did not open: the browser is then of no use in this run.
  let unopened = 0;
  const viewerBrowser = async (): Promise<ViewerBrowser | null> => {
    if (browser === undefined) {
      browser = await openCheckBrowser(NIL_SHARE_LINK, NIL_HOST, true).catch(() => null);
      // The share link gives the browser its guest session: it is through once the folder's page is shown.
      for (let i = 0; browser && i < 40; i += 1) {
        const shown = await browser.evaluateIn?.<string>(null, "location.pathname").catch(() => "");
        if (shown?.startsWith("/sites/POS")) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return browser?.visit && browser.evaluateIn && browser.alive() && unopened < 3 ? (browser as ViewerBrowser) : null;
  };
  return {
    async read(file) {
      const ocr = caseLawImageOcr();
      const kind = /\.pdf$/iu.test(file.Name) ? "pdf" as const : /\.docx?$/iu.test(file.Name) ? "word" as const : null;
      if (!ocr || !file.UniqueId || !kind) return null;
      const viewer = `${NIL_SITE}/_layouts/15/embed.aspx?UniqueId=${file.UniqueId}`;
      const recognize = async (image: Uint8Array) => (await ocr.recognizeImage(image, "image/png")).text;
      const kept = ctx.db.state<NilPages>(nilPagesKey(file));
      const known: ViewerReading = { total: kept?.total ?? 0, pages: new Map(Object.entries(kept?.pages ?? {}).map(([page, text]) => [Number(page), text])) };
      const keep = (reading: ViewerReading) => ctx.db.saveState(nilPagesKey(file), { total: reading.total, pages: Object.fromEntries(reading.pages) } satisfies NilPages);
      const own = await viewerBrowser();
      if (own) {
        const reading = await readViewerDocument(own, viewer, kind, recognize, { maxPages: NIL_OCR_MAX_PAGES, known, onPage: (now) => { ctx.requests += 1; keep(now); } }).catch(() => null);
        unopened = reading?.total ? 0 : unopened + 1;
        return reading?.total ? reading : null;
      }
      if (kind !== "pdf" || !windowPresent(NIL_HOST)) return null;
      const reading: ViewerReading = { total: known.total, pages: new Map(known.pages) };
      try {
        for (let page = 1; page <= NIL_OCR_MAX_PAGES && (!reading.total || page <= reading.total); page += 1) {
          ctx.requests += 1;
          const shot = await requestWindowPage(NIL_HOST, viewer, 180_000, page);
          if (shot.status !== 200 || !/^image\/png/u.test(shot.contentType)) break;
          reading.total = Number(/pages=(\d+)/u.exec(shot.contentType)?.[1] ?? 0) || reading.total;
          if (!reading.pages.has(page)) reading.pages.set(page, await recognize(shot.body));
          keep(reading);
        }
      } catch {
        // The window was closed or a page did not come: the pages read so far are kept for the next run.
      }
      return reading.total ? reading : null;
    },
    async close() {
      await browser?.close().catch(() => undefined);
    }
  };
}

export const nilAdapter: SyncAdapter = {
  source: "NIL",
  label: "NIL — prawomocne orzeczenia sądów lekarskich",
  progress: (db) => {
    const waiting = db.state<{ at: string }>("NIL:waiting");
    const state = db.state<{ completedAt: string | null }>("NIL");
    const viewOnly = db.state<NilViewOnly>("NIL:VIEWONLY");
    const complete = viewOnly?.complete?.length ?? 0;
    const pending = viewOnly?.pending?.length ?? 0;
    const gaps = viewOnly?.gaps?.length ?? 0;
    // The list of the folder is not its rulings: with texts still to be read the source is not "whole".
    const base = state?.completedAt
      ? `${pending ? "wykaz pobrany" : "pobrane w całości"} (${state.completedAt.slice(0, 10)}); dociąganie nowych`
      : state ? "pełne pobieranie w toku" : "nie rozpoczęto";
    const blocked = viewOnly
      ? `; folder NIL tylko do podglądu (bez pobierania): treść odczytana z podglądu przez OCR ${complete + gaps} z ${complete + gaps + pending}`
        + (pending ? `, w kolejce do odczytu ${pending}` : "")
        + (gaps ? `, w tym z brakującymi stronami ${gaps} (brak zaznaczony w treści)` : "")
      : "";
    return (waiting ? `${base}; ${NIL_WAITING}` : base) + blocked;
  },
  async run(ctx) {
    const wait = () => {
      ctx.waiting = NIL_WAITING;
      ctx.db.saveState("NIL:waiting", { at: ctx.now().toISOString() });
    };
    // The folder is shared by an "anyone with the link" link: opening the link gives a guest session
    // (FedAuth cookie, kept in the run's jar) on which the REST API lists and serves the files (live
    // check 2026-12-02). The user's window is needed only when that link stops answering.
    // The link first, the window's session only when the link does not answer: the window's cookie
    // header replaced the link's guest cookie and an expired window session stopped the run.
    const guest = await ctx.get(NIL_SHARE_LINK).catch(() => null);
    await guest?.arrayBuffer().catch(() => undefined);
    const session = guest ? null : lawSourceSessionHeaders(NIL_HOST);
    if (!guest && !session) return wait();
    const headers = { ...(session ?? {}), accept: "application/json;odata=nometadata" };
    const state: NilViewOnly = ctx.db.state<NilViewOnly>("NIL:VIEWONLY") ?? {};
    const complete = new Set(state.complete ?? []);
    const pending = new Set(state.pending ?? []);
    const gaps = new Set(state.gaps ?? []);
    const tries = { ...(state.tries ?? {}) };
    const viewOnlyFolder = ctx.db.state<NilViewOnly>("NIL:VIEWONLY") !== null;
    const saveViewOnly = () => ctx.db.saveState("NIL:VIEWONLY", { complete: [...complete], pending: [...pending], gaps: [...gaps], tries } satisfies NilViewOnly);
    const viewer = nilViewer(ctx);
    try {
      // The whole folders with their subfolders (courts, years): the portal has no search, so the
      // catalogue is read folder by folder (user 2026-11-30: only the top folders were read).
      const queue: Array<[string, string, string]> = NIL_FOLDERS.map(([folder, court]) => [`/sites/POS/Shared Documents/PRAWOMOCNE ORZECZENIA/${folder}`, court, folder]);
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (!ctx.open) return;
        const [path, court, folder] = next;
        const encoded = encodeURIComponent(path).replace(/'/gu, "''");
        const sub = await ctx.get(`${NIL_SITE}/_api/web/GetFolderByServerRelativeUrl('${encoded}')/Folders?$select=Name,ServerRelativeUrl&$top=5000`, { headers });
        for (const child of ((sub ? await sub.json() : {}) as { value?: Array<{ Name?: string; ServerRelativeUrl?: string }> }).value ?? []) {
          if (child.ServerRelativeUrl && child.Name && child.Name !== "Forms") queue.push([child.ServerRelativeUrl, court, `${folder}/${child.Name}`]);
        }
        const list = await ctx.get(`${NIL_SITE}/_api/web/GetFolderByServerRelativeUrl('${encoded}')/Files?$select=Name,ServerRelativeUrl,TimeLastModified,UniqueId&$top=5000`, { headers });
        const files = ((list ? await list.json() : {}) as { value?: NilFile[] }).value ?? [];
        // Everything held but not read whole waits in the queue, also when this run ends before its turn.
        if (viewOnlyFolder) {
          for (const { ServerRelativeUrl: id } of files) if (!complete.has(id) && !gaps.has(id) && ctx.db.has("NIL", id)) pending.add(id);
          saveViewOnly();
        }
        for (const file of files) {
          if (!ctx.open) return;
          const held = ctx.db.has("NIL", file.ServerRelativeUrl);
          if (held && !pending.has(file.ServerRelativeUrl)) continue;
          // The folder is shared "view only, block download" (live check 2026-12-02: listing 200, every
          // download path E_ACCESSDENIED, no OpenItems right). The ruling is read from NIL's viewer
          // (pictures of its pages, OCR); until then it is held with its name, date and viewer link.
          let bytes: Uint8Array | null = null;
          let viewOnly = held;
          if (!held) {
            try {
              const reply = await ctx.get(`${NIL_SITE}/_api/web/GetFileByServerRelativeUrl('${encodeURIComponent(file.ServerRelativeUrl)}')/$value`, session ? { headers: session } : {});
              bytes = reply ? new Uint8Array(await reply.arrayBuffer()) : null;
            } catch (error) {
              if (!/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) throw error;
              viewOnly = true;
            }
          }
          const isPdf = !!bytes && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
          let text = !bytes ? "" : isPdf ? await pdfText(ctx, bytes, { maxPages: LONG_SCAN_MAX_PAGES, again: false }).catch(unlessDeferred) : /\.docx$/iu.test(file.Name) ? docxText(bytes) : "";
          if (viewOnly) {
            const id = file.ServerRelativeUrl;
            const reading = await viewer.read(file);
            const read = reading ? readingText(reading) : null;
            const whole = !!read?.complete;
            if (read && !whole) tries[id] = (tries[id] ?? 0) + 1;
            const givenUp = !whole && (tries[id] ?? 0) >= NIL_TRIES;
            // A ruling with a page missing is held with the gap named in its place, and never over an earlier text.
            if (read && reading!.pages.size && (whole || givenUp || !ctx.db.cardOf("NIL", id)?.textSha256)) text = squeeze(read.text);
            pending.delete(id);
            if (whole) complete.add(id);
            else if (givenUp) gaps.add(id);
            else pending.add(id);
            if (whole || givenUp) {
              delete tries[id];
              ctx.db.saveState(nilPagesKey(file), null);
            }
            saveViewOnly();
          }
          const name = file.Name.replace(/\.(pdf|docx?)$/iu, "");
          const card: Card = {
            source: "NIL", sourceId: file.ServerRelativeUrl, court, courtType: "DISCIPLINARY", division: folder,
            signatures: [disciplinarySignature(text.slice(0, 1500)) ?? name], date: rulingDate(text.slice(0, 3000)), kind: "orzeczenie sądu lekarskiego",
            judges: [], keywords: [], legalBases: [], summary: null, url: `https://${NIL_HOST}${encodeURI(file.ServerRelativeUrl)}`, modified: file.TimeLastModified ?? null
          };
          // A ruling held without text gets its text in place (store() would count it as its own duplicate).
          if (held) {
            if (text && ctx.db.upsert(card, text, [])) ctx.stored += 1;
          } else ctx.store(card, text);
        }
      }
      ctx.db.saveState("NIL", { completedAt: ctx.now().toISOString() });
      ctx.db.saveState("NIL:waiting", null);
    } catch (error) {
      // The session ran out or lacks rights to the files: wait for the user's window again.
      if (/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) return wait();
      throw error;
    } finally {
      await viewer.close();
    }
  }
};

// ── Decisions of authorities published as tables of files (URE) ──
const AUTHORITY_SIGNATURE = /\b([A-ZŁŚŻ]{2,5}(?:[.-][A-Z0-9]{1,6})*[ .-]?\d{1,5}\/\d{4}|[A-ZŁŚŻ][a-ząćęłńóśźż]{2,12} \d{1,5}\/\d{4}|[IVXL]{1,5}\.\d{3,4}(?:\.\d{1,5}){1,3}\.\d{4})\b/u;
const RESOLUTION_NUMBER = /(?<!\p{L})(?:U\s*c\s*h\s*w\s*a\s*ł\s*[ay]|Rozstrzygnięci[ea]|Postanowieni[ea])[^\n]{0,60}?(?<!\p{L})Nr\s+([0-9IVXLA-Z][\w./ -]{0,40}?\/\s?\d{2,4}|[0-9IVXLA-Z][\w./-]*?\d{4})(?![\d/])/iu;
const CASE_REFERENCE = /\b([A-Za-z]{2,5}(?:\.[A-Za-z]{1,6})+\.\d{3,4}(?:\.\d{1,5}){1,2}\.\d{4})\b/u;
export function authoritySignature(...texts: string[]): string | null {
  for (const text of texts) {
    const resolution = RESOLUTION_NUMBER.exec(text.normalize("NFKC"))?.[1];
    if (resolution) return `Nr ${resolution.replace(/\s*([/-])\s*/gu, "$1")}`;
    const reference = CASE_REFERENCE.exec(text.normalize("NFKC"))?.[1];
    if (reference) return reference.toLocaleUpperCase("pl");
  }
  for (const text of texts) {
    const found = AUTHORITY_SIGNATURE.exec(text.normalize("NFKC"))?.[1];
    if (found) return squeeze(found);
  }
  return null;
}

const URE_START = "https://bip.ure.gov.pl/bip/taryfy-i-inne-decyzje-b";
export const URE_SEEDS: CrawlSeed[] = ["cieplo", "energia-elektryczna", "inne-decyzje-informacj", "paliwa-ciekle", "paliwa-gazowe", "wodor"].map((part) => ({
  id: `ure-${part}`,
  body: "Prezes Urzędu Regulacji Energetyki",
  start: `${URE_START}/${part}`,
  listing: new RegExp(`/taryfy-i-inne-decyzje-b/${part}/\\d+,[^/]+\\.html$`, "u"),
  item: /\/download\/[^?#]+$/u
}));

// ── RPO (bip.brpo.gov.pl): general submissions, on the session the user opened in the application ──
export const RPO_HOST = "bip.brpo.gov.pl";
const RPO_LIST = "https://bip.brpo.gov.pl/sprawy-generalne/index.php?p_rodzaj=8779";
export const RPO_WAITING = "czeka na weryfikację BIP RPO: przeglądarka bez okna jej nie przeszła, więc otwarto okno przeglądarki (Edge/Chrome) z BIP RPO; po przejściu weryfikacji okno zamknie się samo, a pobieranie wznowi się samo (ponowienie co 5 minut)";
// Imperva's check page. Imperva injects its /_Incapsula_Resource script into every page it protects,
// the real ones too: that script alone made the passed RPO list a check page and the build waited for
// the window forever (user 2026-12-05). A check page has the incident text, its SWUDNSAI frame or the
// wait notice, or the script and not one link. Kept in step with lex-web useLawSourceWindowPages.ts.
export const isImpervaPage = (html: string) =>
  /Incapsula incident|_Incapsula_Resource\?SWUDNSAI|Request unsuccessful\. Incapsula|Please wait while your request is being verified/u.test(html) ||
  (/_Incapsula_Resource/u.test(html) && !/<a\s[^>]*href=/iu.test(html));

/**
 * The list's submissions: one table row each; a list laid out without a table (items or articles)
 * gives its entries that link into the submissions section instead (the window reads the page as
 * the browser renders it, which need not be the server's table).
 */
export function rpoListRows(list: string): string[] {
  // The BIP's list (checked 2026-12-08): one <div class="row mb-4 wynik"> per case, 5084 on one page;
  // the table and item split found 4 "rows" in it, so nearly all submissions were never read.
  const cases = list.split(/<div\b[^>]*class="[^"]*\bwynik\b[^"]*"/iu).slice(1).filter((block) => /href="[^"#]*sprawa=\d+/u.test(block));
  if (cases.length) return cases.map((block) => block.slice(0, block.search(/href="[^"#]*sprawa=\d+[^>]*>[^<]*<\/a>/u) + 200));
  const rows = list.split(/<tr\b/iu).slice(1).filter((row) => /href="[^"#]+"/u.test(row));
  if (rows.length) return rows;
  return list.split(/<(?:li|article)\b/iu).slice(1)
    .map((block) => block.slice(0, block.search(/<\/(?:li|article)>/iu) > 0 ? block.search(/<\/(?:li|article)>/iu) : undefined))
    .filter((block) => /href="[^"#]*sprawy-generalne[^"#]*[?&/][^"#]*\d[^"#]*"/u.test(block) && plainText(block).trim().length > 20);
}

/** A field of a case in the list ("Sygnatura:", "Data sprawy:"): the bold value after its label. */
export function rpoField(block: string, label: string): string | null {
  const value = new RegExp(`>\\s*${label}:\\s*</div>\\s*<div[^>]*>\\s*<b>([^<]+)</b>`, "u").exec(block)?.[1]?.trim();
  return value || null;
}

const RPO_LETTER = "Treść pisma";
const RPO_ATTACHED = /dołączone do tego dokumentu:/iu;
/** The description names an attached letter and the letter is not in the text. */
export const rpoLetterMissing = (text: string): boolean => RPO_ATTACHED.test(text) && !text.includes(RPO_LETTER);
/** Addresses of the letters a case page gives after "dołączone do tego dokumentu:". */
export function rpoLetterLinks(page: string, base: string): string[] {
  const from = page.search(RPO_ATTACHED);
  if (from < 0) return [];
  const links = [...page.slice(from).matchAll(/href="([^"#]+\.(?:pdf|docx))"/giu)].map((match) => new URL(match[1]!.replace(/&amp;/gu, "&"), base));
  return [...new Set(links.filter((link) => link.host === RPO_HOST || link.host.endsWith(".brpo.gov.pl")).map(String))];
}

export const rpoAdapter: SyncAdapter = {
  source: "RPO",
  label: "RPO — wystąpienia generalne Rzecznika Praw Obywatelskich",
  progress: (db) => {
    const waiting = db.state<{ at: string }>("RPO:waiting");
    const state = db.state<{ completedAt: string | null }>("RPO");
    // "Pobrane w całości" with no document held is a list read without rows (before the window could
    // hand pages back, user 2026-12-03: RPO 0 documents "pobrane w całości (2026-12-02)").
    const held = db.count("RPO");
    const base = state?.completedAt && held > 0 ? `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych` : state && held > 0 ? "pełne pobieranie w toku" : "nie rozpoczęto";
    return waiting ? `${base}; ${RPO_WAITING}` : base;
  },
  async run(ctx) {
    // Imperva's check is passed by the system browser (eli/checked-source-fetcher.ts, as sn.pl): the
    // requests go out on the session held for the source, or plain; the check's page means waiting.
    const session = lawSourceSessionHeaders(RPO_HOST) ?? {};
    const wait = () => {
      ctx.waiting = RPO_WAITING;
      ctx.db.saveState("RPO:waiting", { at: ctx.now().toISOString() });
    };
    try {
      const list = (await ctx.html(RPO_LIST, { headers: session })) ?? "";
      if (isImpervaPage(list)) return wait();
      // One row per submission: its link to the case page and the row's text (addressee, reference, date, subject).
      const rows = rpoListRows(list);
      // A list without one submission is not the list (another page, an error page): not "complete".
      if (rows.length === 0) throw new Error(`RPO_LIST_EMPTY: strona listy wystąpień bez pozycji (${list.length} znaków)`);
      // Cases whose page gives no file, or none that can be read: not asked for at every run.
      let files = ctx.db.state<Record<string, 1>>("RPO:FILES") ?? {};
      for (const row of rows) {
        if (!ctx.open) return;
        const href = /href="([^"#]*sprawa=\d+[^"#]*)"/u.exec(row)?.[1] ?? /href="([^"#]+)"/u.exec(row)?.[1];
        if (!href) continue;
        const url = new URL(href.replace(/&amp;/gu, "&"), RPO_LIST).toString();
        if (new URL(url).host !== RPO_HOST || url === RPO_LIST) continue;
        // A case held as its description alone (read before 0.2.140, or from a package) is read again for its letter.
        const held = ctx.db.holds("RPO", url);
        if (held && (files[url] || !rpoLetterMissing(ctx.db.texts([`RPO:${url}`]).get(`RPO:${url}`) ?? ""))) continue;
        const summary = squeeze(plainText(row.slice(0, row.search(/<\/tr>/iu) > 0 ? row.search(/<\/tr>/iu) : undefined)));
        const page = await ctx.html(url, { headers: session });
        if (page && isImpervaPage(page)) return wait();
        // The case page has its text in <div id="content"> (no article or main element).
        const described = page ? pageContentText(page) : null;
        // The letter itself is a file of the page: the description alone is not what the Ombudsman wrote.
        const letters: string[] = [];
        for (const link of rpoLetterLinks(page ?? "", url)) {
          const letter = await textOrRetry(ctx, "RPO", link, async () => {
            const reply = await ctx.get(link, { headers: session });
            return reply ? responseText(ctx, reply, LONG_SCAN_MAX_PAGES) : null;
          });
          if (letter && !isImpervaPage(letter)) letters.push(`${RPO_LETTER} ${decodeURIComponent(link.split("/").pop() ?? "")}:\n${letter}`);
        }
        const text = described ? [described, ...letters].join("\n\n") : null;
        if (held) {
          const card = ctx.db.cardOf("RPO", url);
          if (card && text && letters.length) {
            const { id: _id, fetchedAt: _fetchedAt, textSha256: _sha, origin: _origin, ...rest } = card;
            if (ctx.db.upsert(rest, text, [])) ctx.stored += 1;
          } else {
            files = { ...files, [url]: 1 };
            ctx.db.saveState("RPO:FILES", files);
          }
          continue;
        }
        ctx.store(
          {
            source: "RPO", sourceId: url, court: "Rzecznik Praw Obywatelskich", courtType: "AUTHORITY", division: null,
            signatures: [rpoField(row, "Sygnatura") ?? authoritySignature(summary) ?? summary.slice(0, 80)], date: rpoField(row, "Data sprawy") ?? (/(\d{4}-\d{2}-\d{2})/u.exec(summary)?.[1]) ?? numericDate(summary),
            kind: "wystąpienie generalne", judges: [], keywords: [], legalBases: [], summary, url, modified: null
          },
          text ?? summary
        );
      }
      ctx.db.saveState("RPO", { completedAt: ctx.now().toISOString() });
      ctx.db.saveState("RPO:waiting", null);
    } catch (error) {
      if (/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) return wait();
      throw error;
    }
  }
};

// ── Seeded crawls of authorities' BIPs: one run walks the seeds in turn and resumes where it stopped ──
/** `left`: the seeds still to finish in this round; `cursors`: where the walk of each of them stopped. */
type RoundState = SeedState & { left?: string[]; cursors?: Record<string, SeedCursor> };

function seededAdapter(source: CaseLawSource, label: string, seeds: CrawlSeed[], part: { word: string; name: (id: string) => string } = { word: "część", name: (id) => id }): SyncAdapter {
  const ids = seeds.map((seed) => seed.id);
  /** The seeds left in the round; a state of an earlier version has the current seed and one cursor. */
  const roundOf = (state: RoundState | null): Required<Pick<RoundState, "left" | "cursors">> => {
    const left = (state?.left ?? ids.slice(state && state.seed < ids.length ? state.seed : 0)).filter((id) => ids.includes(id));
    const current = left[0];
    return { left: left.length ? left : [...ids], cursors: state?.cursors ?? (state?.cursor && current ? { [current]: state.cursor } : {}) };
  };
  return {
    source,
    label,
    progress: (db) => {
      const state = db.state<RoundState>(source);
      if (!state) return "nie rozpoczęto";
      const { left, cursors } = roundOf(state);
      const cursor = cursors[left[0]!];
      const read = cursor ? Math.max(0, cursor.seen.length - cursor.queue.length) : 0;
      const place = `${part.word} ${ids.indexOf(left[0]!) + 1} z ${ids.length} (${part.name(left[0]!)})${read ? `, przejrzanych stron ${read}` : ""}`;
      const later = left.slice(1).filter((id) => cursors[id]).map(part.name);
      const retry = later.length ? `; do ponowienia: ${later.join(", ")}` : "";
      // Between two rounds: "część 1 z 12" looked like a round that does not move (user 2026-12-29).
      if (state.rounds && left.length === ids.length && !Object.keys(cursors).length) return `pełny przegląd zakończony ${state.lastRoundAt?.slice(0, 10)}; następny przegląd zacznie się od początku`;
      return `${state.rounds ? `pełny przegląd zakończony ${state.lastRoundAt?.slice(0, 10)}; ponowny przegląd: ` : ""}${place}${retry}`;
    },
    async run(ctx) {
      const held = ctx.db.state<RoundState>(source);
      const done = { rounds: held?.rounds ?? 0, lastRoundAt: held?.lastRoundAt ?? null };
      let { left, cursors } = roundOf(held);
      const save = () => ctx.db.saveState(source, { seed: ids.indexOf(left[0]!), ...done, left, cursors } satisfies RoundState);
      const hostOf = (id: string) => new URL(seeds[ids.indexOf(id)]!.start).host;
      const down = new Set<string>();
      while (ctx.open) {
        const id = left[0]!;
        try {
          const finished = await crawlSeed(ctx, seeds[ids.indexOf(id)]!, source, {
            cursor: cursors[id],
            save: (cursor) => {
              const { [id]: _, ...others } = cursors;
              cursors = cursor ? { ...others, [id]: cursor } : others;
              save();
            }
          });
          if (!finished) break;
        } catch (error) {
          // One site of several does not answer: the others go on and it is taken up again after them.
          down.add(hostOf(id));
          const next = ctx.halted || !caseLawDisk.answers || !(transientNetworkError(error) || SERVER_ERROR.test(String(error))) ? -1 : left.findIndex((other) => !down.has(hostOf(other)));
          if (next < 0) throw error;
          left = [...left.slice(next), ...left.slice(0, next)];
          save();
          continue;
        }
        left = left.slice(1);
        if (!left.length) {
          ctx.db.saveState(source, { seed: 0, rounds: done.rounds + 1, lastRoundAt: ctx.now().toISOString(), left: [...ids], cursors: {} } satisfies RoundState);
          return;
        }
        save();
      }
      save();
    }
  };
}

export const ureAdapter = seededAdapter("URE", "URE — decyzje, taryfy i informacje Prezesa URE", URE_SEEDS, { word: "dział", name: (id) => id.replace("ure-", "") });

// UKE (bip.uke.gov.pl): decisions of the President of UKE by category; month pages hold the PDFs.
const UKE_CATEGORIES = ["bezplatny-internet/decyzje-o-bezplatnym-internecie", "decyzje-smp", "dostep-do-infrastruktury", "dostep-do-nieruchomosci", "inne", "obowiazki-regulacyjne", "oferty-ramowe", "operator-wyznaczony", "podlaczenie-siecidostep-telekomunikacyjny/decyzje-o-dostepie-telekomunikacyjnym", "podlaczenie-siecidostep-telekomunikacyjny/decyzje-o-polaczeniu-sieci", "rachunkowosc-regulacyjna"];
export const UKE_SEEDS: CrawlSeed[] = [
  ...UKE_CATEGORIES.map((part) => ({
    id: `uke-${part.split("/").pop()}`,
    body: "Prezes Urzędu Komunikacji Elektronicznej",
    start: `https://bip.uke.gov.pl/decyzje/${part}/`,
    listing: new RegExp(`/decyzje/${part}/(?:\\d+,strona|[^/]+,\\d+)\\.html$`, "u"),
    item: /\/download\/[^?#]+\.(?:pdf|docx)$/iu
  })),
  { id: "uke-kary", body: "Prezes Urzędu Komunikacji Elektronicznej", start: "https://bip.uke.gov.pl/kary-pieniezne/", listing: /\/kary-pieniezne\/(?:\d+,strona|[^/]+,\d+)\.html$/u, item: /\/download\/[^?#]+\.(?:pdf|docx)$/iu }
];
export const ukeAdapter = seededAdapter("UKE", "UKE — decyzje i kary Prezesa UKE", UKE_SEEDS);

// RIO: the chambers on the common BIP platform; resolutions of the board (uchwały kolegium,
// rozstrzygnięcia nadzorcze) found by the BIP's search, files on the bip-api host. Plus the
// positions and resolutions of the National Council of RIO (rio.gov.pl).
const RIO_CHAMBERS: Array<[string, string]> = [["warszawa", "w Warszawie"], ["bialystok", "w Białymstoku"], ["bydgoszcz", "w Bydgoszczy"], ["gdansk", "w Gdańsku"], ["kielce", "w Kielcach"], ["krakow", "w Krakowie"], ["poznan", "w Poznaniu"], ["szczecin", "w Szczecinie"], ["zielonagora", "w Zielonej Górze"]];
const RIO_PHRASES = ["uchwała kolegium", "rozstrzygnięcie nadzorcze", "wyjaśnienia"];
export const RIO_SEEDS: CrawlSeed[] = [
  ...RIO_CHAMBERS.map(([city, where]) => {
    const host = `bip.${city}.rio.gov.pl`;
    const search = (phrase: string, page: number) => `https://${host}/wyszukiwanie?searchPhrase=${encodeURIComponent(phrase)}&size=50&page=${page}&sortBy=0&lang=PL`;
    // Each phrase to its last page: 20 pages cut Bydgoszcz (96) and Warszawa (27) (counted 2026-12-24).
    const pages = RIO_PHRASES.map((phrase) => search(phrase, 0));
    return {
      id: `rio-${city}`,
      body: `Regionalna Izba Obrachunkowa ${where}`,
      start: pages[0]!,
      starts: pages.slice(1),
      pageLimit: 1500,
      listing: null,
      paged: { link: /\/artykuly\/\d+-/u, full: 40 },
      item: /\/kategorie\/\d+-[^/]+\/artykuly\/\d+-[^/?]*(?:uchwal|rozstrzygn|wyjasn|stanowisk)[^/]*$/u,
      attachment: /\/api\/attachments\/[\da-f-]+$/u,
      itemHosts: [`bip-api.${city}.rio.gov.pl`]
    };
  }),
  ...RIO_CITY_SEEDS,
  { id: "krrio-stanowiska", body: "Krajowa Rada Regionalnych Izb Obrachunkowych", start: "https://rio.gov.pl/181/stanowiska-krrio.html", listing: /rio\.gov\.pl\/\d+\/[^/]*(?:stanowisk|uchwal)[^/]*\.html$/u, item: /\.(?:pdf|docx)$/iu },
  { id: "krrio-uchwaly", body: "Krajowa Rada Regionalnych Izb Obrachunkowych", start: "https://rio.gov.pl/180/uchwaly-krrio.html", listing: /rio\.gov\.pl\/\d+\/[^/]*(?:stanowisk|uchwal)[^/]*\.html$/u, item: /\.(?:pdf|docx)$/iu }
];
export const rioAdapter = seededAdapter("RIO", "RIO — uchwały kolegiów, rozstrzygnięcia nadzorcze i stanowiska KR RIO", RIO_SEEDS);

// KRRiT (gov.pl/web/krrit): decisions of the Chairman (kary dla nadawców) and positions; the
// sections are found from the start page by their names, the decisions are gov.pl attachments.
export const KRRIT_SEEDS: CrawlSeed[] = [
  { id: "krrit", body: "Przewodniczący Krajowej Rady Radiofonii i Telewizji", start: "https://www.gov.pl/web/krrit", listing: /\/web\/krrit\/[^?#]*(?:decyzj|ukaran|kar[ay]|stanowisk|uchwal|rozstrzygni)[^?#]*(?:\?page=\d+)?$/u, item: /\/attachment\/[0-9a-f-]{36}$/u, pageLimit: 600 }
];
export const krritAdapter = seededAdapter("KRRIT", "KRRiT — decyzje Przewodniczącego (kary) i stanowiska", KRRIT_SEEDS);

// KNF: the site search (knf.gov.pl/wyniki_wyszukiwania) returns its documents as JSON inside the
// page: yearly lists of penalties imposed by KNF, positions (stanowiska) of KNF and UKNF.
const KNF_QUERIES = ["Wykaz kar nałożonych przez KNF", "stanowisko UKNF", "stanowisko KNF", "komunikat KNF w sprawie"];
// The search covers the last year unless asked otherwise (its defaultSearchRange is "lastYearRange":
// "stanowisko UKNF" gave 167 hits instead of 490, live check 2026-12-08): the full range is asked for.
export const knfSearchUrl = (query: string, page: number) =>
  `https://www.knf.gov.pl/wyniki_wyszukiwania?searchText=${encodeURIComponent(query)}&searchRange=allRange&perPage=50&page=${page}`;
type KnfState = { query: number; page: number; rounds: number; lastRoundAt: string | null; /** The place within the page, for the description only. */ pages?: number; files?: number; file?: number };
export const knfAdapter: SyncAdapter = {
  source: "KNF",
  label: "KNF — wykazy kar i stanowiska KNF/UKNF",
  progress: (db) => {
    const state = db.state<KnfState>("KNF");
    if (!state) return "nie rozpoczęto";
    const head = state.rounds ? `pełny przegląd zakończony ${state.lastRoundAt?.slice(0, 10)}; ` : "";
    if (state.rounds && state.query === 0 && state.page === 1) return `${head}następny przegląd zacznie się od początku`;
    return `${head}zapytanie ${state.query + 1} z ${KNF_QUERIES.length}, strona ${state.page}${state.pages ? ` z ${state.pages}` : ""}${state.files ? `, dokument ${state.file ?? 0} z ${state.files}` : ""}`;
  },
  async run(ctx) {
    let state = ctx.db.state<KnfState>("KNF") ?? { query: 0, page: 1, rounds: 0, lastRoundAt: null };
    while (ctx.open) {
      const html = (await ctx.html(knfSearchUrl(KNF_QUERIES[state.query]!, state.page))) ?? "";
      const flat = html.replace(/\\"/gu, '"').replace(/\\\\/gu, "\\");
      const files = new Map<string, string>();
      for (const match of flat.matchAll(/"title":"([^"]{3,400})","href":"(https?:\/\/(?:www\.)?knf\.gov\.pl\/knf\/pl\/komponenty\/img\/[^"]+\.pdf)"/gu)) files.set(match[2]!, match[1]!);
      // The search's total is on every page of it: without it the page is no answer, and the round would end as complete.
      const found = /"totalCount":(\d+)/u.exec(flat)?.[1];
      if (found === undefined) throw new Error("KNF_PAGE_UNKNOWN: strona wyszukiwarki KNF bez liczby wyników — miejsce zachowane");
      const total = Number(found);
      // A page holds 50 documents of some seconds each: "strona 1" alone looked like a standstill (user 2026-12-29).
      const at = { ...state, pages: Math.max(1, Math.ceil(total / 50)), files: files.size };
      let file = 0;
      for (const [url, title] of files) {
        if (!ctx.open) break;
        ctx.db.saveState("KNF", { ...at, file: ++file });
        // A yearly list of penalties keeps its title while the file name changes with each update.
        const year = /Wykaz kar nałożonych przez KNF w (\d{4})/u.exec(title)?.[1];
        const sourceId = year ? `kary-${year}` : url;
        if (!year && ctx.db.has("KNF", sourceId)) continue;
        if (year && ctx.db.state<string>(`KNF:kary:${year}`) === url) continue;
        const text = await textOrRetry(ctx, "KNF", url, () => documentText(ctx, url));
        ctx.store(
          {
            source: "KNF", sourceId, court: "Komisja Nadzoru Finansowego", courtType: "AUTHORITY", division: null,
            signatures: [title.replace(/\s*\(plik PDF\)\s*$/u, "").slice(0, 120)], date: year ? null : rulingDate((text ?? "").slice(0, 2000)) ?? numericDate(title),
            kind: year ? "wykaz kar" : "stanowisko", judges: [], keywords: [], legalBases: [], summary: title, url, modified: null
          },
          text
        );
        if (year) ctx.db.saveState(`KNF:kary:${year}`, url);
      }
      if (!ctx.open) break;
      if (state.page * 50 < total) state = { ...state, page: state.page + 1 };
      else if (state.query + 1 < KNF_QUERIES.length) state = { ...state, query: state.query + 1, page: 1 };
      else {
        ctx.db.saveState("KNF", { query: 0, page: 1, rounds: state.rounds + 1, lastRoundAt: ctx.now().toISOString() });
        return;
      }
      ctx.db.saveState("KNF", state);
    }
    ctx.db.saveState("KNF", state);
  }
};

// Rzecznik Finansowy (rf.gov.pl): positions and opinions behind Imperva's check, read on the
// session the user opened in the application's window (as RPO).
export const RF_HOST = "rf.gov.pl";
// The lists moved (user 2026-12-02: the old address opened a 404 page in the window).
// The current "istotne poglądy" page is one article with examples, not a register (user 2026-12-02):
// the opinions themselves are in the archive below; RF's motions to the Supreme Court are added.
export const RF_LISTS = [
  "https://rf.gov.pl/dla-klientow/istotne-poglady-2/istotne-poglady/",
  "https://rf.gov.pl/edukacja/baza-wiedzy/analizy-i-raporty/",
  "https://rf.gov.pl/dla-klientow/wnioski-o-uchwale-sadu-najwyzszego/"
];
// The archive (archiwum.rf.gov.pl) is not behind the check: its opinions, analyses and positions
// (PDF) are read without the user's window, before the current site.
export const RF_ARCHIVE_SEEDS: CrawlSeed[] = [
  { id: "rf-archiwum-poglady", body: "Rzecznik Finansowy", start: "https://archiwum.rf.gov.pl/istotne-poglady/przykladowe-istotne-poglady/", listing: null, item: /archiwum\.rf\.gov\.pl\/wp-content\/uploads\/.+\.pdf$/iu, kind: "istotny pogląd" },
  { id: "rf-archiwum-analizy", body: "Rzecznik Finansowy", start: "https://archiwum.rf.gov.pl/baza-wiedzy/analizy-i-raporty/", listing: null, item: /archiwum\.rf\.gov\.pl\/wp-content\/uploads\/.+\.pdf$/iu, kind: "stanowisko lub analiza" }
];
export const RF_WAITING = "czeka na weryfikację strony Rzecznika Finansowego: przeglądarka bez okna jej nie przeszła, więc otwarto okno przeglądarki (Edge/Chrome); po przejściu weryfikacji okno zamknie się samo, a pobieranie wznowi się samo (ponowienie co 5 minut)";
export const rfAdapter: SyncAdapter = {
  source: "RF",
  label: "Rzecznik Finansowy — stanowiska i istotne poglądy",
  progress: (db) => {
    const waiting = db.state<{ at: string }>("RF:waiting");
    const state = db.state<{ completedAt: string | null }>("RF");
    const base = state?.completedAt ? `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych` : state ? "pełne pobieranie w toku" : "nie rozpoczęto";
    return waiting ? `${base}; ${RF_WAITING}` : base;
  },
  async run(ctx) {
    if (!ctx.db.state<{ at: string }>("RF:archive")) {
      for (const seed of RF_ARCHIVE_SEEDS) if (!(await crawlSeed(ctx, seed, "RF"))) return;
      ctx.db.saveState("RF:archive", { at: ctx.now().toISOString() });
    }
    const session = lawSourceSessionHeaders(RF_HOST) ?? {};
    const wait = () => {
      ctx.waiting = RF_WAITING;
      ctx.db.saveState("RF:waiting", { at: ctx.now().toISOString() });
    };
    try {
      const queue = [...RF_LISTS];
      const seen = new Set(queue);
      while (queue.length && ctx.open && seen.size < 400) {
        const page = queue.shift()!;
        const html = (await ctx.html(page, { headers: session })) ?? "";
        if (isImpervaPage(html)) return wait();
        for (const match of html.matchAll(/<a\b[^>]*href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/giu)) {
          let url: string;
          try {
            url = new URL(match[1]!.replace(/&amp;/gu, "&"), page).toString();
          } catch {
            continue;
          }
          if (new URL(url).host !== RF_HOST) continue;
          if (/\/(?:istotne-poglady|analizy-i-raporty)[^?#]*\/page\/\d+\/?$/u.test(url) && !seen.has(url)) {
            seen.add(url);
            queue.push(url);
            continue;
          }
          if (!/\.(?:pdf|docx)$/iu.test(url) && !/\/(?:istotne-poglady|analizy-i-raporty)\/[^/?#]+\/?$/u.test(url)) continue;
          if (RF_LISTS.includes(url) || ctx.db.has("RF", url)) continue;
          const label = squeeze(plainText(match[2]!));
          const response = await ctx.get(url, { headers: session });
          if (!response) continue;
          const bytes = new Uint8Array(await response.arrayBuffer());
          let text: string | null;
          if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) text = await textOrRetry(ctx, "RF", url, () => pdfText(ctx, bytes, { maxPages: LONG_SCAN_MAX_PAGES, again: false }));
          else {
            const body = new TextDecoder("utf-8").decode(bytes);
            if (isImpervaPage(body)) return wait();
            text = pageContentText(body);
          }
          ctx.store(
            {
              source: "RF", sourceId: url, court: "Rzecznik Finansowy", courtType: "AUTHORITY", division: null,
              signatures: [authoritySignature(label, (text ?? "").slice(0, 1500)) ?? (label || url.split("/").filter(Boolean).pop() || url).slice(0, 120)],
              date: rulingDate((text ?? "").slice(0, 2000)) ?? numericDate(label), kind: "stanowisko", judges: [], keywords: [], legalBases: [], summary: label || null, url, modified: null
            },
            text
          );
        }
      }
      ctx.db.saveState("RF", { completedAt: ctx.now().toISOString() });
      ctx.db.saveState("RF:waiting", null);
    } catch (error) {
      if (/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) return wait();
      throw error;
    }
  }
};

// ── UOKiK: the register of unfair clauses (rejestr.uokik.gov.pl) and the President's decisions ──
// Both behind a check (2026-12-08). The register (its CSV export below; else list index.php?page=N,
// 746 pages, and one clause per wyszukiwanie.php?details=<id>, ids 1..7477) answers the server's Node requests with a JavaScript
// check ("One moment, please... Please wait while your request is being verified"; curl passed). The
// decisions (decyzje.uokik.gov.pl, a Lotus Domino base, documents at dec_prez.nsf/<view>/<UNID>?OpenDocument)
// sit behind F5 BIG-IP ASM: its "Request Rejected" page, also to a headless Chromium from abroad. Both
// are read as RPO and RF: the system browser passes the check headless, else a window for the user
// (eli/checked-source-fetcher.ts); each part waits on its own while the other goes on.
export const UOKIK_REGISTER_HOST = "rejestr.uokik.gov.pl";
export const UOKIK_REGISTER = `https://${UOKIK_REGISTER_HOST}`;
export const UOKIK_DECISIONS_HOST = "decyzje.uokik.gov.pl";
export const UOKIK_DECISIONS = `https://${UOKIK_DECISIONS_HOST}/bp/dec_prez.nsf`;
export const UOKIK_WAITING = "czeka na weryfikację serwisu UOKiK ({part}): przeglądarka bez okna jej nie przeszła, więc otwarto okno przeglądarki (Edge/Chrome); po przejściu weryfikacji okno zamknie się samo, a pobieranie wznowi się samo (ponowienie co 5 minut)";
const uokikWaiting = (parts: string[]) => UOKIK_WAITING.replace("{part}", parts.join(", "));
// Listing pages of the decisions walked in one full pass (the views and their "next" pages).
const UOKIK_LISTING_CAP = 4000;

/** F5 BIG-IP ASM's own page: the rejection, or its bot-defence script page without one link. */
export const isF5RejectPage = (html: string) =>
  /<title>\s*Request Rejected\s*<\/title>|The requested URL was rejected\. Please consult with your administrator/u.test(html) ||
  (/\/TSPD\/[0-9a-f]{20,}/u.test(html) && !/<a\s[^>]*href=/iu.test(html));

/**
 * The register's JavaScript check, in the language the request asks for ("One moment, please...",
 * "Proszę czekać…"): its spinner page (outer-container, throbber) and its script probing webdriver.
 */
export const isUokikRegisterCheck = (html: string) =>
  isImpervaPage(html) ||
  /<title>\s*(?:One moment, please\.\.\.|Proszę czekać…)\s*<\/title>/u.test(html) ||
  (/id="outer-container"/u.test(html) && /class="throbber"/u.test(html)) ||
  /webdriverCheck/u.test(html.slice(0, 20_000));
const UOKIK_CHECK = "HTTP_403 UOKIK_CHECK";

export type UokikClause = {
  number: string;
  signature: string | null;
  judgmentDate: string | null;
  entryDate: string | null;
  branch: string | null;
  issue: string | null;
  court: string | null;
  status: string | null;
  text: string;
};

/** One clause of the register's details page; null for a page without one (an id never used or removed). */
export function uokikClause(html: string): UokikClause | null {
  const at = html.search(/id="details"/u);
  if (at < 0) return null;
  const block = html.slice(at);
  const number = /Numer postanowienia:\s*(\d+)/u.exec(block)?.[1];
  if (!number) return null;
  const field = (label: string) => {
    const value = new RegExp(`${label}:\\s*([^<]*)`, "u").exec(block)?.[1];
    return value ? squeeze(value) || null : null;
  };
  // The grey column's paragraphs: the court is the one paragraph without a label.
  const small = [...block.matchAll(/<p class="small">([\s\S]*?)<\/p>/gu)].map((match) => squeeze(plainText(match[1]!)));
  const court = small.find((line) => line && !/^(?:Sygnatura akt|Pozwany|Powód|Uzasadnienie|Widnieje|Wykreśl)/u.test(line) && !/:/u.test(line.slice(0, 20))) ?? null;
  const status = small.find((line) => /^(?:Widnieje|Wykreśl|Usunię)/u.test(line)) ?? null;
  const textBlock = /<div class="text">\s*<div class="text">([\s\S]*?)<\/div>/u.exec(block)?.[1] ?? /<div class="text">([\s\S]*?)<\/div>/u.exec(block)?.[1] ?? "";
  const text = squeeze(plainText(textBlock));
  if (!text) return null;
  const date = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/u.test(value) ? value : null);
  return {
    number,
    signature: field("Sygnatura akt"),
    judgmentDate: date(field("Data wyroku")),
    entryDate: date(field("Data wpisu")),
    branch: field("Branża"),
    issue: field("Zagadnienie"),
    court,
    status,
    text
  };
}

/** The highest clause id on the register's newest list page. */
export function uokikRegisterTop(html: string): number | null {
  const ids = [...html.matchAll(/details=(\d+)/gu)].map((match) => Number(match[1]));
  return ids.length ? Math.max(...ids) : null;
}

/** A decision's document id (UNID) in a link of the Domino base; null for a view, a form or a file. */
export function uokikDecisionId(url: string): string | null {
  return /\/bp\/dec_prez\.nsf\/[^/?#]+\/([0-9A-F]{32})(?:[?#]|$)/iu.exec(url)?.[1]?.toUpperCase() ?? null;
}

/** A listing page of the base worth walking: a view and its next pages, never a search, login or file. */
export function uokikListing(url: URL): boolean {
  if (url.host !== UOKIK_DECISIONS_HOST || !url.pathname.startsWith("/bp/dec_prez.nsf")) return false;
  if (uokikDecisionId(url.toString()) || /\$FILE|\/\$|SearchView|\?(?:Login|Logout)|&Collapse|OpenForm|CreateDocument|EditDocument/iu.test(url.pathname + url.search)) return false;
  return true;
}

type UokikDecisionsState = { queue: string[]; seen: string[]; completedAt: string | null; passAt: string | null; read?: number; at?: string; via?: "browser" | "direct" };
// One run reads the decisions for at most this long, then the next run goes on from the saved page
// (user 2026-12-09: the first run stayed on "1 stron wykazów" with no sign of what it was doing).
export const UOKIK_DECISIONS_RUN_MS = 20 * 60_000;

// The register's own export of every clause (checked 2026-12-08: 7463 rows, Windows-1250, ";"; the
// SIP Leksio cards cite it). One request instead of 7 000 pages, and it has the "Uwagi" column (the
// appeal's outcome: a clause changed or dismissed on appeal) that the details pages do not show.
export const UOKIK_REGISTER_CSV = `${UOKIK_REGISTER}/csv-archive/uokik-rejestr-klauzul-niedozwolonych-automat.csv`;
const UOKIK_CSV_EVERY_MS = 24 * 60 * 60 * 1000;

/** Rows of a ";" CSV with quoted fields (quotes doubled inside, line breaks inside quotes). */
export function semicolonCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ";") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  row.push(field);
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

/** The clauses of the register's CSV export; null when the file is not that export (then the pages are read). */
export function uokikCsvClauses(bytes: Uint8Array): Array<UokikClause & { remarks: string | null }> | null {
  // The export has come as Windows-1250 and as UTF-8, with and without the byte order mark.
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1250").decode(bytes);
  }
  const rows = semicolonCsv(text);
  const head = rows[0]?.map((value) => value.trim()) ?? [];
  if (head[0] !== "Nr" || !/Sygnatura/u.test(head[2] ?? "") || !/Postanowienie wzorca/u.test(head[6] ?? "") || !/Data dokonania wpisu/u.test(head[7] ?? "")) return null;
  const date = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/u.test(value.trim()) ? value.trim() : null);
  const clean = (value: string | undefined) => squeeze(decodeEntities(value ?? "")) || null;
  return rows.slice(1).flatMap((row) => {
    const number = row[0]?.trim() ?? "";
    const text = clean(row[6]);
    if (!/^\d+$/u.test(number) || !text) return [];
    return [{
      number, signature: clean(row[2]), judgmentDate: date(row[1]), entryDate: date(row[7]), branch: clean(row[9]), issue: null,
      court: clean(row[3]), status: "Widnieje w rejestrze", text, remarks: clean(row[8])
    }];
  });
}

function storeUokikClause(ctx: SyncContext, clause: UokikClause & { remarks?: string | null }, url: string): void {
  // No check for a held clause: the upsert skips an unchanged one, and a remark added after an appeal
  // (the "Uwagi" column) replaces the card on the next daily read.
  const signatures = [`RKN ${clause.number}`, ...(clause.signature ? [clause.signature] : [])];
  ctx.store(
    {
      source: "UOKIK", sourceId: `RKN:${clause.number}`, court: "UOKiK — rejestr klauzul niedozwolonych", courtType: "AUTHORITY", division: clause.court,
      // The entry's date, not the judgment's: the judgment itself, held from the courts' portal under
      // the same signature and date, would make every clause of it a duplicate.
      signatures, date: clause.entryDate ?? clause.judgmentDate, kind: "klauzula niedozwolona",
      judges: [], keywords: [clause.branch, clause.issue, clause.status, clause.remarks ? "zmiana w II instancji lub kasacji (uwagi)" : null].filter((value): value is string => Boolean(value)), legalBases: ["art. 479(43) KPC", "art. 385(1) KC"],
      summary: `Postanowienie nr ${clause.number}${clause.signature ? `, ${clause.signature}` : ""}${clause.judgmentDate ? ` z ${clause.judgmentDate}` : ""}${clause.branch ? ` (${clause.branch})` : ""}: ${clause.text.slice(0, 300)}`,
      url, modified: null
    },
    [
      clause.text,
      `Sygnatura akt: ${clause.signature ?? "brak"}; data wyroku: ${clause.judgmentDate ?? "brak"}; data wpisu: ${clause.entryDate ?? "brak"}`,
      clause.court ? `Sąd: ${clause.court}` : "",
      clause.issue ? `Zagadnienie: ${clause.issue}` : "",
      // The appeal's or cassation's outcome: whether the clause still stands as entered.
      clause.remarks ? `Uwagi (wpisy dodatkowe rejestru): ${clause.remarks}` : "",
      clause.status ?? ""
    ].filter(Boolean).join("\n")
  );
}

type UokikCsvState = { at: string; clauses: number };

/** Returns false when the register asked for its browser check (the run waits for it). */
async function uokikRegister(ctx: SyncContext): Promise<boolean> {
  const session = lawSourceSessionHeaders(UOKIK_REGISTER_HOST) ?? {};
  const read = async (url: string) => {
    const html = await ctx.html(url, { headers: session });
    if (html && isUokikRegisterCheck(html)) throw new Error(UOKIK_CHECK);
    return html;
  };
  try {
    const csv = ctx.db.state<UokikCsvState>("UOKIK:CSV");
    if (csv && ctx.now().getTime() - Date.parse(csv.at) < UOKIK_CSV_EVERY_MS) return true;
    if (!ctx.open) return true;
    const response = await ctx.get(UOKIK_REGISTER_CSV, { headers: session });
    const bytes = response ? new Uint8Array(await response.arrayBuffer()) : null;
    const clauses = bytes ? uokikCsvClauses(bytes) : null;
    if (bytes && !clauses && isUokikRegisterCheck(new TextDecoder("utf-8").decode(bytes.slice(0, 20_000)))) throw new Error(UOKIK_CHECK);
    if (clauses?.length) {
      for (const clause of clauses) storeUokikClause(ctx, clause, `${UOKIK_REGISTER_CSV}#postanowienie-${clause.number}`);
      ctx.db.saveState("UOKIK:CSV", { at: ctx.now().toISOString(), clauses: clauses.length });
      return true;
    }
    // No export (moved, another format): the details pages, newest first.
    await newestFirstSequence(ctx, "UOKIK:RKN", async () => uokikRegisterTop((await read(`${UOKIK_REGISTER}/index.php?page=1&view=`)) ?? ""), (id) => uokikClauseItem(ctx, id, read), 10);
    return true;
  } catch (error) {
    if (/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) return false;
    throw error;
  }
}

async function uokikClauseItem(ctx: SyncContext, id: number, read: (url: string) => Promise<string | null>): Promise<boolean> {
  const url = `${UOKIK_REGISTER}/wyszukiwanie.php?details=${id}`;
  const html = await read(url);
  const clause = html ? uokikClause(html) : null;
  if (!clause) return false;
  storeUokikClause(ctx, clause, url);
  return true;
}

/** Returns false when the base asked for its browser check (the run waits for it). */
async function uokikDecisions(ctx: SyncContext): Promise<boolean> {
  const start = `${UOKIK_DECISIONS}/`;
  let state = ctx.db.state<UokikDecisionsState>("UOKIK:DEC") ?? { queue: [start], seen: [start], completedAt: null, passAt: null };
  if (!state.queue.length) state = { ...state, queue: [start], seen: [start], passAt: null };
  const seen = new Set(state.seen);
  const started = Date.now();
  const save = () => {
    const via = ctx.route ? (ctx.route.browser > 0 ? "browser" : "direct") : state.via;
    ctx.db.saveState("UOKIK:DEC", { ...state, seen: [...seen], at: ctx.now().toISOString(), ...(via ? { via } : {}) });
  };
  const session = lawSourceSessionHeaders(UOKIK_DECISIONS_HOST) ?? {};
  try {
    while (ctx.open && state.queue.length) {
      const page = state.queue[0]!;
      const html = (await ctx.html(page, { headers: session })) ?? "";
      if (isF5RejectPage(html)) {
        save();
        return false;
      }
      const queue = state.queue.slice(1);
      for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>|<i?frame\b[^>]*src="([^"]+)"/giu)) {
        let url: URL;
        try {
          url = new URL((match[1] ?? match[3])!.replace(/&amp;/gu, "&"), page);
        } catch {
          continue;
        }
        url.hash = "";
        const unid = uokikDecisionId(url.toString());
        if (unid) {
          if (!ctx.open) break;
          if (ctx.db.has("UOKIK", `DEC:${unid}`)) continue;
          if (!(await uokikDecision(ctx, unid, url.toString(), squeeze(plainText(match[2] ?? "")), session))) {
            save();
            return false;
          }
          state = { ...state, read: (state.read ?? 0) + 1 };
          if ((state.read ?? 0) % 10 === 0) save();
          // The time of this run is up: the page is read again next run (the decisions held are skipped).
          if (Date.now() - started > UOKIK_DECISIONS_RUN_MS) {
            save();
            return true;
          }
          continue;
        }
        const key = url.toString();
        if (uokikListing(url) && !seen.has(key) && seen.size < UOKIK_LISTING_CAP) {
          seen.add(key);
          queue.push(key);
        }
      }
      if (!ctx.open) break;
      state = { ...state, queue };
      save();
    }
    // A pass that found no decision at all is no complete base: "pobrane w całości" stood over 0
    // decisions (user 2026-12-29).
    if (!state.queue.length && !ctx.db.countPrefix("UOKIK", "DEC:")) state = { ...state, completedAt: null, passAt: null };
    else if (!state.queue.length) state = { ...state, completedAt: state.completedAt ?? ctx.now().toISOString(), passAt: ctx.now().toISOString() };
    save();
    return true;
  } catch (error) {
    save();
    if (/HTTP_40[13]/u.test(error instanceof Error ? error.message : String(error))) return false;
    throw error;
  }
}

/** One decision: its page's text, and the text of its attached files (PDF, DOCX) when it has any. */
async function uokikDecision(ctx: SyncContext, unid: string, url: string, label: string, session: Record<string, string>): Promise<boolean> {
  const html = await ctx.html(url, { headers: session });
  if (html === null) return true;
  if (isF5RejectPage(html)) return false;
  const body = html.replace(/<(?:script|style|nav|header|footer)\b[\s\S]*?<\/(?:script|style|nav|header|footer)>/giu, "");
  const parts = [squeeze(plainText(body))];
  const files = [...new Set([...body.matchAll(/href="([^"]*\/\$FILE\/[^"]+\.(?:pdf|docx))"/giu)].map((match) => new URL(match[1]!.replace(/&amp;/gu, "&"), url).toString()))];
  for (const file of files.slice(0, 3)) {
    if (!ctx.open) break;
    const response = await ctx.get(file, { headers: session });
    if (!response) continue;
    const bytes = new Uint8Array(await response.arrayBuffer());
    // A file read through the browser comes as text and may be broken: the decision keeps its page's text.
    try {
      if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) parts.push(await pdfText(ctx, bytes, { maxPages: LONG_SCAN_MAX_PAGES, again: false }).catch(unlessDeferred));
      else if (bytes[0] === 0x50 && bytes[1] === 0x4b) parts.push(docxText(bytes));
    } catch (error) {
      unlessDeferred(error);
      continue;
    }
    if (isF5RejectPage(new TextDecoder("utf-8").decode(bytes.slice(0, 4096)))) return false;
  }
  const text = parts.filter(Boolean).join("\n\n");
  const title = squeeze(plainText(/<title>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? "")) || label;
  const head = `${title}\n${label}\n${text.slice(0, 3000)}`;
  ctx.store(
    {
      source: "UOKIK", sourceId: `DEC:${unid}`, court: "Prezes Urzędu Ochrony Konkurencji i Konsumentów", courtType: "AUTHORITY", division: null,
      signatures: [authoritySignature(title, label, text.slice(0, 3000)) ?? (title || unid).slice(0, 120)],
      date: rulingDate(head) ?? letterDate(head) ?? numericDate(head), kind: /postanowieni/iu.test(title) ? "postanowienie" : "decyzja",
      judges: [], keywords: [], legalBases: [], summary: label && label !== title ? `${title} — ${label}`.slice(0, 400) : title.slice(0, 400) || null, url, modified: null
    },
    text
  );
  return true;
}

export const uokikAdapter: SyncAdapter = {
  source: "UOKIK",
  label: "UOKiK — rejestr klauzul niedozwolonych i decyzje Prezesa UOKiK",
  progress: (db) => {
    const csv = db.state<UokikCsvState>("UOKIK:CSV");
    const register = `rejestr klauzul: ${csv ? `z eksportu CSV rejestru (${csv.clauses} postanowień, ${csv.at.slice(0, 10)}); odświeżanie raz na dobę` : newestFirstProgress(db.state<NumberState | NewestFirstState>("UOKIK:RKN"))}`;
    const state = db.state<UokikDecisionsState>("UOKIK:DEC");
    const last = state?.at ? `; ostatnia odpowiedź ${state.at.slice(0, 16).replace("T", " ")} UTC${state.via === "browser" ? ", przez przeglądarkę" : state.via === "direct" ? ", bezpośrednio" : ""}` : "";
    const decisions = `decyzje: ${state && !state.queue.length && !db.countPrefix("UOKIK", "DEC:") ? "0 — wykaz odczytano, ale nie było w nim żadnej decyzji (kolejna próba przy następnym przebiegu)" : state?.completedAt ? `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych` : state ? `pełne pobieranie w toku (${state.seen.length} stron wykazów, ${state.read ?? 0} decyzji odczytanych${last})` : "nie rozpoczęto"}`;
    const waiting = db.state<{ at: string; parts?: string[] }>("UOKIK:waiting");
    return `${register}; ${decisions}${skippedProgress(db, "UOKIK:RKN")}${waiting ? `; ${uokikWaiting(waiting.parts ?? ["baza decyzji"])}` : ""}`;
  },
  async run(ctx) {
    // The register first, every run: its CSV export is one request and passes no check, so the clauses
    // are in before the decisions' base, behind F5, waits for its window or reads page by page through
    // the browser (user 2026-12-09: "dokumentów: 0", the register "nie rozpoczęto" while the decisions'
    // first run went on). Only while the register is read page by page (no export) do the parts take turns.
    const paged = !ctx.db.state("UOKIK:CSV") && Boolean(ctx.db.state("UOKIK:RKN"));
    const decisionsFirst = paged && (ctx.db.state<{ decisionsFirst: boolean }>("UOKIK:turn")?.decisionsFirst ?? true);
    if (paged) ctx.db.saveState("UOKIK:turn", { decisionsFirst: !decisionsFirst });
    let decisions = true;
    if (decisionsFirst) decisions = await uokikDecisions(ctx);
    const register = await uokikRegister(ctx);
    if (!decisionsFirst) decisions = await uokikDecisions(ctx);
    const parts = [...(register ? [] : ["rejestr klauzul niedozwolonych"]), ...(decisions ? [] : ["baza decyzji"])];
    if (!parts.length) ctx.db.saveState("UOKIK:waiting", null);
    else {
      ctx.db.saveState("UOKIK:waiting", { at: ctx.now().toISOString(), parts });
      ctx.waiting = uokikWaiting(parts);
    }
  }
};

// ── Dzienniki urzędowe 16 województw (prawo miejscowe, rozstrzygnięcia nadzorcze) ──
// Each voivodeship runs its own e-Dziennik with an ELI-compatible API at /api/eli (hosts and the
// API's traps after the MIT-licensed jamarpl21/prawo-pl-eli, references/api.md of its
// prawo-pl-edzienniki skill, read 2026-12-02): no search endpoint and server filters ignored, so the
// year is read page by page; never limit=100000 (a stale copy of the list); some hosts answer in
// PascalCase; an unknown publisher answers 200 with a default object; the HTML text is usually only
// the first page, the PDF is the text. edziennik.mazowieckie.pl drops requests without
// Accept-Language and with a URL in the User-Agent (ours has neither).
export const VOIVODESHIP_JOURNALS: Array<[code: string, name: string, host: string]> = [
  ["DS", "dolnośląskie", "edzienniki.duw.pl"], ["KP", "kujawsko-pomorskie", "edzienniki.bydgoszcz.uw.gov.pl"],
  ["LB", "lubelskie", "edziennik.lublin.uw.gov.pl"], ["LS", "lubuskie", "dzienniki.luw.pl"],
  ["LD", "łódzkie", "dziennik.lodzkie.eu"], ["MP", "małopolskie", "edziennik.malopolska.uw.gov.pl"],
  ["MZ", "mazowieckie", "edziennik.mazowieckie.pl"], ["OP", "opolskie", "duwo.opole.uw.gov.pl"],
  ["PK", "podkarpackie", "edziennik.rzeszow.uw.gov.pl"], ["PL", "podlaskie", "edziennik.bialystok.uw.gov.pl"],
  ["PM", "pomorskie", "edziennik.gdansk.uw.gov.pl"], ["SL", "śląskie", "dzienniki.slask.eu"],
  ["SK", "świętokrzyskie", "edziennik.kielce.uw.gov.pl"], ["WM", "warmińsko-mazurskie", "edzienniki.olsztyn.uw.gov.pl"],
  ["WP", "wielkopolskie", "edziennik.poznan.uw.gov.pl"], ["ZP", "zachodniopomorskie", "e-dziennik.szczecin.uw.gov.pl"]
];
const DZU_FIRST_YEAR = 2009;
const DZU_PAGE = 500;
// Read with their text (PDF): what decides on a local act's validity. Other acts are held by their
// card (title, type, status, address) and the text link; the chat reads the PDF when it needs it.
const DZU_WITH_TEXT = /rozstrzygni|wyrok|orzeczenie/iu;

type DzuItem = { pos: number; type: string; title: string; status: string; promulgation: string; announcementDate: string };
type DzuState = { year: number; woj: number; offset: number; completedAt: string | null; missed?: string[] };

export function dzuItems(body: unknown): { items: DzuItem[]; total: number } {
  const lower = (value: unknown): Record<string, unknown> =>
    Object.fromEntries(Object.entries((value ?? {}) as Record<string, unknown>).map(([key, item]) => [key.toLowerCase(), item]));
  const page = lower(body);
  const items = (Array.isArray(page.items) ? page.items : []).map((raw) => {
    const item = lower(raw);
    return {
      pos: Number(item.pos), type: String(item.type ?? ""), title: squeeze(String(item.title ?? "")), status: String(item.status ?? ""),
      promulgation: String(item.promulgation ?? ""), announcementDate: String(item.announcementdate ?? "")
    };
  }).filter((item) => Number.isInteger(item.pos) && item.pos > 0 && item.title);
  return { items, total: Number(page.totalcount ?? items.length) };
}

function dzuProgress(state: DzuState | null): string {
  if (!state) return "nie rozpoczęto (od bieżącego roku wstecz, 16 dzienników)";
  const where = `rok ${state.year}, ${VOIVODESHIP_JOURNALS[state.woj]?.[1] ?? ""}`;
  const missed = state.missed?.length ? `; do ponowienia ${state.missed.length} (dziennik bez odpowiedzi)` : "";
  return (state.completedAt ? `pobrane w całości (${state.completedAt.slice(0, 10)}); dociąganie nowych: ${where}` : `pełne pobieranie: ${where}, pozycja ${state.offset}`) + missed;
}

const dzuId = (woj: number, year: number, item: DzuItem): string => `${VOIVODESHIP_JOURNALS[woj]![0]}/${year}/${item.pos}`;

/** One page of a journal's year. */
async function dzuPage(ctx: SyncContext, woj: number, year: number, offset: number, limit = DZU_PAGE): Promise<{ items: DzuItem[]; total: number }> {
  const [code, , host] = VOIVODESHIP_JOURNALS[woj]!;
  const reply = await ctx.get(`https://${host}/api/eli/acts/POL_WOJ_${code}/${year}?limit=${limit}&offset=${offset}`, { headers: { accept: "application/json" } });
  return reply ? dzuItems(await reply.json()) : { items: [], total: 0 };
}

async function dzuAct(ctx: SyncContext, woj: number, year: number, item: DzuItem): Promise<void> {
  const [code, name, host] = VOIVODESHIP_JOURNALS[woj]!;
  const base = `https://${host}/api/eli/acts/POL_WOJ_${code}/${year}/${item.pos}`;
  const text = DZU_WITH_TEXT.test(item.type) ? await textOrRetry(ctx, "DZU", dzuId(woj, year, item), () => documentText(ctx, `${base}/text.pdf`)) : null;
  ctx.store(
    {
      source: "DZU", sourceId: dzuId(woj, year, item), court: `Dziennik Urzędowy Województwa (${name})`, courtType: "LOCAL_LAW", division: item.type || null,
      signatures: [`Dz. Urz. Woj. ${name} z ${year} r. poz. ${item.pos}`], date: (item.promulgation || item.announcementDate).slice(0, 10) || null,
      kind: item.type.toLocaleLowerCase("pl") || "akt prawa miejscowego", judges: [], keywords: item.status ? [item.status] : [], legalBases: [],
      summary: item.title, url: `${base}/text.pdf`, modified: null
    },
    text ?? `${item.title}${item.status ? ` (status: ${item.status})` : ""}`
  );
}

/** Acts held by their title alone though their kind has a text: asked for once more, a part a run. */
type DzuTexts = { after: string; finishedAt: string | null; checked: number; filled: number };
const DZU_TEXTS_A_RUN = 200;
async function dzuTexts(ctx: SyncContext): Promise<void> {
  let state = ctx.db.state<DzuTexts>("DZU:TEXTS") ?? { after: "DZU:", finishedAt: null, checked: 0, filled: 0 };
  for (let asked = 0; !state.finishedAt && ctx.open && asked < DZU_TEXTS_A_RUN; ) {
    const { cards, last } = ctx.db.titleOnly("DZU", state.after, 2_000);
    for (const card of cards) {
      if (!ctx.open || asked >= DZU_TEXTS_A_RUN) return;
      const id = `DZU:${card.sourceId}`;
      if (card.url && DZU_WITH_TEXT.test(card.kind ?? "")) {
        asked += 1;
        const text = await textOrRetry(ctx, "DZU", card.sourceId, () => documentText(ctx, card.url!));
        const { id: _id, fetchedAt: _fetchedAt, textSha256: _sha, ...rest } = card;
        if (text && ctx.store(rest, text)) state = { ...state, filled: state.filled + 1 };
        state = { ...state, checked: state.checked + 1 };
      }
      state = { ...state, after: id };
      ctx.db.saveState("DZU:TEXTS", state);
    }
    state = last ? { ...state, after: last } : { ...state, finishedAt: ctx.now().toISOString() };
    ctx.db.saveState("DZU:TEXTS", state);
    ctx.lastActivity = Date.now();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function dzuTextsProgress(db: CaseLawDatabase): string {
  const state = db.state<DzuTexts>("DZU:TEXTS");
  return state?.checked ? `; akty bez treści: sprawdzono ${state.checked}, uzupełniono ${state.filled}` : "";
}

export const dzuAdapter: SyncAdapter = {
  source: "DZU",
  label: "Dzienniki urzędowe województw — prawo miejscowe i rozstrzygnięcia nadzorcze",
  progress: (db) => dzuProgress(db.state<DzuState>("DZU")) + dzuTextsProgress(db),
  async run(ctx) {
    await dzuTexts(ctx);
    const thisYear = Number(ctx.today().slice(0, 4));
    let state = ctx.db.state<DzuState>("DZU") ?? { year: thisYear, woj: 0, offset: 0, completedAt: null };
    const save = () => ctx.db.saveState("DZU", state);
    // A new year starts the current one again (the full pass walks the years down).
    if (state.completedAt && state.year < thisYear && state.woj === 0 && state.offset === 0) state = { ...state, year: thisYear };
    // A journal that did not answer in this run is not asked again in it: each try costs up to three
    // waits of 90 s (2026-12-03: edzienniki.duw.pl held the whole run).
    const down = new Set<string>();
    // One page of a journal's year; null when the journal did not answer (TLS, WAF, timeout, 5xx).
    const readPage = async (woj: number, year: number, offset: number): Promise<{ items: DzuItem[]; total: number } | null> => {
      const host = VOIVODESHIP_JOURNALS[woj]![2];
      if (down.has(host)) return null;
      try {
        return await dzuPage(ctx, woj, year, offset);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // A year the journal refuses (HTTP_400, Lublin 2009, user 2026-12-23) ended every run at the
        // list of years to ask again, before the walk: it is left for later, the journal is still read.
        if (/HTTP_4(?!0[13]|29)\d\d/u.test(message)) return null;
        if (!transientNetworkError(error) && !/HTTP_5\d\d/u.test(message)) throw error;
        down.add(host);
        return null;
      }
    };
    // The page's acts not yet held; the number stored.
    const storeItems = async (woj: number, year: number, items: DzuItem[]): Promise<number> => {
      let fresh = 0;
      for (const item of items) {
        if (!ctx.open) break;
        if (ctx.db.has("DZU", dzuId(woj, year, item))) continue;
        fresh += 1;
        await dzuAct(ctx, woj, year, item);
      }
      return fresh;
    };
    // A journal's year missed while the journal was down is read again first, in a later run; before,
    // the walk went on and the year was never read (the catch-up after the full pass reads only the
    // current year).
    for (const key of [...(state.missed ?? [])]) {
      if (!ctx.open) return save();
      const [woj, year] = key.split(":").map(Number) as [number, number];
      let offset = 0;
      let done = true;
      for (;;) {
        const page = await readPage(woj, year, offset);
        if (!page) {
          done = false;
          break;
        }
        await storeItems(woj, year, page.items);
        if (!ctx.open) {
          done = false;
          break;
        }
        if (page.items.length === DZU_PAGE && offset + DZU_PAGE < page.total) offset += DZU_PAGE;
        else break;
      }
      if (done) {
        state = { ...state, missed: (state.missed ?? []).filter((item) => item !== key) };
        save();
      }
    }
    while (ctx.open) {
      let page = await readPage(state.woj, state.year, state.offset);
      if (!page) {
        const key = `${state.woj}:${state.year}`;
        state = { ...state, missed: [...new Set([...(state.missed ?? []), key])] };
        page = { items: [], total: 0 };
      }
      const fresh = await storeItems(state.woj, state.year, page.items);
      if (!ctx.open) return save();
      const more = page.items.length === DZU_PAGE && state.offset + DZU_PAGE < page.total;
      // Catching up after the full pass: a page with nothing new ends this journal's year.
      if (more && !(state.completedAt && fresh === 0)) state = { ...state, offset: state.offset + DZU_PAGE };
      else if (state.woj + 1 < VOIVODESHIP_JOURNALS.length) state = { ...state, woj: state.woj + 1, offset: 0 };
      else if (state.completedAt) {
        state = { ...state, woj: 0, offset: 0, year: thisYear };
        save();
        return;
      } else if (state.year > DZU_FIRST_YEAR) state = { ...state, woj: 0, offset: 0, year: state.year - 1 };
      else {
        state = { ...state, year: thisYear, woj: 0, offset: 0, completedAt: ctx.now().toISOString() };
        save();
        return;
      }
      save();
    }
  }
};

// PrawMi (case-law-prawmi.ts): not a base of its own but the second stage of the build of the
// official bases it covers (SN, CBOSA, SP): once the official source is read up to date, the
// rulings of PrawMi's sitemap that no official source holds are stored in the base of their court,
// with origin "prawmi" (SECONDARY_ORIGIN); an official ruling stored later takes their place.
// A ruling handled once (stored, held, or skipped) is not asked again: each sitemap page's
// handled rulings are kept under "PRAWMI:PAGE:<n>" (shared by the bases), the place of each base
// under "PRAWMI:<base>". A full pass reads the sitemap again for new ones.
type PrawmiState = { page: number; pages: number | null; completedAt: string | null; stored?: number; /** The end of the last pass of the map. */ checkedAt?: string; /** Rulings skipped before, asked for again at the start of this pass. */ again?: string[] };
/** The map is read again for new rulings once a day, not in every run (50 pages every 5 minutes while the portal waits for its code). */
const PRAWMI_EVERY_MS = 24 * 3_600_000;
const PRAWMI_MAX_PAGES = 200;
export const PRAWMI_TARGETS: ReadonlySet<CaseLawSource> = new Set<CaseLawSource>(["SN", "CBOSA", "SP"]);

/** PrawMi's own skipped pages, each under the base of its court; the older common list named one ruling at all three (user 2026-12-29). */
function prawmiSkipped(db: CaseLawDatabase, target: CaseLawSource): string {
  const skipped = db.state<SkippedItems>(`PRAWMI:${target}:SKIP`);
  const waiting = legacySkipped(db, target).length;
  return (skipped?.count ? `; w PrawMi pominięto ${skipped.count}${skipped.last.length ? ` (ostatnio ${skipped.last.at(-1)})` : ""}` : "") + (waiting ? `; w PrawMi do ponowienia ${waiting}` : "");
}

/** Of the common list's rulings those of one base; one whose address does not tell its court is SN's to ask. */
const legacySkipped = (db: CaseLawDatabase, target: CaseLawSource): string[] =>
  (db.state<SkippedItems>("PRAWMI:SKIP")?.last ?? []).map(String).filter((slug) => (prawmiSourceOf(slug) ?? "SN") === target);

/** The skipped rulings of a base taken off the lists, to be asked for again; one that fails again is listed again. */
function takePrawmiSkipped(db: CaseLawDatabase, target: CaseLawSource): string[] {
  const legacy = legacySkipped(db, target);
  const common = db.state<SkippedItems>("PRAWMI:SKIP");
  if (common && legacy.length) db.saveState("PRAWMI:SKIP", { count: common.count - legacy.length, last: common.last.filter((slug) => !legacy.includes(String(slug))) });
  const key = `PRAWMI:${target}:SKIP`;
  const own = db.state<SkippedItems>(key);
  if (own) db.saveState(key, own.count > own.last.length ? { count: own.count - own.last.length, last: [] } : null);
  return [...new Set([...legacy, ...(own?.last ?? []).map(String)])];
}

function prawmiProgress(db: CaseLawDatabase, target: CaseLawSource): string {
  const state = db.state<PrawmiState>(`PRAWMI:${target}`);
  const held = db.secondaryCount(target);
  if (!state) return "; uzupełnienie z PrawMi (licencja, źródło wtórne): ruszy po pobraniu źródła oficjalnego albo po zerwaniu z nim połączenia";
  const where = `strona mapy ${state.page}${state.pages ? ` z ${state.pages}` : ""}`;
  // Between two passes the place is page 1, which is no standstill (user 2026-12-29).
  const news = state.page > 1 ? `sprawdzanie nowych: ${where}` : `nowe sprawdzane raz na dobę${state.checkedAt ? `, ostatnio ${new Date(state.checkedAt).toLocaleString("sv-SE").slice(0, 16)}` : ""}`;
  return `; uzupełnienie z PrawMi (licencja, źródło wtórne, ${held} orzeczeń bez kopii oficjalnej): ` +
    (state.completedAt ? `przejrzane w całości (${state.completedAt.slice(0, 10)}); ${news}` : `przeglądanie: ${where}`) + prawmiSkipped(db, target) + reconcileProgress(db, target);
}

/** One ruling of PrawMi stored in the base of its court. */
async function prawmiItem(ctx: SyncContext, slug: string, target: CaseLawSource): Promise<void> {
  const court = prawmiSourceOf(slug);
  await guardedItem(
    ctx,
    `PRAWMI:${court ?? target}`,
    slug,
    async () => {
      const html = await ctx.html(prawmiRulingUrl(slug));
      const ruling = html ? prawmiRuling(html, slug) : null;
      if (ruling) {
        const { text, ...card } = ruling;
        ctx.store({ ...card, source: prawmiCourtSource(card.courtType, court ?? target), sourceId: `prawmi-${slug}`, origin: SECONDARY_ORIGIN }, text);
      }
    },
    undefined
  );
}

/** The pass of PrawMi's sitemap for one base: its rulings, and those whose court the address does not tell. */
async function prawmiPass(ctx: SyncContext, target: CaseLawSource): Promise<void> {
  const cursor = `PRAWMI:${target}`;
  let state = ctx.db.state<PrawmiState>(cursor) ?? { page: 1, pages: null, completedAt: null };
  if (state.page === 1 && state.checkedAt && ctx.now().getTime() - Date.parse(state.checkedAt) < PRAWMI_EVERY_MS) return;
  const finish = (pages: number) => {
    const at = ctx.now().toISOString();
    ctx.db.saveState(cursor, { page: 1, pages, completedAt: state.completedAt ?? at, checkedAt: at });
  };
  if (state.page === 1 && !state.again) {
    state = { ...state, again: takePrawmiSkipped(ctx.db, target) };
    ctx.db.saveState(cursor, state);
  }
  while (ctx.open && state.again?.length) {
    await prawmiItem(ctx, state.again[0]!, target);
    state = { ...state, again: state.again.slice(1) };
    ctx.db.saveState(cursor, state);
  }
  while (ctx.open) {
    const xml = await ctx.html(prawmiSitemapUrl(state.page));
    const entries = xml ? prawmiSitemap(xml) : [];
    // Past the last page: the pass is complete; the next one reads the sitemap again from page 1.
    if (!entries.length) return finish(Math.max(1, state.page - 1));
    const key = `PRAWMI:PAGE:${state.page}`;
    const done = new Set(ctx.db.state<string[]>(key) ?? []);
    let unsaved = 0;
    const save = () => {
      ctx.db.saveState(key, [...new Set([...(ctx.db.state<string[]>(key) ?? []), ...done])]);
      unsaved = 0;
    };
    for (const entry of entries) {
      if (!ctx.open) break;
      if (done.has(entry.slug)) continue;
      const court = prawmiSourceOf(entry.slug);
      if (court && court !== target) continue;
      if (!ctx.db.holds(court ?? target, `prawmi-${entry.slug}`)) await prawmiItem(ctx, entry.slug, target);
      done.add(entry.slug);
      if (++unsaved >= 20) save();
    }
    save();
    if (!ctx.open) return;
    state = { ...state, page: state.page + 1, pages: state.pages !== null ? Math.max(state.pages, state.page + 1) : null };
    ctx.db.saveState(cursor, state);
    if (state.page > PRAWMI_MAX_PAGES) return finish(PRAWMI_MAX_PAGES);
  }
}

/** The base a PrawMi ruling belongs to: its court's (from the page), else the base whose pass read it. */
function prawmiCourtSource(courtType: string | null, fallback: CaseLawSource): CaseLawSource {
  if (courtType === "SUPREME") return "SN";
  if (courtType === "ADMINISTRATIVE") return "CBOSA";
  if (courtType === "COMMON") return "SP";
  if (courtType === "CONSTITUTIONAL_TRIBUNAL") return "TK";
  if (courtType === "KIO") return "KIO";
  return fallback;
}

/**
 * An official base built with PrawMi as its second stage: the official source first; when it is
 * read up to date (the run ended with time left), PrawMi's rulings of its courts that it lacks.
 * When the official source breaks off (user 2026-12-10: "czy nie powinien być uruchamiany po
 * zerwaniu połączenia z oficjalnymi portami"), runAdapter runs the PrawMi stage on a fresh
 * connection in the same run (secondary): an official ruling stored later still takes its place.
 */
export function withSecondary(adapter: SyncAdapter): SyncAdapter {
  if (!PRAWMI_TARGETS.has(adapter.source)) return adapter;
  return {
    ...adapter,
    progress: (db) => adapter.progress(db) + prawmiProgress(db, adapter.source),
    async run(ctx) {
      if (ctx.live) await reconcileSecondary(ctx, adapter.source);
      await adapter.run(ctx);
      if (ctx.live && ctx.open) await prawmiPass(ctx, adapter.source);
    },
    secondary: (ctx) => prawmiPass(ctx, adapter.source)
  };
}

/**
 * PrawMi's rulings left beside the source's own ones. The automatic removal compares the texts at
 * SAME_DOCUMENT_CONTAIN, since one signature is used by many courts; in SN's base it is one court,
 * and a ruling of the same signature, date and kind is the same ruling even when its held text was
 * read in an older, worse form. 15 441 stood "bez kopii oficjalnej" while the base held all 210 237
 * official rulings, and 160 of 160 PrawMi rulings drawn at random were in SN's repository (user
 * 2026-12-23). The official ruling always stays; what stays of PrawMi is counted with its reason.
 */
type ReconcileState = { after: string; finishedAt: string | null; checked: number; removed: number; noOfficial: number; noText: number; differs: number; last: string[] };
/**
 * One signature, date and kind may still be several rulings: IV KK 166/23 has three of 2023-05-23,
 * one for each accused, with 0.60 of the text in common, and 0.96 where one is a short formula
 * (536 letters against 7 361). So the texts must also be of a like length.
 */
const SAME_COURT_CONTAIN = 0.75;
const LIKE_LENGTH = 0.75;
function sameRulingText(official: string, copy: string, threshold: number): boolean {
  const { contain, letters } = textAgreement(official, copy);
  return contain >= threshold && Math.min(...letters) >= LIKE_LENGTH * Math.max(...letters);
}
const ONE_COURT: ReadonlySet<CaseLawSource> = new Set<CaseLawSource>(["SN"]);
const RECONCILE_DAYS = 7;

function reconcileProgress(db: CaseLawDatabase, source: CaseLawSource): string {
  const state = db.state<ReconcileState>(`${source}:RECONCILE`);
  if (!state?.checked) return "";
  return `; duplikaty z PrawMi: sprawdzono ${state.checked}, usunięto ${state.removed}` +
    `, zostawiono: bez orzeczenia urzędowego ${state.noOfficial}, urzędowe bez tekstu ${state.noText}, inny tekst ${state.differs}`;
}

/** Walks a base's PrawMi rulings, a part at a time; true when the walk is complete or not due. */
export async function reconcileSecondary(ctx: SyncContext, source: CaseLawSource): Promise<boolean> {
  const key = `${source}:RECONCILE`;
  const held = ctx.db.state<ReconcileState>(key);
  if (!ctx.db.factsReady() || (held?.finishedAt && ctx.now().getTime() - Date.parse(held.finishedAt) < RECONCILE_DAYS * 86_400_000)) return true;
  let state: ReconcileState = held && !held.finishedAt ? held : { after: "", finishedAt: null, checked: 0, removed: 0, noOfficial: 0, noText: 0, differs: 0, last: [] };
  const threshold = ONE_COURT.has(source) ? SAME_COURT_CONTAIN : SAME_DOCUMENT_CONTAIN;
  for (;;) {
    const ids = ctx.db.secondaryIds(source, state.after, 50);
    if (!ids.length) {
      ctx.db.saveState(key, { ...state, after: "", finishedAt: ctx.now().toISOString() });
      return true;
    }
    for (const id of ids) {
      const copy = ctx.db.heldCopy(id);
      state = { ...state, after: id, checked: state.checked + 1 };
      if (!copy) continue;
      const { card, text } = copy;
      const officials = card.date
        ? card.signatures.flatMap((signature) => ctx.db.primaryOf(source, signature, card.date!)).filter((item) => sameRulingKind(item.card.kind, card.kind))
        : [];
      if (!officials.length) state = { ...state, noOfficial: state.noOfficial + 1 };
      else if (text && officials.every((item) => !item.text)) state = { ...state, noText: state.noText + 1 };
      else if (!text || officials.some((item) => item.text && sameRulingText(item.text, text, threshold))) state = { ...state, removed: state.removed + (ctx.db.removeDocument(id) ? 1 : 0) };
      else state = { ...state, differs: state.differs + 1, last: [...state.last, id].slice(-20) };
    }
    ctx.lastActivity = Date.now();
    ctx.db.saveState(key, state);
    // Other requests are answered between the parts.
    await new Promise((resolve) => setImmediate(resolve));
    if (ctx.halted) return false;
  }
}

/** The PrawMi stage of one base alone (tests, diagnosis). */
export function prawmiStage(target: CaseLawSource): SyncAdapter {
  return { source: target, label: `PrawMi → ${target}`, progress: (db) => prawmiProgress(db, target) + duplicateProgress(db.state<DuplicateCheck>("DUPLICATE_CHECK")), run: (ctx) => prawmiPass(ctx, target) };
}

// ZUS written interpretations: the BIP list (PDF decisions) and the RAR archives (case-law-zus.ts).
export const zusSyncAdapter: SyncAdapter = zusAdapter({ pdf: pdfText, imageOcr: () => caseLawImageOcr() }, rulingDate);

/**
 * An official source with an open copy of its base (case-law-copies.ts): the copy is read first,
 * a row group at a time, so the database answers before the source has been read; once it is in,
 * the source's own run reads every document again and replaces the copy.
 */
export function withCopy(adapter: SyncAdapter, set: CopySet | undefined = COPY_SETS[adapter.source]): SyncAdapter {
  if (!set) return adapter;
  return {
    ...adapter,
    progress: (db) => adapter.progress(db) + copyProgress(db, adapter.source),
    async run(ctx) {
      if (ctx.live && !copyState(ctx.db, adapter.source)?.done) {
        const waiting = await runCopy(set, {
          db: ctx.db,
          fetcher: ctx.fetcher,
          open: () => ctx.open,
          activity: () => { ctx.lastActivity = Date.now(); },
          spend: () => { ctx.requests += 1; },
          freeBytes: () => freeBytesAt(ctx.db.directory)
        });
        // A full disk stops the copy only: the source itself is read on.
        if (!waiting && !copyState(ctx.db, adapter.source)?.done) return;
      }
      await adapter.run(ctx);
    }
  };
}

// ── what each source says it holds (case-law-gaps.ts) ──
const fullPassDone = (db: CaseLawDatabase, source: CaseLawSource): boolean => copyState(db, source)?.done === true || db.state<DayState>(source)?.phase === "INCREMENTAL";

type DatedProbe = { source: CaseLawSource; first: string; dense: number; listAt: number; count(ctx: SyncContext, from: string, to: string): Promise<number>; list(ctx: SyncContext, from: string, to: string, official: number): Promise<GapItem[]> };
/** A base counted by the day of its rulings: years, months, 7 days, days, then the identifiers. */
const datedProbe = (probe: DatedProbe): GapProbe => ({
  source: probe.source,
  ready: (db) => fullPassDone(db, probe.source),
  roots: async (ctx) => yearWindows(probe.first, probe.dense, ctx.today()),
  count: (ctx, item) => probe.count(ctx, item.from, item.to),
  held: (db, item) => db.countBetween(probe.source, item.from, item.to),
  split: (item, official) => (official <= probe.listAt ? null : splitWindow(item)),
  list: (ctx, item, official) => probe.list(ctx, item.from, item.to, official)
});

/** A base of numbered lists (a journal's year, a term's prints): each list is counted and compared as a whole. */
const listWindow = (key: string): GapWindow => ({ key, from: key, to: key, level: "DAY" });

const SN_LIST = 100;
const KIO_CHUNK = 1_000;
const emptyNumbers = (db: CaseLawDatabase, source: string): string[] => db.state<string[]>(`${source}:EMPTY`) ?? [];

export const GAP_PROBES: Partial<Record<CaseLawSource, GapProbe>> = {
  SN: datedProbe({
    // The full pass begins in 1995; the repository holds 312 older rulings (2026-12-23).
    source: "SN", first: "1900-01-01", dense: 1995, listAt: SN_LIST,
    async count(ctx, from, to) {
      ctx.requests += 1;
      const total = await supremeCourtRepositoryCount({ data_wydania_od: from, data_wydania_do: to }, ctx.paced as unknown as typeof fetch);
      ctx.lastActivity = Date.now();
      return total;
    },
    async list(ctx, from, to, official) {
      const fetcher = ctx.paced as unknown as typeof fetch;
      const hits: SupremeCourtSearchHit[] = [];
      for (let page = 1; (page - 1) * SN_PAGE < official && ctx.open; page += 1) {
        ctx.requests += 1;
        hits.push(...(await supremeCourtSearch({ data_wydania_od: from, data_wydania_do: to, strona: page, rozmiar_strony: SN_PAGE }, fetcher)));
      }
      return hits.map((hit) => ({ id: hit.id, fetch: () => snRuling(ctx, hit, fetcher, "SN:GAP") }));
    }
  }),
  EUREKA: datedProbe({
    source: "EUREKA", first: EUREKA_FIRST, dense: 2007, listAt: 500,
    async count(ctx, from, to) {
      const total = (await eurekaSearch(ctx, from, to, 0, 1)).totalHits;
      if (typeof total !== "number") throw new Error("EUREKA_COUNT_MISSING");
      return total;
    },
    async list(ctx, from, to, official) {
      const out: GapItem[] = [];
      for (let page = 0; page * EUREKA_PAGE < official && ctx.open; page += 1) {
        for (const hit of (await eurekaSearch(ctx, from, to, page)).results ?? []) {
          const id = String(hit.ID_INFORMACJI ?? "");
          if (id) out.push({ id, fetch: () => eurekaDocument(ctx, id, hit, from, "EUREKA:GAP") });
        }
      }
      return out;
    }
  }),
  SP: datedProbe({
    source: "SP", first: SP_FIRST, dense: 2000, listAt: SP_API_PAGE,
    count: async (ctx, from, to) => (await spApiPage(ctx, { by: "date", from, to }, 0, 1)).total,
    async list(ctx, from, to, official) {
      const seen = new Map<string, SpApiItem>();
      for (let offset = 0; offset < official && ctx.open; offset += SP_API_PAGE) for (const item of (await spApiPage(ctx, { by: "date", from, to }, offset)).items) seen.set(item.id, item);
      return [...seen.values()].map((item) => ({ id: item.id, fetch: () => guardedItem(ctx, "SP:GAP", item.id, () => spApiRuling(ctx, item), false, false) }));
    }
  }),
  CBOSA: datedProbe({
    source: "CBOSA", first: CBOSA_FIRST, dense: 2003, listAt: 30,
    count: async (ctx, from, to) => cbosaCount((await cbosaSearch(ctx, from, to)).html),
    async list(ctx, from, to, official) {
      const search = await cbosaSearch(ctx, from, to);
      const ids = new Set(cbosaDocIds(search.html));
      for (let page = 2; (page - 1) * 10 < official && ctx.open; page += 1) for (const id of cbosaDocIds(await cbosaPage(ctx, page, search.cookies))) ids.add(id);
      return [...ids].map((id) => ({ id, fetch: () => guardedItem(ctx, "CBOSA:GAP", id, () => cbosaDocument(ctx, id, search.cookies), undefined, false) }));
    }
  }),
  // Documents by number: a number is held, known to be empty, or missing.
  KIO: {
    source: "KIO",
    ready: (db) => Boolean(db.state<NumberState>("KIO")?.completedAt),
    roots: async (ctx) => Array.from({ length: Math.ceil((ctx.db.state<NumberState>("KIO")?.max ?? 0) / KIO_CHUNK) }, (_, index) => listWindow(`${index * KIO_CHUNK + 1}`)).reverse(),
    count: async (ctx, item) => kioNumbers(ctx.db, item).length,
    held: (db, item) => kioNumbers(db, item).filter((id) => db.holds("KIO", id)).length,
    split: () => null,
    list: async (ctx, item) => kioNumbers(ctx.db, item).map((id) => ({ id, fetch: () => guardedItem<boolean | undefined>(ctx, "KIO:GAP", Number(id), (number) => kioDocument(ctx, number), undefined) })),
    empty: (db, id) => db.saveState("KIO:EMPTY", [...new Set([...emptyNumbers(db, "KIO"), id])])
  },
  SEJM: {
    source: "SEJM",
    ready: (db) => Boolean(db.state<SejmState>("SEJM")),
    async roots(ctx) {
      const state = ctx.db.state<SejmState>("SEJM")!;
      const out: GapWindow[] = [];
      // Only the lists the full pass has left behind.
      for (let term = state.current; term >= 1; term -= 1) for (const kind of ["druk", "proces"] as const) {
        if (state.phase === "INCREMENTAL" || term > state.term || (term === state.term && kind === "druk" && state.kind === "processes")) out.push(listWindow(`${kind}:${term}/`));
      }
      return out;
    },
    count: async (ctx, item) => (await sejmList(ctx, item)).length,
    held: (db, item) => db.countPrefix("SEJM", item.key),
    split: () => null,
    async list(ctx, item) {
      const term = Number(/\d+/u.exec(item.key)![0]);
      return (await sejmList(ctx, item)).map((entry) => {
        const id = `${item.key}${entry.number}`;
        return { id, fetch: () => guardedItem(ctx, "SEJM:GAP", id, () => (item.key.startsWith("druk") ? sejmPrint(ctx, term, entry as SejmPrint) : sejmProcess(ctx, term, entry.number)), undefined) };
      });
    }
  },
  DZU: {
    source: "DZU",
    ready: (db) => Boolean(db.state<DzuState>("DZU")),
    async roots(ctx) {
      const state = ctx.db.state<DzuState>("DZU")!;
      const last = state.completedAt ? DZU_FIRST_YEAR : state.year + 1;
      const out: GapWindow[] = [];
      for (let year = Number(ctx.today().slice(0, 4)); year >= last; year -= 1) for (const [code] of VOIVODESHIP_JOURNALS) out.push(listWindow(`${code}/${year}/`));
      return out;
    },
    // A journal that does not answer now is left for the next check; the others are read.
    count: async (ctx, item) => {
      const place = dzuPlace(item);
      const down = dzuDown.get(ctx) ?? new Set<number>();
      dzuDown.set(ctx, down);
      try {
        if (!down.has(place[0])) return (await dzuPage(ctx, ...place, 0, 1)).total;
      } catch (error) {
        if (/HTTP_(?:401|403|429)/u.test(String(error))) throw error;
        // One refused year is that year's; a journal without an answer is not asked again in this run.
        if (!/HTTP_4/u.test(String(error))) down.add(place[0]);
        ctx.lastActivity = Date.now();
      }
      return ctx.db.countPrefix("DZU", item.key);
    },
    held: (db, item) => db.countPrefix("DZU", item.key),
    split: () => null,
    async list(ctx, item, official) {
      const [woj, year] = dzuPlace(item);
      const out: GapItem[] = [];
      for (let offset = 0; offset < official && ctx.open; offset += DZU_PAGE) {
        for (const act of (await dzuPage(ctx, woj, year, offset)).items) out.push({ id: dzuId(woj, year, act), fetch: () => dzuAct(ctx, woj, year, act) });
      }
      return out;
    }
  }
};

const dzuDown = new WeakMap<SyncContext, Set<number>>();
const dzuPlace = (item: GapWindow): [woj: number, year: number] => {
  const [code, year] = item.key.split("/");
  return [VOIVODESHIP_JOURNALS.findIndex(([name]) => name === code), Number(year)];
};

/** The numbers of a part of the KIO service not known to be empty. */
function kioNumbers(db: CaseLawDatabase, item: GapWindow): string[] {
  const empty = new Set(emptyNumbers(db, "KIO"));
  const first = Number(item.key);
  const last = Math.min(first + KIO_CHUNK - 1, db.state<NumberState>("KIO")?.max ?? 0);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => String(first + index)).filter((id) => !empty.has(id));
}

async function sejmList(ctx: SyncContext, item: GapWindow): Promise<Array<{ number: string }>> {
  const [kind, term] = item.key.replace("/", "").split(":");
  const reply = await ctx.get(`${SEJM}/term${term}/${kind === "druk" ? "prints" : "processes?limit=5000"}`, { headers: { accept: "application/json" } });
  return reply ? ((await reply.json()) as Array<{ number: string }>) : [];
}

/**
 * A source whose base is compared with it before its own run goes on: what is missing comes first,
 * then the full pass reads the open copy's documents again. A failing check never holds up the run
 * for good (gapsFailed).
 */
export function withGaps(adapter: SyncAdapter, probe: GapProbe | undefined = GAP_PROBES[adapter.source]): SyncAdapter {
  if (!probe) return adapter;
  return {
    ...adapter,
    progress: (db) => adapter.progress(db) + gapsProgress(db, adapter.source),
    async run(ctx) {
      if (ctx.live && gapsDue(ctx.db, probe, ctx.now())) {
        try {
          if (!(await gapsPass(ctx, probe))) return;
        } catch (error) {
          const message = runErrorText(error);
          if (!gapsFailed(ctx, adapter.source, message, transientNetworkError(error) || interruptedRun(message) || /HTTP_403|_CAPTCHA/u.test(message))) {
            // The source's own run names the check it waits for (its window) and keeps its place.
            if (/HTTP_403|_CAPTCHA/u.test(message)) return adapter.run(ctx);
            throw error;
          }
        }
      }
      await adapter.run(ctx);
    }
  };
}

/**
 * CBOSA from NSA's own file of the whole base (case-law-nsa-file.ts); page by page, as before, only
 * where the file cannot be taken (no room on the disk, the file service does not answer).
 */
export function withNsaFile(adapter: SyncAdapter, freeBytes?: () => number | null): SyncAdapter {
  return {
    ...adapter,
    progress: (db) => nsaProgress(db) ?? adapter.progress(db),
    async run(ctx) {
      if (!ctx.live) return adapter.run(ctx);
      // A broken download is taken up again within minutes (buildStep). Before, each break was followed by
      // a whole run of the pages and of the open copy, hours long, and the file stood at 9% (user 2026-12-29).
      if (await runNsaFile(ctx, freeBytes)) return;
      // The file is not to be had, or its next try is due later: the pages are read, until that time only.
      const retryAt = nsaState(ctx.db)?.retryAt;
      if (retryAt) ctx.until = Date.parse(retryAt);
      await adapter.run(ctx);
    }
  };
}

export const CASE_LAW_ADAPTERS: SyncAdapter[] = [withSecondary(withCopy(withGaps(spAdapter))), withSecondary(withNsaFile(withCopy(withGaps(cbosaAdapter)))), withSecondary(withGaps(snAdapter)), tkAdapter, withCopy(withGaps(kioAdapter)), uodoAdapter, withCopy(withGaps(eurekaAdapter)), wsdAdapter, disciplinaryAdapter, nilAdapter, rpoAdapter, ureAdapter, withGaps(sejmAdapter), knfAdapter, ukeAdapter, rioAdapter, krritAdapter, rfAdapter, uokikAdapter, zusSyncAdapter, withGaps(dzuAdapter)];
// A base is complete when its full pass has ended (its progress says so); one not started is not.
setBaseCompleteness((database, base) => {
  const adapter = CASE_LAW_ADAPTERS.find((item) => item.source === base);
  if (!adapter) return null;
  const progress = adapter.progress(database) + unreadScansProgress(database, adapter.source);
  // A copy older than its source is complete only once the check of counts has brought the rest.
  if (GAP_PROBES[adapter.source] && copyState(database, adapter.source)?.done && !gapState(database, adapter.source)?.finishedAt) return false;
  if (/niepełne \(serwer/u.test(progress)) return false;
  if (/nie rozpoczęto|w toku|pełne pobieranie:|pobieranie od najnowszych/u.test(progress) && !/pobrane w całości/u.test(progress)) return false;
  return /pobrane w całości|z eksportu CSV/u.test(progress) ? true : null;
});

// ── schedule and status ──

/** Sources not downloaded as a whole, with the reason shown in the settings window. */
export const CASE_LAW_NOT_BULK: Array<{ source: string; reason: string }> = [
  { source: "SAOS", reason: "kopia nieoficjalna — używana tylko do wyszukiwania, bez pobierania i bez zapisu w bazie" },
  { source: "Sądy dyscyplinarne samorządu psychologów", reason: "samorząd powstaje na podstawie ustawy z 23.01.2026 r. (Dz.U. 2026 poz. 187), która w części o samorządzie wchodzi w życie 19.05.2028 (art. 161); orzeczeń jeszcze nie ma" },
  { source: "ORKA2 (Sejm)", reason: "serwis chroniony przed automatami; druki i procesy pobierane z API Sejmu (źródło „Sejm”)" },
  { source: "Izby adwokackie i izby radców prawnych bez archiwum orzeczeń", reason: "wykaz izb i powód przy każdej — w pozycji sądów dyscyplinarnych I instancji (wybór izby)" }
];

type AdapterRun = { /** Null: no run yet, the build waits. */ at: string | null; requests: number; stored: number; duplicates: number; /** It gave its place up with more to read. */ more?: boolean; error?: string; waiting?: string; /** The application waits (disk, another copy, its turn), not the source for the user: no window opens. */ held?: boolean; secondary?: { stored: number; error?: string } };
const runs = new Map<string, AdapterRun>();
const running = new Set<string>();
// Sources an administrator asked to build on this installation (no server mode needed).
const building = new Set<string>();
/** Of these, the ones the application started by itself: the daily look for what is new (refreshDue). */
const refreshing = new Set<string>();
let syncActive = false;
let imageOcrEngine: ImageOcrEngine | null = null;
/** The picture OCR the sync was started with (case-law-zus.ts reads scans pasted into .doc files). */
export function caseLawImageOcr(): ImageOcrEngine | null {
  return imageOcrEngine;
}
/** The picture OCR without a running sync (tests; a desktop that reads one source). */
export function setCaseLawImageOcr(engine: ImageOcrEngine | null): void {
  imageOcrEngine = engine;
}
let syncIntervalMs = 10 * 60 * 1000;
let lastTickAt = 0;
// Errors in a row of a build (a network failure): it is tried again with a growing pause (30 s,
// 1, 2, 4 ... up to 15 min) before it stops; a source down for an hour does not end the build
// (user 2026-12-02: TK, CBOSA and EUREKA stopped on "brak połączenia ze źródłem").
const buildErrors = new Map<string, number>();
const BUILD_ERROR_RETRIES = 10;
const buildInterruptions = new Map<string, number>();

export type CaseLawSyncOptions = {
  isServerMode?: () => boolean;
  /** OCR of pictures (a scan pasted into a Word file); none: such a document is held without text. */
  imageOcr?: ImageOcrEngine;
  /** How long a build waiting for the user's session waits before it tries again. */
  waitRetryMs?: number;
  /** The pause before an interrupted or stalled build connects again (default 5 minutes). */
  reconnectMs?: number;
  fetcher?: SyncFetch;
  /** sn.pl requests with the session the user verified in the app's window. */
  snFetcher?: SyncFetch;
  intervalMs?: number;
  budget?: number;
  gapMs?: number;
  adapters?: SyncAdapter[];
  database?: () => CaseLawDatabase;
  /** Local OCR for scanned rulings (disciplinary courts publish scans). */
  ocr?: OcrEngine | null;
};

/** One run of one adapter; its state is saved by the adapter, so an error loses nothing. */
/**
 * Sources behind Imperva's check: passed by the system browser, headless first, as sn.pl
 * (eli/checked-source-fetcher.ts). The application's own window no longer reads their pages
 * (user 2026-12-08: the RPO window stayed open and never closed).
 */
export const WINDOW_PAGE_HOSTS: Partial<Record<string, string>> = {};
export const CHECKED_SOURCES: Partial<Record<string, CheckedSource>> = {
  RPO: { host: RPO_HOST, url: RPO_LIST, isCheck: isImpervaPage },
  RF: { host: RF_HOST, url: RF_LISTS[0]!, isCheck: isImpervaPage },
  UOKIK: { host: UOKIK_DECISIONS_HOST, url: `${UOKIK_DECISIONS}/`, isCheck: isF5RejectPage },
  // The picture code is for a person: the visible window at once, no headless attempt.
  SP: { host: SP_HOST, url: spSearchUrl("2020-01-02", "2020-01-02", 1), isCheck: isSpCheck, visibleOnly: true },
  CBOSA: { host: CBOSA_HOST, url: `${CBOSA}/cbo/query`, isCheck: (html) => isF5RejectPage(html) || isImpervaPage(html), refusesServer: true }
};
/** More hosts of one source behind a check, each passed the same way (UOKiK: the register of clauses). */
export const MORE_CHECKED_SOURCES: Partial<Record<string, CheckedSource[]>> = {
  UOKIK: [{ host: UOKIK_REGISTER_HOST, url: `${UOKIK_REGISTER}/`, isCheck: isUokikRegisterCheck }]
};

/**
 * `diagnose` is given only by the callers that read the real network (the schedule and the builds
 * with the system fetch): a run on a given fetcher (tests, the package import) never reaches out to
 * the source's host to explain an error (CI run 47167903963: two real lookups of the KIO host took
 * the test past its 5 s).
 */
export async function runAdapter(adapter: SyncAdapter, database: CaseLawDatabase, fetcher: SyncFetch, budget: number, gapMs: number, now: () => Date = () => new Date(), ocr: OcrEngine | null = null, diagnose: ((host: string) => Promise<string>) | null = null, stallMs = STALL_MS, quiet = false, othersWait: () => boolean = () => false): Promise<AdapterRun> {
  const host = WINDOW_PAGE_HOSTS[adapter.source];
  // Only the runs on the real network (diagnose given) start a browser; tests and imports never do.
  const checkedSource = diagnose ? CHECKED_SOURCES[adapter.source] : undefined;
  // Each further host behind a check wraps the fetcher in turn: a request goes to the one of its host.
  const more: CheckedSourceFetcher[] = [];
  for (const source of (diagnose ? MORE_CHECKED_SOURCES[adapter.source] : undefined) ?? []) more.push(checkedSourceFetcher(source, more.at(-1) ?? fetcher, { quiet }));
  const chained: SyncFetch = more.at(-1) ?? fetcher;
  const checked = checkedSource ? checkedSourceFetcher(checkedSource, chained, { quiet }) : null;
  const ctx = new SyncContext(database, checked ?? (more.length ? chained : host ? windowPageFetcher(host, fetcher) : fetcher), budget, gapMs, now, ocr);
  ctx.live = Boolean(diagnose);
  ctx.othersWait = othersWait;
  if (diagnose) ctx.ownThread = true;
  if (diagnose) ctx.wanted = () => syncActive || building.has(adapter.source);
  ctx.route = checked?.route ?? null;
  const started = Date.now();
  let error: string | undefined;
  // A stalled run (no request ended for STALL_MS) is stopped: the build connects again later.
  let stallTimer: NodeJS.Timeout | undefined;
  const stalled = new Promise<void>((resolve) => {
    stallTimer = setInterval(() => {
      if (ctx.held || Date.now() - ctx.lastActivity < stallMs) return;
      // The application or the computer stood still: that time is not the source's silence.
      if (threadWatch.heldSince(ctx.lastActivity)) { ctx.lastActivity = Date.now(); return; }
      ctx.halted = true;
      resolve();
    }, Math.min(30_000, stallMs));
    stallTimer.unref?.();
  });
  try {
    await Promise.race([userWork.background(async () => {
      await adapter.run(ctx);
      await readUnreadScans(ctx, adapter.source);
    }), stalled.then(() => { throw new Error(RUN_STALLED); })]);
  } catch (caught) {
    error = runErrorText(caught);
    // A network failure says where the connection breaks (user 2026-12-03: every source stood on
    // "brak połączenia ze źródłem (ECONNRESET)" with no way to tell the source from the computer).
    if (diagnose && transientNetworkError(caught) && ctx.lastHost && !host) error = `${error} · ${threadWatch.heldSince(started) ? HELD_NOTE : await diagnose(ctx.lastHost)}`.slice(0, 400);
  } finally {
    clearInterval(stallTimer);
    await checked?.close().catch(() => undefined);
    for (const item of more) await item.close().catch(() => undefined);
  }
  // The official source broke off or waits for the user's check: its secondary source (another host)
  // is read now on a fresh connection, not only once the official download is complete.
  let secondary: AdapterRun["secondary"];
  if (diagnose && adapter.secondary && ((error && interruptedRun(error)) || ctx.waiting)) {
    const second = new SyncContext(database, fetcher, budget, gapMs, now, ocr);
    second.live = true;
    second.othersWait = othersWait;
    let secondError: string | undefined;
    let secondTimer: NodeJS.Timeout | undefined;
    const secondStalled = new Promise<void>((resolve) => {
      secondTimer = setInterval(() => {
        if (second.held || Date.now() - second.lastActivity < stallMs) return;
        if (threadWatch.heldSince(second.lastActivity)) { second.lastActivity = Date.now(); return; }
        second.halted = true;
        resolve();
      }, Math.min(30_000, stallMs));
      secondTimer.unref?.();
    });
    try {
      await Promise.race([userWork.background(() => adapter.secondary!(second)), secondStalled.then(() => { throw new Error(RUN_STALLED); })]);
    } catch (caught) {
      secondError = runErrorText(caught);
    } finally {
      clearInterval(secondTimer);
    }
    secondary = { stored: second.stored, ...(secondError ? { error: secondError } : {}) };
    ctx.requests += second.requests;
    ctx.stored += second.stored;
    ctx.duplicates += second.duplicates;
  }
  return { at: now().toISOString(), requests: ctx.requests, stored: ctx.stored, duplicates: ctx.duplicates, ...(ctx.turnOver ? { more: true } : {}), ...(error ? { error } : {}), ...(ctx.waiting ? { waiting: ctx.waiting } : {}), ...(secondary ? { secondary } : {}) };
}

/** A run ended by a broken or stalled connection (not by the source's content or a bug). */
export function interruptedRun(error: string): boolean {
  return /RUN_STALLED|DISK_SILENT|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket|TimeoutError|timeout|aborted|network|HTTP_(?:429|50[0234])/iu.test(error);
}

/**
 * Where the connection to a source breaks: DNS, TCP and TLS each tried once (5 s), in the words the
 * settings window shows. A TLS handshake that succeeds while the requests are reset points at the
 * source (or a filter on the way) refusing automatic requests; a failing handshake at a firewall or an
 * antivirus that inspects HTTPS, or the source's own outage.
 */
export async function diagnoseConnection(host: string, timeoutMs = 5_000, port = 443): Promise<string> {
  const [{ promises: dns }, net, tls] = await Promise.all([import("node:dns"), import("node:net"), import("node:tls")]);
  const name = host.replace(/:\d+$/u, "");
  const within = <T>(work: Promise<T>) => Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })), timeoutMs).unref?.())]);
  try {
    await within(dns.lookup(name));
  } catch (error) {
    return `diagnoza ${name}: brak adresu (DNS ${(error as { code?: string }).code ?? "błąd"}) — brak sieci albo DNS`;
  }
  const tcp = await within(new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host: name, port }, () => { socket.destroy(); resolve(); });
    socket.on("error", reject);
  })).then(() => null, (error: { code?: string }) => error.code ?? "błąd");
  if (tcp) return `diagnoza ${name}: połączenie TCP odrzucone (${tcp}) — zapora, brak sieci albo awaria źródła`;
  const handshake = await within(new Promise<void>((resolve, reject) => {
    const socket = tls.connect({ host: name, port, servername: name }, () => { socket.destroy(); resolve(); });
    socket.on("error", reject);
  })).then(() => null, (error: { code?: string }) => error.code ?? "błąd");
  if (handshake) return `diagnoza ${name}: TCP działa, TLS zerwane (${handshake}) — antywirus lub zapora z kontrolą HTTPS albo blokada źródła`;
  return `diagnoza ${name}: DNS, TCP i TLS działają — źródło zrywa zapytania (przeciążenie albo blokada zapytań automatycznych)`;
}

// Builds that run at once (user 2026-12-03: every interrupted build resumed at the start together,
// some twenty sources, and all of them stood on ECONNRESET). The rest wait for a free place.
const MAX_PARALLEL_BUILDS = Math.max(1, Number(process.env.LEX_CASE_LAW_PARALLEL_BUILDS) || 4);

/**
 * Background download of the whole official bases: in server mode (LEX_CASE_LAW_SYNC=1 also on a
 * desktop; =0 turns it off). Every tick starts each source that is not running, with a request
 * budget; the sources run side by side (different hosts), each at most one run at a time.
 */
let startedWith: CaseLawSyncOptions | null = null;

/**
 * Starts one source's run now (the window's "Pobierz teraz"), with the options the schedule runs with.
 * False when the source is unknown, already running, or the download is not switched on here.
 */
export function runCaseLawSourceNow(source: string): boolean {
  const options = startedWith;
  const adapter = options ? adapterOf(source, options) : undefined;
  if (!options || !adapter || running.has(adapter.source) || !syncActive) return false;
  const held = sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir());
  setSharedCaseLawDatabase(held);
  const fetcher = options.fetcher ?? (globalThis.fetch.bind(globalThis) as SyncFetch);
  running.add(adapter.source);
  void runAdapter(adapter, options.database ? options.database() : held, adapter.source === "SN" && options.snFetcher ? options.snFetcher : fetcher, options.budget ?? 600, options.gapMs ?? 1_000, undefined, options.ocr ?? null, options.fetcher ? null : (host: string) => diagnoseConnection(host))
    .then((run) => runs.set(adapter.source, run))
    .finally(() => running.delete(adapter.source));
  return true;
}

function adapterOf(source: string, options: CaseLawSyncOptions): SyncAdapter | undefined {
  return source.startsWith("OSD:") ? (disciplinarySeedAdapter(source.slice(4)) ?? undefined) : (options.adapters ?? CASE_LAW_ADAPTERS).find((item) => item.source === source);
}

// With one window open the other copy is a background process left by an application ended by force
// (user 2026-12-05): the message names it and says how to end it.
export const OTHER_COPY_WAITING = "bazę buduje inny proces Lex Machina na tym komputerze (druga kopia aplikacji albo proces w tle pozostały po awaryjnym zamknięciu); zamknij drugą kopię albo zakończ ten proces w Menedżerze zadań, a ta kopia wznowi pobieranie";

const TASK_WAITING = "wstrzymane na czas pracy kancelarii (czat, OCR, anonimizacja); wznowi się samo po jej zakończeniu";
const DISK_WAITING = "dysk z bazą orzeczeń nie odpowiada (uśpiony albo odłączony); pobieranie wznowi się, gdy odpowie";

const SLOT_WAITING = `czeka na swoją kolej: naraz pobiera się najwyżej ${MAX_PARALLEL_BUILDS} źródeł`;
/** A build waiting for a place says so, with its place in the queue: "budowanie trwa" on a page that did not move read as a standstill (user 2026-12-29). */
function slotWaiting(source: string): AdapterRun | null {
  if (!queued.has(source) || !building.has(source) || running.has(source)) return null;
  const last = runs.get(source);
  // What the source itself waits for (the user's check), or its failure, says more than the queue.
  if (last?.error || (last?.waiting && !last.held)) return null;
  return { ...(last ?? { at: null, requests: 0, stored: 0, duplicates: 0 }), waiting: `${SLOT_WAITING} (${[...queued].indexOf(source) + 1}. w kolejce)`, held: true };
}

/** Builds waiting for a place, the longest waiting first. */
const queued = new Set<string>();

function buildStep(adapter: SyncAdapter, options: CaseLawSyncOptions): void {
  if (running.has(adapter.source)) return;
  if (!building.has(adapter.source)) return void queued.delete(adapter.source);
  // A place goes to the one waiting longest: a source with more to read asked again after a second and
  // took back the place it had just left, before the waiting ones looked (user 2026-12-24).
  for (const source of queued) if (!building.has(source)) queued.delete(source);
  const ahead = queued.has(adapter.source) ? [...queued].indexOf(adapter.source) : queued.size;
  if (running.size + ahead >= MAX_PARALLEL_BUILDS) {
    queued.add(adapter.source);
    // The reason it waited for before (a silent disk) is over: the window kept showing it for as long
    // as the other sources held the places (user 2026-12-24).
    const last = runs.get(adapter.source);
    if (last?.held) runs.set(adapter.source, { ...last, waiting: SLOT_WAITING });
    const timer = setTimeout(() => buildStep(adapter, options), Math.min(options.waitRetryMs ?? 2_000, 2_000));
    timer.unref?.();
    return;
  }
  queued.delete(adapter.source);
  if (!options.database && !caseLawDisk.answers) {
    runs.set(adapter.source, { at: new Date().toISOString(), requests: 0, stored: 0, duplicates: 0, waiting: DISK_WAITING, held: true });
    const timer = setTimeout(() => buildStep(adapter, options), 30_000);
    timer.unref?.();
    return;
  }
  // Another running copy of the application builds this database: this one waits (case-law-db.ts).
  const other = options.database || options.fetcher ? null : otherCaseLawBuilder();
  if (other !== null) {
    runs.set(adapter.source, { at: new Date().toISOString(), requests: 0, stored: 0, duplicates: 0, waiting: `${OTHER_COPY_WAITING} (proces ${other})`, held: true });
    const timer = setTimeout(() => buildStep(adapter, options), 60_000);
    timer.unref?.();
    return;
  }
  let held: CaseLawDatabase;
  try {
    held = sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir());
    setSharedCaseLawDatabase(held);
  } catch (error) {
    // The database the disk does not open now ("disk I/O error"): the build waits and tries again,
    // the runtime goes on (runtime-crash.log 2026-12-17/18: this timer ended the whole runtime).
    const message = error instanceof Error ? error.message : String(error);
    runs.set(adapter.source, { at: new Date().toISOString(), requests: 0, stored: 0, duplicates: 0, error: `CASE_LAW_DB_UNAVAILABLE: ${message}`.slice(0, 300) });
    const errors = (buildErrors.get(adapter.source) ?? 0) + 1;
    buildErrors.set(adapter.source, errors);
    if (errors <= BUILD_ERROR_RETRIES) {
      const timer = setTimeout(() => buildStep(adapter, options), Math.min((options.waitRetryMs ?? 30_000) * 2 ** (errors - 1), options.reconnectMs ?? RECONNECT_MS));
      timer.unref?.();
    } else endBuild(adapter.source, options);
    return;
  }
  const budget = options.budget ?? 600;
  const gapMs = options.gapMs ?? 1_000;
  const fetcher = adapter.source === "SN" && options.snFetcher ? options.snFetcher : (options.fetcher ?? (globalThis.fetch.bind(globalThis) as SyncFetch));
  running.add(adapter.source);
  if (runs.get(adapter.source)?.held) runs.delete(adapter.source);
  void runAdapter(adapter, options.database ? options.database() : held, fetcher, budget, gapMs, undefined, options.ocr ?? null, options.fetcher ? null : (host: string) => diagnoseConnection(host), undefined, refreshing.has(adapter.source), () => queued.size > 0)
    .then((run) => {
      runs.set(adapter.source, run);
      return run;
    })
    .catch(() => null)
    .then((run) => {
      running.delete(adapter.source);
      // The whole budget used: more is waiting at the source. Fewer requests, an error or a
      // source waiting for the user's session ends the build (the cursor keeps the place).
      const more = run !== null && !run.error && !run.waiting && (run.requests >= budget || run.more === true);
      // A source waiting for the user's session (sn.pl captcha, a folder to open) keeps the build:
      // it is tried again until the session is there or the administrator stops it.
      // The daily look does not wait: nobody asked for it, and the next one comes tomorrow.
      const waiting = run !== null && Boolean(run.waiting) && !refreshing.has(adapter.source);
      // An interrupted connection or a stalled run is renewed every 5 minutes for as long as the build
      // runs (user 2026-12-08), without the limit of other errors.
      const interrupted = run !== null && Boolean(run.error) && interruptedRun(run.error!);
      const errors = run === null || (run.error && !interrupted) ? (buildErrors.get(adapter.source) ?? 0) + 1 : 0;
      buildErrors.set(adapter.source, errors);
      // Interruptions in a row: the first is renewed after 30 s, then 1, 2, 4 minutes, at most every 5
      // minutes. A flat 5 minutes after every single dropped answer (0.2.30) made the slow portals
      // (CBOSA, SP) crawl (user 2026-12-08: "niemiłosiernie wolne").
      const interruptions = interrupted ? (buildInterruptions.get(adapter.source) ?? 0) + 1 : 0;
      buildInterruptions.set(adapter.source, interruptions);
      const retry = interrupted || (errors > 0 && errors <= BUILD_ERROR_RETRIES);
      if ((more || waiting || retry) && building.has(adapter.source)) {
        const base = options.waitRetryMs ?? 30_000;
        const reconnect = options.reconnectMs ?? RECONNECT_MS;
        // A source passed in the system browser waits for its window: one attempt per 5 minutes, not a
        // new browser every 30 s.
        const pause = waiting ? (CHECKED_SOURCES[adapter.source] ? reconnect : base) : interrupted ? Math.min(base * 2 ** (interruptions - 1), reconnect) : retry ? Math.min(base * 2 ** (errors - 1), reconnect) : gapMs;
        const timer = setTimeout(() => buildStep(adapter, options), pause);
        timer.unref?.();
      } else endBuild(adapter.source, options);
    });
}

/**
 * The administrator's "Buduj bazę" (user, 2026-11-20): only on request, on any installation, the
 * source is downloaded batch after batch until it is caught up, an error or a missing session
 * stops it, or the administrator stops it. False for an unknown source or before start.
 */
export function buildCaseLawSource(source: string): boolean {
  const options = startedWith;
  const adapter = options ? adapterOf(source, options) : undefined;
  if (!options || !adapter) return false;
  refreshing.delete(adapter.source);
  building.add(adapter.source);
  saveBuilding(options);
  buildStep(adapter, options);
  return true;
}

// ── the daily look for what is new, without server mode (user 2026-12-24) ──

/** When each source was last brought up to date here. */
const REFRESHED_STATE = "BUILD:refreshed";
export const REFRESH_EVERY_MS = 24 * 3_600_000;

function endBuild(source: string, options: CaseLawSyncOptions): boolean {
  if (!building.delete(source)) return false;
  refreshing.delete(source);
  saveBuilding(options);
  try {
    const db = databaseOf(options);
    db.saveState(REFRESHED_STATE, { ...(db.state<Record<string, string>>(REFRESHED_STATE) ?? {}), [source]: new Date().toISOString() });
  } catch {
    // The time is not kept: the source is looked at again sooner.
  }
  return true;
}

/**
 * Without server mode a source downloaded in full was never read again unless the administrator
 * pressed "Dociągnij nowe": neither new documents nor the weekly check of what is missing
 * (case-law-gaps.ts) came. Once a day each complete source goes through the same queue as a build.
 * One not started, or stopped half-way by the administrator, stays as it was left.
 */
function refreshDue(options: CaseLawSyncOptions, adapters: SyncAdapter[]): void {
  if (process.env.LEX_CASE_LAW_SYNC === "0" || (!options.database && !caseLawDisk.answers)) return;
  try {
    const db = databaseOf(options);
    const done = db.state<Record<string, string>>(REFRESHED_STATE) ?? {};
    for (const adapter of adapters) {
      if (building.has(adapter.source) || running.has(adapter.source)) continue;
      if (Date.now() - (Date.parse(done[adapter.source] ?? "") || 0) < REFRESH_EVERY_MS) continue;
      if (progressPhase(sourceProgress(adapter.progress(db), db.count(adapter.source))) !== "COMPLETE") continue;
      building.add(adapter.source);
      refreshing.add(adapter.source);
      buildStep(adapter, options);
    }
  } catch {
    // The database does not open now: the next tick looks again.
  }
}

/** Stops a build after the batch in progress. */
export function stopCaseLawBuild(source: string): boolean {
  return startedWith ? endBuild(source, startedWith) : building.delete(source);
}

/** Keeps a source's own runs away while a package of it is loaded; null when its batch is running. The result lets it go. */
export function holdCaseLawSource(source: string): (() => void) | null {
  if (running.has(source)) return null;
  running.add(source);
  return () => void running.delete(source);
}

/** Sources whose batch writes into the database now (deduplication answers BUSY meanwhile). */
export function caseLawWritesInProgress(): string[] {
  return [...running];
}

/**
 * "Resetuj źródło" (user 2026-12-03: after a failure the source has to be built again from the
 * start): the source's documents, its saved place and its vectors are removed and the build starts
 * again. A source whose batch is running is stopped first and answers BUSY: its batch would write
 * into the emptied source; the administrator repeats the reset when the batch has ended.
 */
export function resetCaseLawSource(source: string): { status: "RESET"; removed: number } | { status: "BUSY" | "UNKNOWN" } {
  const adapter = CASE_LAW_ADAPTERS.find((item) => item.source === source);
  if (!adapter) return { status: "UNKNOWN" };
  if (running.has(source)) {
    stopCaseLawBuild(source);
    return { status: "BUSY" };
  }
  const database = startedWith ? databaseOf(startedWith) : (sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir()));
  const removed = database.resetSource(adapter.source);
  sharedSemanticIndex()?.forgetSource(adapter.source);
  runs.delete(adapter.source);
  for (const key of [...runs.keys()]) if (key.startsWith(`${adapter.source}:`)) runs.delete(key);
  buildCaseLawSource(adapter.source);
  return { status: "RESET", removed };
}

// The builds in progress are kept in the database: closing the application (or a restart of the
// server) interrupts them, and the next start continues them from the saved cursor.
const BUILDING_STATE = "BUILD:sources";

function databaseOf(options: CaseLawSyncOptions): CaseLawDatabase {
  if (options.database) return options.database();
  const held = sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir());
  setSharedCaseLawDatabase(held);
  return held;
}

function saveBuilding(options: CaseLawSyncOptions): void {
  try {
    // The daily look is not kept: it is due again by itself.
    const kept = [...building].filter((source) => !refreshing.has(source));
    databaseOf(options).saveState(BUILDING_STATE, kept.length ? kept : null);
  } catch {
    // The list is a convenience; a build runs without it.
  }
}

/** Where a source stands, read from its progress: not started, interrupted mid-way, or caught up. */
/**
 * A source whose cursor is saved only at the end of a part (URE, KNF, UKE: a whole section of the
 * BIP) read "nie rozpoczęto" with hundreds of documents held (user 2026-12-02).
 */
export function sourceProgress(progress: string, documents: number): string {
  return documents > 0 && /^nie rozpoczęto/u.test(progress) ? `pierwszy przegląd w toku${progress.replace(/^nie rozpoczęto/u, "")}` : progress;
}

export function progressPhase(progress: string): "NONE" | "PARTIAL" | "COMPLETE" {
  if (/^nie rozpoczęto/u.test(progress)) return "NONE";
  if (/pobrane w całości|przegląd(?: izb)? zakończony/u.test(progress)) return "COMPLETE";
  return "PARTIAL";
}

export function startCaseLawSync(options: CaseLawSyncOptions = {}): () => void {
  threadWatch.start();
  startedWith = options;
  imageOcrEngine = options.imageOcr ?? null;
  const isServerMode = options.isServerMode ?? (() => false);
  const fetcher = options.fetcher ?? (globalThis.fetch.bind(globalThis) as SyncFetch);
  const adapters = options.adapters ?? CASE_LAW_ADAPTERS;
  const budget = options.budget ?? 600;
  const gapMs = options.gapMs ?? 1_000;
  const wanted = () => process.env.LEX_CASE_LAW_SYNC === "1" || (process.env.LEX_CASE_LAW_SYNC !== "0" && isServerMode());
  const database =
    options.database ??
    (() => {
      const held = sharedCaseLawDatabase() ?? new CaseLawDatabase(defaultCaseLawDbDir());
      setSharedCaseLawDatabase(held);
      return held;
    });
  // Not at the start itself: the application opens and the interrupted builds go on first.
  let looks = false;
  const tick = () => {
    syncActive = wanted();
    if (!syncActive && looks) refreshDue(options, adapters);
    if (!syncActive || !caseLawDisk.answers) return;
    if (!options.database && !options.fetcher && otherCaseLawBuilder() !== null) return;
    const db = database();
    for (const adapter of adapters) {
      if (running.has(adapter.source)) continue;
      running.add(adapter.source);
      void runAdapter(adapter, db, adapter.source === "SN" && options.snFetcher ? options.snFetcher : fetcher, budget, gapMs, undefined, options.ocr ?? null, options.fetcher ? null : (host: string) => diagnoseConnection(host))
        .then((run) => runs.set(adapter.source, run))
        .finally(() => running.delete(adapter.source));
    }
  };
  tick();
  // Builds interrupted by closing the application go on (not in server mode: its schedule runs all).
  if (!syncActive) {
    let saved: string[] = [];
    try {
      saved = databaseOf(options).state<string[]>(BUILDING_STATE) ?? [];
    } catch {
      saved = [];
    }
    for (const source of saved) {
      const adapter = adapterOf(source, options);
      if (!adapter) continue;
      building.add(adapter.source);
      buildStep(adapter, options);
    }
  }
  syncIntervalMs = options.intervalMs ?? 10 * 60 * 1000;
  looks = true;
  const timer = setInterval(() => {
    lastTickAt = Date.now();
    tick();
  }, syncIntervalMs);
  lastTickAt = Date.now();
  timer.unref?.();
  const stopIndexing = startProvisionIndexing();
  return () => {
    clearInterval(timer);
    stopIndexing();
  };
}

/**
 * Indexes the provisions of documents held before the index existed (case_law_for_provision):
 * 200 documents every few seconds, so a large database is indexed in the background without
 * holding up the application; once done, it looks again every ten minutes (imports, older copies).
 */
export function startProvisionIndexing(everyMs = 3_000, batch = 200): () => void {
  let idleTicks = 0;
  const timer = setInterval(() => {
    if (idleTicks > 0) {
      idleTicks -= 1;
      return;
    }
    try {
      const database = sharedCaseLawDatabase();
      if (!database || userWork.paused()) return;
      if (!database.backfillProvisions(batch).remaining) idleTicks = Math.ceil(600_000 / everyMs);
    } catch {
      idleTicks = Math.ceil(60_000 / everyMs);
    }
  }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export type CaseLawSourceStatus = { source: string; label: string; documents: number; progress: string; phase: "NONE" | "PARTIAL" | "COMPLETE"; running: boolean; building: boolean; /** The daily look, started by the application. */ refreshing: boolean; lastRun: AdapterRun | null; bodies?: CaseLawBody[] };

/** What the settings window shows: whether the download runs, and each source's count and place. */
export type CaseLawBody = {
  body: string;
  documents: number;
  /** The self-government the chamber belongs to: the bar (adwokatura) or the legal advisers (radcowie prawni). */
  group?: "ADWOKACI" | "RADCOWIE";
  /** The chamber's own download ("OSD:<seed>") when it publishes; the reason when it does not. */
  run?: string;
  running?: boolean;
  lastRun?: AdapterRun | null;
  notPublished?: string;
};

/** The bodies of a source (the chambers of the disciplinary courts; WSD, WKD, SN in the bar's portal). */
export function sourceBodies(database: CaseLawDatabase, source: "OSD" | "WSD"): CaseLawBody[] {
  const counted = new Map(database.courts(source).map((row) => [row.court, row.documents]));
  if (source === "WSD") return [...counted].map(([body, documents]) => ({ body, documents }));
  const bodies: CaseLawBody[] = DISCIPLINARY_SEEDS.map((seed) => ({
    body: seed.body,
    documents: counted.get(seed.body) ?? 0,
    run: `OSD:${seed.id}`,
    running: running.has(`OSD:${seed.id}`),
    lastRun: runs.get(`OSD:${seed.id}`) ?? null
  }));
  const known = new Set(bodies.map((item) => item.body));
  for (const [body, documents] of counted) if (!known.has(body)) bodies.push({ body, documents });
  for (const item of DISCIPLINARY_NOT_PUBLISHED) bodies.push({ body: item.body, documents: counted.get(item.body) ?? 0, notPublished: item.reason });
  return bodies.map((item) => ({ ...item, group: /Adwokack/iu.test(item.body) ? "ADWOKACI" : "RADCOWIE" }));
}

/** A page of the server database's documents of one source (and body): the database window's list. */
export function caseLawServerDocuments(source: string, court: string | null, offset: number, limit: number) {
  const database = sharedCaseLawDatabase();
  const known = CASE_LAW_ADAPTERS.some((adapter) => adapter.source === source);
  if (!database || !known) return { total: 0, items: [] as Array<{ id: string; court: string; signatures: string[]; date: string | null; kind: string | null; url: string | null }> };
  const page = database.list(source as CaseLawSource, court, offset, limit);
  return {
    total: page.total,
    items: page.cards.map((card) => ({ id: card.id, court: card.court, signatures: card.signatures, date: card.date, kind: card.kind, url: card.url }))
  };
}

export function caseLawSyncStatus(): {
  active: boolean;
  schedule: { intervalMinutes: number; nextAt: string | null };
  sources: CaseLawSourceStatus[];
  notBulk: typeof CASE_LAW_NOT_BULK;
  split: SplitStatus | null;
  repealedLaw: number;
} {
  const database = sharedCaseLawDatabase();
  return {
    // Acts of the repealed law held here: in the package window beside the sources of rulings.
    repealedLaw: lawHistory()?.held() ?? 0,
    active: syncActive,
    // The move of the documents stored before the split into the files of each kind (case-law-db.ts).
    split: database ? database.splitStatus() : null,
    // Server mode: every source is read on this schedule, in full first and then only what is new.
    schedule: {
      intervalMinutes: Math.round(syncIntervalMs / 60_000),
      nextAt: syncActive && lastTickAt ? new Date(lastTickAt + syncIntervalMs).toISOString() : null
    },
    sources: CASE_LAW_ADAPTERS.map((adapter) => {
      const documents = database ? database.count(adapter.source) : 0;
      const progress = sourceProgress(database ? adapter.progress(database) + unreadScansProgress(database, adapter.source) : "nie rozpoczęto", documents);
      return {
      source: adapter.source,
      label: adapter.label,
      documents,
      progress,
      phase: progressPhase(progress),
      running: running.has(adapter.source),
      building: building.has(adapter.source),
      refreshing: refreshing.has(adapter.source),
      // What is shown while the office's task runs: why the numbers stand still.
      lastRun: running.has(adapter.source) && userWork.paused()
        ? { ...(runs.get(adapter.source) ?? { at: new Date().toISOString(), requests: 0, stored: 0, duplicates: 0 }), waiting: TASK_WAITING, held: true }
        : slotWaiting(adapter.source) ?? runs.get(adapter.source) ?? null,
      ...(database && (adapter.source === "OSD" || adapter.source === "WSD") ? { bodies: sourceBodies(database, adapter.source) } : {})
      };
    }),
    notBulk: CASE_LAW_NOT_BULK
  };
}
