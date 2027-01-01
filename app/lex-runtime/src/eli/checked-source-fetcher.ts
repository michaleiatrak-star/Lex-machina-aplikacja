import type { SyncFetch } from "../case-law-sync.js";
import { findCheckBrowser, openCheckBrowser, waitForCheck, type CheckBrowser, type CheckBrowserDeps } from "./check-browser.js";
import { lawSourceSessionHeaders, setLawSourceSession } from "./law-source-sessions.js";

/**
 * Requests to a source behind a bot check (BIP RPO, Rzecznik Finansowy: Imperva), in the order
 * sn.pl's are tried (sn-captcha-auto.mjs): the server's own request with the session held for the
 * source; on the check's page, the system browser headless passes the check and its session is kept;
 * if the source still refuses the server's requests, that headless browser reads the pages until the
 * run ends. Only when headless does not pass: a visible window of the system browser for the user,
 * closed by itself once the source answers. Never the application's own window.
 */
export type CheckedSource = {
  host: string;
  /** The page the browser opens to pass the check. */
  url: string;
  /** The check's own page, not the source's. */
  isCheck: (html: string) => boolean;
  /**
   * A check a person passes (the courts' portal's picture code): no headless attempt, the visible
   * window at once. Nothing tries to solve it automatically.
   */
  visibleOnly?: boolean;
  /**
   * The source drops the server's connections (CBOSA: reset, 502/503 mid-exchange): such a failure is
   * read like the check's page, and the browser's tab reads the pages, a form's POST included.
   */
  refusesServer?: boolean;
};

/** Which way the run's requests to a source went: the server's own fetch or the browser's tab. */
export type CheckedRoute = { direct: number; browser: number; refused: number };
const REFUSED_STATUS = new Set([403, 502, 503]);

export const CHECK_WAITING_STATUS = 403;
const HEADLESS_MS = 60_000;
/** Five minutes closed the window before the user came to it, and "Gotowe" then found no session (user 2026-12-29). */
const VISIBLE_MS = 15 * 60_000;

export type CheckedSourceFetcher = SyncFetch & { close(): Promise<void>; route: CheckedRoute };
type Deps = CheckBrowserDeps & { open?: typeof openCheckBrowser; headlessMs?: number; visibleMs?: number; /** Nobody asked for this run: a check only a person passes is left alone, no window opens. */ quiet?: boolean };

// One visible window per source at a time; it outlives the run that opened it.
type VisibleWindow = { work: Promise<void>; confirm: () => void };
const visibleWindows = new Map<string, VisibleWindow>();
// Opening in progress: the run and the settings screen ask for the window at the same moment (user
// 2026-12-09: the window opened and the second request reported "no Edge or Chrome found").
// The page each source last refused. A check may guard only some pages (the courts' portal asks for its
// picture code at a ruling's text, not at the search): a window on another page finds no check there and
// closes at once, before the user sees it (user 2027-01-01).
const refusedPages = new Map<string, string>();
const openingWindows = new Map<string, Promise<CheckWindowOpening>>();
// Hosts that dropped the server's own connections in this run of the application: once the user
// passes the check, the window stays open and its tab reads the pages (a session cookie alone does
// not help a source that resets the server's connections).
const refusingHosts = new Set<string>();
type KeptReader = { browser: CheckBrowser; timer: NodeJS.Timeout };
const keptReaders = new Map<string, KeptReader>();
const KEPT_MS = 30 * 60_000;

export function visibleCheckWindowOpen(host: string): boolean {
  return visibleWindows.has(host);
}

/** A connection the source dropped (reset, closed mid-exchange), not a missing network or name. */
export function droppedConnection(error: unknown): boolean {
  const codes: string[] = [];
  for (let item: unknown = error, depth = 0; item && depth < 4; item = (item as { cause?: unknown }).cause, depth += 1) {
    const value = item as { code?: unknown; message?: unknown };
    codes.push(String(value.code ?? ""), String(value.message ?? ""));
  }
  return /ECONNRESET|EPIPE|UND_ERR_SOCKET|other side closed|socket hang up|ECONNABORTED/iu.test(codes.join(" "));
}

function keepReader(host: string, browser: CheckBrowser): void {
  const held = keptReaders.get(host);
  if (held) clearTimeout(held.timer);
  const timer = setTimeout(() => {
    keptReaders.delete(host);
    void browser.close().catch(() => undefined);
  }, KEPT_MS);
  timer.unref?.();
  keptReaders.set(host, { browser, timer });
}

function takeReader(host: string): CheckBrowser | null {
  const held = keptReaders.get(host);
  if (!held) return null;
  keptReaders.delete(host);
  clearTimeout(held.timer);
  return held.browser.alive() ? held.browser : null;
}

