import type { SyncFetch } from "../case-law-sync.js";
import { openCheckBrowser, waitForCheck, type CheckBrowser, type CheckBrowserDeps } from "./check-browser.js";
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
const VISIBLE_MS = 5 * 60_000;

export type CheckedSourceFetcher = SyncFetch & { close(): Promise<void>; route: CheckedRoute };
type Deps = CheckBrowserDeps & { open?: typeof openCheckBrowser; headlessMs?: number; visibleMs?: number };

// One visible window per source at a time; it outlives the run that opened it.
type VisibleWindow = { work: Promise<void>; confirm: () => void };
const visibleWindows = new Map<string, VisibleWindow>();

export function visibleCheckWindowOpen(host: string): boolean {
  return visibleWindows.has(host);
}

/**
 * The visible window of the system browser on the source, for the user to pass its check: closed by
 * itself once the source answers, or when the user confirms with "Gotowe" in the application, which
 * takes the window's session as it is (as sn.pl's window). False when no browser could start.
 */
export async function openCheckWindow(source: CheckedSource, deps: Deps = {}): Promise<boolean> {
  if (visibleWindows.has(source.host)) return true;
  const browser = await (deps.open ?? openCheckBrowser)(source.url, source.host, false, deps);
  if (!browser) return false;
  if (visibleWindows.has(source.host)) {
    await browser.close();
    return true;
  }
  let confirmed = false;
  const work = (async () => {
    try {
      if (await waitForCheck(browser, (html) => !source.isCheck(html), deps.visibleMs ?? VISIBLE_MS, 3_000, () => confirmed)) {
        const { cookie, userAgent } = await browser.session();
        if (cookie) setLawSourceSession(source.host, cookie, userAgent);
      }
    } finally {
      await browser.close();
    }
  })()
    .catch(() => undefined)
    .finally(() => visibleWindows.delete(source.host));
  visibleWindows.set(source.host, { work, confirm: () => (confirmed = true) });
  return true;
}

/** "Gotowe": the open window's session taken and the window closed; whether a session is now held. */
export async function confirmCheckWindow(host: string): Promise<{ ready: boolean; open: boolean }> {
  const item = visibleWindows.get(host);
  if (!item) return { ready: lawSourceSessionHeaders(host) !== null, open: false };
  item.confirm();
  await item.work;
  return { ready: lawSourceSessionHeaders(host) !== null, open: true };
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
      if (!source.refusesServer) throw error;
      route.refused += 1;
      return { ...refusal, error };
    }
    if (source.refusesServer && REFUSED_STATUS.has(response.status)) {
      route.refused += 1;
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
    void openCheckWindow(source, deps).catch(() => false);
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
    if (reader?.alive()) {
      const page = await viaBrowser(reader, url, init);
      if (!source.isCheck(page.text)) return asResponse(page.status, page.text);
      await reader.close();
      reader = null;
    }
    const first = await direct(url, init);
    if (!blocked(first)) return fromDirect(first);
    // The user is passing the check in the visible window: the run waits for it.
    if (visibleWindows.has(source.host)) return asResponse(CHECK_WAITING_STATUS, "");
    const headless = source.visibleOnly ? null : await open(source.url, source.host, true, deps);
    if (!headless && first.refused) {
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
    await open?.close();
  };
  return fetcher;
}
