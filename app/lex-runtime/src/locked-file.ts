import { open as fsOpen, rename as fsRename, rm as fsRm } from "node:fs/promises";

// On Windows another program (antivirus, the search indexer, a backup) may hold a file that was just
// written: replacing it then fails with EPERM, EACCES or EBUSY for a moment. A user could not confirm a
// document for that reason (report 2026-12-29, "Kod: EPERM"). The same operation succeeds once it is let go.
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);
const WAITS_MS = [20, 50, 100, 200, 400, 800, 1200, 1500];

/** Runs a file operation again while Windows reports the file as held (about 4 s in all). */
export async function whileHeld<T>(operation: () => Promise<T>, platform: NodeJS.Platform = process.platform, waits: readonly number[] = WAITS_MS): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (platform !== "win32" || attempt >= waits.length || !HELD.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, waits[attempt]));
    }
  }
}

export const rename = (from: string, to: string): Promise<void> => whileHeld(() => fsRename(from, to));
export const rm = (target: string, options?: Parameters<typeof fsRm>[1]): Promise<void> => whileHeld(() => fsRm(target, options));
/** A file whose former copy is still being deleted cannot be made again for a moment (EPERM). */
export const open = (...args: Parameters<typeof fsOpen>): ReturnType<typeof fsOpen> => whileHeld(() => fsOpen(...args));
