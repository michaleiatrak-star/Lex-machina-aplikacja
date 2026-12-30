import os from "node:os";

/**
 * How much of the computer background work may take now. Reading old scans took every core while the user
 * worked: clicks were answered after 10-60 s and 0.8 GB of memory was left (test report of 0.2.61). The
 * share follows what the other programs and the application's own tasks use: measured before each page,
 * while the background worker itself is idle.
 */
export type Load = { cpus: number; busy: number; freeMemory: number };

const GB = 1024 ** 3;
/** Left free for the user's programs, whatever the background work needs. */
export const MEMORY_RESERVE = 1.5 * GB;
/** The other programs together take at most this much: nobody is working on the computer. */
export const IDLE_BUSY = 0.15;

/**
 * Cores for background work: 0 = wait. A quarter of the cores (at least one) always stays for the user and
 * background work never takes more than half; in powers of two, so that a small change of the load does not
 * start the worker anew. `needs`: the memory the worker is still to take (0 when it is loaded already).
 * `idleShare`: the share given while nobody uses the computer (the reading of scans takes three quarters).
 */
export function backgroundThreads({ cpus, busy, freeMemory }: Load, needs = 0, idleShare = 0.5): number {
  if (freeMemory < MEMORY_RESERVE + needs) return 0;
  const idle = cpus * (1 - Math.min(1, Math.max(0, busy)));
  if (cpus === 1) return idle > 0.75 ? 1 : 0;
  if (idleShare > 0.5 && busy <= IDLE_BUSY) return Math.max(1, Math.floor(cpus * idleShare));
  const room = Math.min(Math.floor(idle + 0.25 - Math.max(1, cpus / 4)), Math.floor(cpus / 2));
  return room < 1 ? 0 : 2 ** Math.floor(Math.log2(room));
}

function times(): { busy: number; all: number } {
  let busy = 0, all = 0;
  for (const { times: t } of os.cpus()) {
    const total = t.user + t.nice + t.sys + t.idle + t.irq;
    all += total;
    busy += total - t.idle;
  }
  return { busy, all };
}

/** The processor's load over `ms` and the free memory. */
export async function measureLoad(ms = 1_500): Promise<Load> {
  const before = times();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const after = times();
  const all = after.all - before.all;
  return { cpus: os.availableParallelism?.() ?? os.cpus().length, busy: all > 0 ? (after.busy - before.busy) / all : 0, freeMemory: os.freemem() };
}

const RECHECK_MS = 20_000;
const PATIENCE_MS = 20 * 60_000;

export type RoomOptions = { needs?: () => number; measure?: () => Promise<Load>; recheckMs?: number; patienceMs?: number; idleShare?: number; onWait?: (load: Load) => void };

/**
 * Waits until the computer has room and gives the cores to use. A processor busy for 20 minutes: one core
 * (the worker runs below normal priority); memory short for as long: BACKGROUND_WORK_DEFERRED, tried again later.
 */
export async function roomForBackground(options: RoomOptions = {}): Promise<number> {
  const { needs = () => 0, measure = measureLoad, recheckMs = RECHECK_MS, patienceMs = PATIENCE_MS, idleShare, onWait } = options;
  const started = Date.now();
  for (;;) {
    const load = await measure();
    const threads = backgroundThreads(load, needs(), idleShare);
    if (threads > 0) return threads;
    onWait?.(load);
    if (Date.now() - started >= patienceMs) {
      if (load.freeMemory >= MEMORY_RESERVE + needs()) return 1;
      throw new Error("BACKGROUND_WORK_DEFERRED: too little free memory");
    }
    await new Promise((resolve) => setTimeout(resolve, recheckMs));
  }
}
