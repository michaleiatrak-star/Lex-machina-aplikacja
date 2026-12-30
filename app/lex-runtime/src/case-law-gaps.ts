import type { CaseLawDatabase, CaseLawSource } from "./case-law-db.js";
import type { SyncContext } from "./case-law-sync.js";

/**
 * Differential check of a held base against its source (user 2026-12-23: "liczba orzeczeń w danym
 * roku, a przy różnicy test na miesiącach, w dalszej kolejności tygodnie i dni", and the download
 * of what is missing). One request per year where the counts agree; where they differ the period is
 * narrowed (month, 7 days, day) until it is short enough to list, and then the identifiers decide:
 * counts alone neither say which document is missing nor see a missing one offset by an extra one.
 * Only documents not held are fetched. The place is saved after every period, so a run that stops
 * goes on where it stopped.
 */
export type GapWindow = { key: string; from: string; to: string; level: "ROOT" | "YEAR" | "MONTH" | "WEEK" | "DAY" };
export type GapItem = { id: string; fetch: () => Promise<unknown> };

export type GapProbe = {
  source: CaseLawSource;
  /** Whether the base is far enough to be checked (its copy or its full pass is in). */
  ready(db: CaseLawDatabase): boolean;
  roots(ctx: SyncContext): Promise<GapWindow[]>;
  /** How many documents the source holds in the period. */
  count(ctx: SyncContext, window: GapWindow): Promise<number>;
  held(db: CaseLawDatabase, window: GapWindow): number;
  /** The shorter periods, or null when the period is listed as it is. */
  split(window: GapWindow, official: number): GapWindow[] | null;
  list(ctx: SyncContext, window: GapWindow, official: number): Promise<GapItem[]>;
  /** A document the source has but the base will not hold (an empty record): not asked for again. */
  empty?(db: CaseLawDatabase, id: string): void;
};

type Settled = { official: number; held: number; /** When a period that still differs was last listed. */ at?: string };
export type GapState = {
  startedAt: string;
  finishedAt: string | null;
  /** Periods still to check, the next one last. */
  queue: GapWindow[];
  /** Root periods opened and not yet closed: the source's count when they were opened. */
  open: Record<string, number>;
  /** Root periods as the last check left them: unchanged on both sides, they are not listed again. */
  settled: Record<string, Settled>;
  /** The source's count of every root period checked so far. */
  counts: Record<string, number>;
  filled: number;
  /** Listed by the source, and not held after their download. */
  unavailable: string[];
  fails: number;
  retryAt: string | null;
  error: string | null;
};

export const GAP_INTERVAL_DAYS = 7;
/**
 * A period that still differs after its check is listed again after this time: a download that failed
 * once, or a list the source gave short, was taken as settled and never asked for again (live check
 * 2026-12-24: 3 of 54 missing stayed missing).
 */
const DIFFERENCE_DAYS = 28;
const RETRY_HOURS = 24;
/** After a broken connection: the place is saved, and a day's pause for each break made a check last weeks (user 2026-12-29). */
const BROKEN_RETRY_HOURS = 1;
const FAILS_IN_A_ROW = 3;
const MAX_UNAVAILABLE = 5_000;
const gapKey = (source: string): string => `${source}:GAPS`;

const day = (value: string, add = 0): string => {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + add);
  return date.toISOString().slice(0, 10);
};
const window = (from: string, to: string, level: GapWindow["level"]): GapWindow => ({ key: `${from}/${to}`, from, to, level });

/** Years from the newest to `dense`, and everything before it as one period. */
export function yearWindows(first: string, dense: number, today: string): GapWindow[] {
  const out: GapWindow[] = [];
  for (let year = Number(today.slice(0, 4)); year >= dense; year -= 1) out.push(window(`${year}-01-01`, year === Number(today.slice(0, 4)) ? today : `${year}-12-31`, "YEAR"));
  if (first < `${dense}-01-01`) out.push(window(first, `${dense - 1}-12-31`, "ROOT"));
  // The key of the current year does not move with the day.
  return out.map((item) => ({ ...item, key: `${item.from}/${item.to.slice(0, 4)}` }));
}