/** Why no window: no Edge or Chrome on the computer, or the browser did not start in time. */
export type CheckWindowOpening = { open: boolean; reason?: "NO_BROWSER" | "START_FAILED" };

/**
 * The visible window of the system browser on the source, for the user to pass its check: closed by
 * itself once the source answers, or when the user confirms with "Gotowe" in the application, which
 * takes the window's session as it is (as sn.pl's window). For a source that drops the server's own
 * connections the window stays open after the check and reads the pages.
 */
export async function openCheckWindowWithReason(source: CheckedSource, deps: Deps = {}): Promise<CheckWindowOpening> {
  if (visibleWindows.has(source.host)) return { open: true };
  const pending = openingWindows.get(source.host);
  if (pending) return pending;
  const opening = startCheckWindow(source, deps).finally(() => openingWindows.delete(source.host));
  openingWindows.set(source.host, opening);
  return opening;
}

/** As openCheckWindowWithReason: whether the window is open. */
export async function openCheckWindow(source: CheckedSource, deps: Deps = {}): Promise<boolean> {
  return (await openCheckWindowWithReason(source, deps)).open;
}

async function startCheckWindow(source: CheckedSource, deps: Deps): Promise<CheckWindowOpening> {
  const browser = await (deps.open ?? openCheckBrowser)(refusedPages.get(source.host) ?? source.url, source.host, false, deps);
  if (!browser) {
    const executable = deps.executable === undefined ? findCheckBrowser() : deps.executable;
    return { open: false, reason: executable ? "START_FAILED" : "NO_BROWSER" };
  }
  let confirmed = false;
  const work = (async () => {
    let keep = false;
    try {
      if (await waitForCheck(browser, (html) => !source.isCheck(html), deps.visibleMs ?? VISIBLE_MS, 3_000, () => confirmed)) {
        // The page may still be loading after the check: a session not read at once is read again.
        let session = await browser.session().catch(() => null);
        if (!session?.cookie && browser.alive()) {
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          session = await browser.session().catch(() => session);
        }
        if (session?.cookie) setLawSourceSession(source.host, session.cookie, session.userAgent);
        refusedPages.delete(source.host);
        keep = refusingHosts.has(source.host) && browser.alive();
      }
    } finally {
      if (keep) keepReader(source.host, browser);
      else await browser.close();
    }
  })()
    .catch(() => undefined)
    .finally(() => visibleWindows.delete(source.host));
  visibleWindows.set(source.host, { work, confirm: () => (confirmed = true) });
  return { open: true };
}

/** "Gotowe": the open window's session taken (the window closed, or kept to read); whether a session is now held. */
export async function confirmCheckWindow(host: string): Promise<{ ready: boolean; open: boolean }> {
  const item = visibleWindows.get(host);
  // open: false with no session: the window was closed before the check was passed.
  if (!item) return { ready: lawSourceSessionHeaders(host) !== null || keptReaders.has(host), open: false };
  item.confirm();
  await item.work;
  return { ready: lawSourceSessionHeaders(host) !== null || keptReaders.has(host), open: true };
}

function asResponse(status: number, body: string | Uint8Array<ArrayBuffer>, contentType = "text/html; charset=utf-8"): Response {
  return new Response(status === 204 || status === 304 ? null : body, { status: status === 0 ? 502 : status, headers: { "content-type": contentType } });
}

/** The request as the browser's tab sends it: a text body only (a form's fields). */
function browserRequest(init: RequestInit | undefined): { method?: string; headers?: Record<string, string>; body?: string } {
  const body = init?.body;
  return {
    ...(init?.method ? { method: init.method } : {}),
    headers: headersOf(init),
    ...(typeof body === "string" ? { body } : body instanceof URLSearchParams ? { body: body.toString() } : {})
  };
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init?.headers).forEach((value, name) => {
    out[name] = value;
  });
  return out;
}

