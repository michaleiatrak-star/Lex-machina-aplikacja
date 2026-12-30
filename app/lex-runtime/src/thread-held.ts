/**
 * How long the runtime's only thread stood still: a statement over a large base, a silent disk or a
 * computer put to sleep. Every open connection breaks then, whatever the server (user 2026-12-30:
 * CBOSA, KNF, URE and NIL within twenty minutes, each named as a source that breaks connections).
 */
const TICK_MS = 1_000;
export const HELD_MS = 15_000;

export class ThreadWatch {
  private last = Date.now();
  private heldUntil = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly report: (ms: number) => void = () => undefined, private readonly clock: () => number = Date.now) {
    this.last = clock();
  }

  start(): void {
    this.last = this.clock();
    this.timer ??= setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(): void {
    const now = this.clock();
    const held = now - this.last - TICK_MS;
    this.last = now;
    if (held < HELD_MS) return;
    this.heldUntil = now;
    this.report(held);
  }

  /** Whether the thread stood still at any time since then: a request of that time failed because of it. */
  heldSince(time: number): boolean {
    // The failure may be heard of before the watch's own timer runs.
    if (this.timer) this.tick();
    return this.heldUntil > time;
  }
}

export const threadWatch = new ThreadWatch((ms) => process.stderr.write(`LEX_THREAD_HELD:${Math.round(ms / 1000)}s\n`));