/** Several years into years, a year into months, a month into 7 days, those into days; newest first. */
export function splitWindow(item: GapWindow): GapWindow[] | null {
  const out: GapWindow[] = [];
  if (item.level === "DAY" || item.from === item.to) return null;
  if (item.level === "ROOT") {
    for (let year = Number(item.from.slice(0, 4)); year <= Number(item.to.slice(0, 4)); year += 1) out.push(window([item.from, `${year}-01-01`].sort()[1]!, [item.to, `${year}-12-31`].sort()[0]!, "YEAR"));
  } else if (item.level === "YEAR") {
    for (let from = item.from; from <= item.to; ) {
      const next = day(`${from.slice(0, 7)}-01`, 32).slice(0, 7) + "-01";
      out.push(window(from, [item.to, day(next, -1)].sort()[0]!, "MONTH"));
      from = next;
    }
  } else {
    const step = item.level === "MONTH" ? 7 : 1;
    for (let from = item.from; from <= item.to; from = day(from, step)) out.push(window(from, [item.to, day(from, step - 1)].sort()[0]!, step === 7 ? "WEEK" : "DAY"));
  }
  return out.reverse();
}

export function gapState(db: CaseLawDatabase, source: CaseLawSource): GapState | null {
  return db.state<GapState>(gapKey(source));
}

/** Whether a check is under way or due (a week after the last one, a day after one that failed). */
export function gapsDue(db: CaseLawDatabase, probe: GapProbe, now: Date): boolean {
  const state = gapState(db, probe.source);
  // A pause saved by a version that waited a day after every broken connection is not waited out: the
  // portal's refused headers are read since, and the check still stood until the next afternoon (user 2026-12-29).
  const broken = /fetch failed|TIMEOUT|UND_ERR|ECONN|ETIMEDOUT/iu.test(state?.error ?? "");
  const limit = broken ? now.getTime() + BROKEN_RETRY_HOURS * 3_600_000 : Infinity;
  if (state?.retryAt && now.toISOString() < state.retryAt && Date.parse(state.retryAt) <= limit) return false;
  if (state?.finishedAt && now.getTime() - Date.parse(state.finishedAt) < GAP_INTERVAL_DAYS * 86_400_000) return false;
  return db.factsReady() && probe.ready(db);
}

