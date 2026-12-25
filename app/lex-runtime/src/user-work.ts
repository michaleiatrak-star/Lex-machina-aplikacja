import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const LONGEST_HOLD_MS = 2 * 60 * 60_000;

/**
 * What the office asked for (chat, pleading, OCR, detection of personal data, anonymization, login) goes
 * before the application's own work: building and indexing the rulings, checking the acts in ELI, reading
 * old scans, the search by meaning (user 2026-12-25). While a task runs, that work stops at its next step
 * (a request, a page, a portion of documents) and goes on after it.
 *
 * Only work marked with background() waits in idle(): the same readers also serve a chat that needs an act
 * or a ruling now, and waiting there would be the task waiting for itself.
 */
export class UserWork {
  private running = 0;
  private readonly waiting = new Set<() => void>();
  private readonly context = new AsyncLocalStorage<true>();
  private release: NodeJS.Timeout | null = null;
  private expired = false;

  constructor(
    /** Tasks following one another without a break (a server with many users) hold the background work at most this long. */
    private readonly longestHoldMs = LONGEST_HOLD_MS,
    /** Checked by the OCR worker between pages; exists only while background work is held. */
    readonly pauseFile = path.join(os.tmpdir(), `lex-background-pause-${process.pid}-${randomBytes(6).toString("hex")}`)
  ) {}

  /** A task of the user starts; the returned function (safe to call twice) ends it. */
  begin(): () => void {
    this.running += 1;
    if (this.running === 1) {
      this.writePause(true);
      this.release = setTimeout(() => {
        this.expired = true;
        this.resume();
      }, this.longestHoldMs);
      this.release.unref?.();
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.running -= 1;
      if (this.running > 0) return;
      if (this.release) clearTimeout(this.release);
      this.release = null;
      this.expired = false;
      this.resume();
    };
  }

  async during<T>(work: () => Promise<T>): Promise<T> {
    const end = this.begin();
    try {
      return await work();
    } finally {
      end();
    }
  }

  /** Whether the application's own work is to wait now. */
  paused(): boolean {
    return this.running > 0 && !this.expired;
  }

  /** Marks the application's own work: its steps wait in idle(). */
  background<T>(work: () => T): T {
    return this.context.run(true, work);
  }

  inBackground(): boolean {
    return this.context.getStore() === true;
  }

  /** Between steps of background work: waits while a task runs; at once for anything else. */
  async idle(): Promise<void> {
    while (this.inBackground() && this.paused()) await new Promise<void>((resolve) => this.waiting.add(resolve));
  }

  private resume(): void {
    this.writePause(false);
    const waiting = [...this.waiting];
    this.waiting.clear();
    for (const wake of waiting) wake();
  }

  private writePause(on: boolean): void {
    try {
      if (on) writeFileSync(this.pauseFile, "");
      else rmSync(this.pauseFile, { force: true });
    } catch (error) {
      // Without the file the OCR of old scans only runs alongside; the task still runs.
      process.stderr.write(`BACKGROUND_PAUSE_FILE_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
    }
  }
}

export const userWork = new UserWork();

process.once("exit", () => {
  try {
    rmSync(userWork.pauseFile, { force: true });
  } catch {
    // nothing to clean
  }
});

/** Requests that are a task of the office (the rest only shows or saves something). */
export function isUserTask(method: string, requestPath: string): boolean {
  return method === "POST" && (
    /^\/api\/(?:sessions\/execute|auth\/login)$/u.test(requestPath) ||
    /^\/api\/documents\/(?:ingest|review|[^/]+\/(?:detect|correct|finalize|pages\/[^/]+\/(?:vision-read|text)))$/u.test(requestPath) ||
    /^\/api\/cases\/[^/]+\/files\/[^/]+\/(?:(?:members\/[^/]+\/)?process|deanonymize|anonymized-docx)$/u.test(requestPath) ||
    /^\/api\/cases\/[^/]+\/documents\/[^/]+\/anonymized\//u.test(requestPath) ||
    /^\/api\/deanonymization\/(?:preview|finalize)$/u.test(requestPath)
  );
}