export function checkedSourceFetcher(source: CheckedSource, fallback: SyncFetch, deps: Deps = {}): CheckedSourceFetcher {
  const open = deps.open ?? openCheckBrowser;
  let reader: CheckBrowser | null = null;
  const passed = (html: string) => !source.isCheck(html);

  const route: CheckedRoute = { direct: 0, browser: 0, refused: 0 };
  const refusal = { status: 0, text: "", bytes: new Uint8Array(0), contentType: "text/html", refused: true as boolean, error: undefined as unknown };
  const direct = async (url: string, init: RequestInit | undefined) => {
    let response: Response;
    try {
      response = await fallback(url, { ...init, headers: { ...headersOf(init), ...(lawSourceSessionHeaders(source.host) ?? {}) } });
    } catch (error) {
      // A dropped connection is the source refusing the server (F5, Imperva), for every checked source.
      if (!source.refusesServer && !droppedConnection(error)) throw error;
      route.refused += 1;
      refusingHosts.add(source.host);
      return { ...refusal, error };
    }
    if (source.refusesServer && REFUSED_STATUS.has(response.status)) {
      route.refused += 1;
      refusingHosts.add(source.host);
      await response.arrayBuffer().catch(() => undefined);
      return { ...refusal, status: response.status };
    }
    // The bytes as the source sent them: a PDF or a Windows-1250 CSV read as UTF-8 text and sent on
    // came out broken (2026-12-08: the UOKiK register's CSV as "Sďż˝d", the same for RF's PDFs).
    const bytes = new Uint8Array(await response.arrayBuffer());
    const text = new TextDecoder("utf-8").decode(bytes.subarray(0, 200_000));
    return { status: response.status, text, bytes, contentType: response.headers.get("content-type") ?? "text/html", refused: false, error: undefined as unknown };
  };
  const blocked = (answer: { text: string; refused: boolean }) => answer.refused || source.isCheck(answer.text);
  const fromDirect = (answer: { status: number; bytes: Uint8Array<ArrayBuffer>; contentType: string }) => {
    route.direct += 1;
    return asResponse(answer.status, answer.bytes, answer.contentType);
  };
  const viaBrowser = async (browser: CheckBrowser, url: string, init: RequestInit | undefined) => {
    const page = await browser.fetchPage(url, browserRequest(init));
    if (!source.isCheck(page.text)) route.browser += 1;
    return page;
  };

  const keepSession = async (browser: CheckBrowser) => {
    const { cookie, userAgent } = await browser.session();
    if (cookie) setLawSourceSession(source.host, cookie, userAgent);
  };

  const openVisible = () => {
    if (deps.quiet) return;
    void openCheckWindowWithReason(source, deps).catch(() => undefined);
  };

  const fetcher = (async (url: string, init?: RequestInit) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      return fallback(url, init);
    }
    const method = (init?.method ?? "GET").toUpperCase();
    // A form's POST goes through the browser only for a source that drops the server's connections (CBOSA's search).
    if (target.hostname !== source.host || (method !== "GET" && !(source.refusesServer && method === "POST"))) return fallback(url, init);
    // The window the user passed the check in, kept to read for a source that drops the server's connections.
    if (!reader?.alive()) reader = takeReader(source.host) ?? reader;
    if (reader?.alive()) {
      const page = await viaBrowser(reader, url, init);
      if (!source.isCheck(page.text)) return asResponse(page.status, page.text);
      await reader.close();
      reader = null;
    }
    const first = await direct(url, init);
    if (!blocked(first)) return fromDirect(first);
    // Only a page that showed the check: a dropped connection says nothing about the page.
    if (source.visibleOnly && !first.refused) refusedPages.set(source.host, url);
    // The user is passing the check in the visible window: the run waits for it.
    if (visibleWindows.has(source.host)) return asResponse(CHECK_WAITING_STATUS, "");
    const headless = source.visibleOnly ? null : await open(source.url, source.host, true, deps);
    if (!headless && first.refused && !source.visibleOnly) {
      // No system browser: the server's own failure as it was (its diagnosis, its status), no window to wait for.
      if (first.error !== undefined) throw first.error;
      return asResponse(first.status, first.bytes, first.contentType);
    }
    if (!headless) {
      openVisible();
      return asResponse(CHECK_WAITING_STATUS, "");
    }
    const held = lawSourceSessionHeaders(source.host)?.cookie;
    if (held) {
      await headless.setCookies(held);
      await headless.reload();
    }
    if (!(await waitForCheck(headless, passed, deps.headlessMs ?? HEADLESS_MS))) {
      await headless.close();
      openVisible();
      return asResponse(CHECK_WAITING_STATUS, "");
    }
    await keepSession(headless).catch(() => undefined);
    const again = await direct(url, init);
    if (!blocked(again)) {
      await headless.close();
      return fromDirect(again);
    }
    // The source refuses the server's own requests even with the session: the headless browser reads.
    reader = headless;
    const page = await viaBrowser(reader, url, init);
    return asResponse(source.isCheck(page.text) ? CHECK_WAITING_STATUS : page.status, page.text);
  }) as CheckedSourceFetcher;
  fetcher.route = route;
  fetcher.close = async () => {
    const open = reader;
    reader = null;
    // A visible window stays for the next run (closed after KEPT_MS unused); a headless one closes.
    if (open?.visible && open.alive()) keepReader(source.host, open);
    else await open?.close();
  };
  return fetcher;
}
