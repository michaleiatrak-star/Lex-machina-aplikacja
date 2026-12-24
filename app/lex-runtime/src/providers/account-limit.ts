import type { ProviderId } from "./types.js";

// How much of the account's limit is used, as Claude's client last said it (its `rate_limit_event`):
// shown before a long work starts, not only when the limit has stopped one (test report of 0.2.61).

export type AccountLimit = { status: "allowed" | "allowed_warning" | "rejected"; utilization?: number; resetsAt?: string };

const latest = new Map<ProviderId, AccountLimit>();

/** The last limit notice in a client's printout; null when it has none. */
export function limitIn(stdout: string): AccountLimit | null {
  let found: AccountLimit | null = null;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.includes('"rate_limit_event"')) continue;
    try {
      const info = (JSON.parse(line) as { type?: string; rate_limit_info?: Record<string, unknown> }).rate_limit_info;
      const status = info?.status;
      if (status !== "allowed" && status !== "allowed_warning" && status !== "rejected") continue;
      const used = info!.utilization;
      const resets = info!.resetsAt;
      found = {
        status,
        // A share or a percentage: the client's documentation does not say which.
        ...(typeof used === "number" && used >= 0 ? { utilization: Math.min(1, used > 1.5 ? used / 100 : used) } : {}),
        ...(typeof resets === "number" && resets > 0 ? { resetsAt: new Date(resets < 1e12 ? resets * 1000 : resets).toISOString() } : {})
      };
    } catch {
      // A cut line says nothing of the limit.
    }
  }
  return found;
}

export function noteAccountLimit(provider: ProviderId, stdout: string): void {
  const limit = limitIn(stdout);
  if (limit) latest.set(provider, limit);
}

/** Worth saying before a work starts: the client's own warning or four fifths used, until the limit renews. */
export function accountLimit(provider: ProviderId, now = new Date()): AccountLimit | null {
  const limit = latest.get(provider);
  if (!limit) return null;
  if (limit.resetsAt && limit.resetsAt <= now.toISOString()) {
    latest.delete(provider);
    return null;
  }
  return limit.status !== "allowed" || (limit.utilization ?? 0) >= 0.8 ? limit : null;
}
