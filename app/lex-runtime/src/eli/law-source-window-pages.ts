import type { SyncFetch } from "../case-law-sync.js";

/**
 * Pages read by the application's window of a source (user 2026-12-02: RPO, Rzecznik Finansowy and
 * the UOKiK register stay at 0 although the window is open). Their bot check answers the server's
 * own requests with its check page even with the window's cookies, so the server asks the open window
 * (the user's browser, on the session the user opened) to read the page on its own site and hand it
 * back. Desktop only: the window polls GET /api/case-law/window-pages while it is open.
 */
// `capture`: the page of the document open in the source's viewer, as a picture (NIL, view only).
export type WindowPageRequest = { id: number; host: string; url: string; capture?: number };
export type WindowPage = { status: number; contentType: string; body: Uint8Array };

/**
 * Auxiliary sources read by the window when they answer the server with their check: cookies alone do
 * not pass it. Kept in step with WINDOW_PAGE_SOURCES (lex-web useLawSourceWindowPages.ts).
 */
export const WINDOW_READ_HOSTS: ReadonlySet<string> = new Set(["decisia.lexum.com", "www.ajol.info"]);
/** How long one question waits for the window; after that the user gets the source's card. */
export const WINDOW_READ_WAIT_MS = 90_000;

const WAIT_MS = 150_000;
// The desktop window counts as present for this long after its last poll.
const PRESENT_MS = 15_000;

let nextId = 1;
const pending = new Map<number, { request: WindowPageRequest; resolve: (page: WindowPage) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
const lastPoll = new Map<string, number>();

/** The desktop window asks for work: the requests for its host (or all, without a host). */
export function windowPageRequests(host: string | null, now = Date.now()): WindowPageRequest[] {
  if (host) lastPoll.set(host, now);
  else lastPoll.set("*", now);
  return [...pending.values()].map((item) => item.request).filter((request) => !host || request.host === host);
}

export function windowPresent(host: string, now = Date.now()): boolean {
  return now - Math.max(lastPoll.get(host) ?? 0, lastPoll.get("*") ?? 0) < PRESENT_MS;
}

/** The window's answer; false for an unknown or expired request. */
export function resolveWindowPage(id: number, page: { status: number; contentType: string; body: Uint8Array } | { error: string }): boolean {
  const item = pending.get(id);
  if (!item) return false;
  pending.delete(id);
  clearTimeout(item.timer);
  if ("error" in page) item.reject(new Error(`LAW_SOURCE_WINDOW_FETCH_FAILED ${page.error.slice(0, 120)}`));
  else item.resolve(page);
  return true;
}

export function requestWindowPage(host: string, url: string, waitMs = WAIT_MS, capture?: number): Promise<WindowPage> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("LAW_SOURCE_WINDOW_TIMEOUT"));
    }, waitMs);
    timer.unref?.();
    pending.set(id, { request: { id, host, url, ...(capture ? { capture } : {}) }, resolve, reject, timer });
  });
}

/**
 * A fetcher for a source behind its check: requests to `host` go through the window while it is
 * present; other hosts (and a closed window) through `fallback`.
 */
export function windowPageFetcher(host: string, fallback: SyncFetch, present: (host: string) => boolean = windowPresent): SyncFetch {
  return async (url, init) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return fallback(url, init);
    }
    if (target.host !== host || !present(host) || (init?.method && init.method !== "GET")) return fallback(url, init);
    const page = await requestWindowPage(host, url);
    // The window follows redirects itself; the answer is the final page.
    return new Response(page.status === 204 || page.status === 304 ? null : (page.body as unknown as BodyInit), {
      status: page.status === 0 ? 502 : page.status,
      headers: { "content-type": page.contentType || "application/octet-stream" }
    });
  };
}
