import { open, stat } from "node:fs/promises";

/**
 * Whether the disk holding a database answers, asked outside the runtime's only thread. SQLite reads
 * on that thread: an external or sleeping disk that stopped answering held every request, the sign-in
 * included, for more than 120 s (user 2026-12-23: the bases on D:, "disk I/O error", os error 10060).
 */
export type DiskRead = (files: readonly string[]) => Promise<void>;

/** One block at a random place of each file: a fixed one would come from the system's memory. */
const readBlock: DiskRead = async (files) => {
  for (const file of files) {
    const size = (await stat(file)).size;
    if (!size) continue;
    const handle = await open(file, "r");
    try {
      await handle.read(Buffer.alloc(4096), 0, 4096, Math.floor(Math.random() * Math.max(1, size - 4096)));
    } finally {
      await handle.close();
    }
  }
};

export class DiskWatch {
  private silentSince: number | null = null;
  private pending: Promise<boolean> | null = null;
  private lastAnswer = 0;

  constructor(private readonly files: () => readonly string[], private readonly read: DiskRead = readBlock, private readonly waitMs = 3_000) {}

  /** False from an unanswered read until the disk answers again. */
  get answers(): boolean {
    return this.silentSince === null;
  }

  /** Asks the disk (at most once per `freshMs`); one read at a time, so a silent disk holds one thread. */
  async check(freshMs = 0): Promise<boolean> {
    if (this.answers && freshMs && Date.now() - this.lastAnswer < freshMs) return true;
    this.pending ??= this.ask().finally(() => {
      this.pending = null;
    });
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), this.waitMs);
    });
    const answered = await Promise.race([this.pending, late]);
    clearTimeout(timer);
    if (!answered && this.silentSince === null) {
      this.silentSince = Date.now();
      process.stderr.write("LEX_CASE_LAW_DISK:NOT_ANSWERING\n");
    }
    return answered;
  }

  private async ask(): Promise<boolean> {
    try {
      await this.read(this.files());
    } catch {
      return false;
    }
    this.lastAnswer = Date.now();
    if (this.silentSince !== null) process.stderr.write(`LEX_CASE_LAW_DISK:ANSWERS_AGAIN:${Math.round((Date.now() - this.silentSince) / 1000)}s\n`);
    this.silentSince = null;
    return true;
  }
}