/** Checks the base and downloads what is missing; true when the check is complete. */
export async function gapsPass(ctx: SyncContext, probe: GapProbe): Promise<boolean> {
  const key = gapKey(probe.source);
  let state = gapState(ctx.db, probe.source);
  if (!state || state.finishedAt) {
    const roots = await probe.roots(ctx);
    state = {
      startedAt: ctx.now().toISOString(), finishedAt: null, queue: [...roots].reverse(), open: {}, settled: state?.settled ?? {},
      counts: {}, filled: 0, unavailable: [], fails: 0, retryAt: null, error: null
    };
  }
  const run = state;
  const save = () => ctx.db.saveState(key, run);
  save();
  while (run.queue.length) {
    if (!ctx.open) return false;
    const item = run.queue[run.queue.length - 1]!;
    // Every part of a root period is behind: what it holds now is what the next check compares with.
    if (item.key in run.open) {
      run.settled[item.key] = { official: run.open[item.key]!, held: probe.held(ctx.db, item), at: ctx.now().toISOString() };
      delete run.open[item.key];
      run.queue.pop();
      save();
      continue;
    }
    const root = !item.key.startsWith("+");
    const official = await probe.count(ctx, item);
    const held = probe.held(ctx.db, item);
    if (root) run.counts[item.key] = official;
    const before = root ? run.settled[item.key] : undefined;
    const settled = before?.official === official && before.held === held && ctx.now().getTime() - (Date.parse(before.at ?? "") || 0) < DIFFERENCE_DAYS * 86_400_000;
    if (official === held || official === 0 || settled) {
      if (root) run.settled[item.key] = settled ? before! : { official, held };
      run.queue.pop();
      run.fails = 0;
      save();
      continue;
    }
    const parts = probe.split(item, official);
    if (parts) {
      if (root) run.open[item.key] = official;
      else run.queue.pop();
      // Parts are told from root periods by their key ("+").
      run.queue.push(...parts.map((part) => ({ ...part, key: `+${part.key}` })).reverse());
      run.fails = 0;
      save();
      continue;
    }
    const passed = new Set(run.unavailable);
    for (const { id, fetch } of await probe.list(ctx, item, official)) {
      if (passed.has(id) || ctx.db.holds(probe.source, id)) continue;
      if (!ctx.open) return false;
      const result = await fetch();
      if (ctx.db.holds(probe.source, id)) run.filled += 1;
      else {
        passed.add(id);
        if (run.unavailable.length < MAX_UNAVAILABLE) run.unavailable.push(id);
        // A download that failed (undefined) is asked for again by the next check; an empty record is not.
        if (result !== undefined) probe.empty?.(ctx.db, id);
      }
      run.fails = 0;
      save();
    }
    if (root) run.settled[item.key] = { official, held: probe.held(ctx.db, item), at: ctx.now().toISOString() };
    // Numbers that proved empty are not documents of the source (KIO: 37 327 shown, 476 of them empty).
    if (root && probe.empty) run.counts[item.key] = await probe.count(ctx, item);
    run.queue.pop();
    run.fails = 0;
    save();
  }
  run.finishedAt = ctx.now().toISOString();
  run.error = null;
  save();
  return true;
}

/**
 * A failed check: a broken connection is tried again with the source's next run; after three in a
 * row, or an answer that is not a connection failure, the check waits a day so that it never holds
 * up the source's own download (an hour when only the connection broke). True when the run may go on to the download.
 */
export function gapsFailed(ctx: SyncContext, source: CaseLawSource, message: string, broken: boolean): boolean {
  const state = gapState(ctx.db, source);
  const fails = (state?.fails ?? 0) + 1;
  const wait = !broken || fails >= FAILS_IN_A_ROW;
  const base: GapState = state && !state.finishedAt ? state : {
    startedAt: ctx.now().toISOString(), finishedAt: ctx.now().toISOString(), queue: [], open: {}, settled: state?.settled ?? {}, counts: {}, filled: 0, unavailable: [], fails: 0, retryAt: null, error: null
  };
  // A check that did not even start is due again after the pause, not after a week.
  const finishedAt = base.queue.length ? null : new Date(0).toISOString();
  ctx.db.saveState(gapKey(source), { ...base, finishedAt, fails: wait ? 0 : fails, error: message.slice(0, 160), retryAt: wait ? new Date(ctx.now().getTime() + (broken && !/HTTP_403|_CAPTCHA/u.test(message) ? BROKEN_RETRY_HOURS : RETRY_HOURS) * 3_600_000).toISOString() : null });
  return wait;
}

export function gapsProgress(db: CaseLawDatabase, source: CaseLawSource): string {
  const state = gapState(db, source);
  if (!state) return "";
  const done = `uzupełniono ${state.filled}` + (state.unavailable.length ? `, niezapisane ${state.unavailable.length} (puste w źródle, błąd pobrania albo to samo orzeczenie z innego źródła)` : "");
  if (state.error) return `; kontrola braków przerwana (${state.error}), ${done}${state.retryAt ? `; ponowienie po ${new Date(state.retryAt).toLocaleString("sv-SE").slice(0, 16)}` : ""}`;
  if (state.finishedAt) return `; kontrola braków ${state.finishedAt.slice(0, 10)}: w źródle ${Object.values(state.counts).reduce((sum, count) => sum + count, 0)}, ${done}`;
  const at = state.queue.at(-1);
  return `; kontrola braków trwa${at ? ` (${at.from}${at.to !== at.from ? ` – ${at.to}` : ""})` : ""}, ${done}`;
}
