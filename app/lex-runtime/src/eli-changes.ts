// Task 08.4b: acts changed in ELI since the last check (`/eli/changes/acts?since=`) instead of a
// per-act relations check every day. An act whose own record, consolidated text or amending acts
// changed is checked now; every act is still checked in full once a week.
import type { CoreLawFetch } from "./core-law-index.js";
import { withEliMirror } from "./eli/eli-mirror.js";

const ELI_API = "https://api.sejm.gov.pl/eli";
const PAGE = 500;
const MAX_PAGES = 20;

export type EliChangedAct = {
  ELI: string;
  changeDate?: string;
  title?: string;
  references?: Record<string, Array<{ id?: string }>>;
};

// Relations that mean the tracked act's text or its consolidated text is no longer the latest.
const AFFECTING = ["Akty zmienione", "Tekst jednolity dla aktu", "Akty uchylone", "Akty uznane za uchylone", "Sprostowanie", "Orzeczenie TK"];

/** "2026-11-20T09:25:48" form (the API refuses an ISO string with milliseconds or a zone). */
export function eliSince(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 19);
}

export async function fetchEliChanges(since: string, fetcher: CoreLawFetch, timeoutMs = 30_000): Promise<EliChangedAct[]> {
  const items: EliChangedAct[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = `${ELI_API}/changes/acts?since=${encodeURIComponent(since)}&limit=${PAGE}&offset=${page * PAGE}`;
    const reply = await withEliMirror(fetcher as never)(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    if (!reply.ok) throw new Error(`ELI_CHANGES_HTTP_${reply.status}`);
    const body = (await reply.json()) as { items?: EliChangedAct[]; totalCount?: number };
    if (!Array.isArray(body.items)) throw new Error("ELI_CHANGES_FORMAT");
    const batch = body.items;
    items.push(...batch);
    if (batch.length < PAGE || items.length >= (body.totalCount ?? 0)) break;
  }
  return items;
}

/**
 * Tracked acts (map ELI, its current consolidated ELI and its base acts) touched by the changed records. An amending
 * act names the base act, not the consolidated text the copy holds: without the base acts the list showed 18 of the 29
 * acts a full check found amended within a week, with them all 29 (2027-01-01).
 */
export function affectedTrackedActs(changed: EliChangedAct[], tracked: Array<{ eli: string; currentEli?: string | undefined; baseElis?: readonly string[] | undefined }>): string[] {
  const owner = new Map<string, Set<string>>();
  for (const act of tracked) {
    for (const eli of [act.eli, act.currentEli, ...(act.baseElis ?? [])]) {
      if (eli) owner.set(eli, (owner.get(eli) ?? new Set()).add(act.eli));
    }
  }
  const hit = new Set<string>();
  for (const item of changed) {
    for (const own of owner.get(item.ELI) ?? []) hit.add(own);
    for (const key of AFFECTING) {
      for (const ref of item.references?.[key] ?? []) {
        for (const target of (ref.id ? owner.get(ref.id) : undefined) ?? []) hit.add(target);
      }
    }
  }
  return [...hit];
}

// Some records carry a day alone ("2026-12-28T00:00:00"): asked from the last check's hour they would be missed. The
// list is asked from two days earlier, and what was seen then is left out.
const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;

export function sinceWithOverlap(since: string): string {
  return eliSince(new Date(Date.parse(`${since}Z`) - OVERLAP_MS));
}

const seenKey = (item: EliChangedAct): string => item.changeDate ?? "";

export function unseenChanges(changed: EliChangedAct[], seen: Record<string, string> = {}): EliChangedAct[] {
  return changed.filter((item) => seen[item.ELI] !== seenKey(item));
}

export function seenChanges(changed: EliChangedAct[]): Record<string, string> {
  return Object.fromEntries(changed.map((item) => [item.ELI, seenKey(item)]));
}

/** The next "since": the latest change seen, never later than the moment the check started. */
export function nextEliSince(changed: EliChangedAct[], startedAt: string): string {
  const latest = changed.map((item) => item.changeDate ?? "").filter(Boolean).sort().at(-1);
  return latest && latest < startedAt ? latest : startedAt;
}
