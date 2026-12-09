import { openCheckBrowser, waitForCheck } from "./check-browser.js";
import { lawSourceSessionHeaders, setLawSourceSession } from "./law-source-sessions.js";
const REFUSED_STATUS = new Set([403, 502, 503]);
export const CHECK_WAITING_STATUS = 403;
const HEADLESS_MS = 60_000;
const VISIBLE_MS = 5 * 60_000;
const visibleWindows = new Map();
export function visibleCheckWindowOpen(host) {
    return visibleWindows.has(host);
}
/**
 * The visible window of the system browser on the source, for the user to pass its check: closed by
 * itself once the source answers, or when the user confirms with "Gotowe" in the application, which
 * takes the window's session as it is (as sn.pl's window). False when no browser could start.
 */
export async function openCheckWindow(source, deps = {}) {
    if (visibleWindows.has(source.host))
        return true;
    const browser = await (deps.open ?? openCheckBrowser)(source.url, source.host, false, deps);
    if (!browser)
        return false;
    if (visibleWindows.has(source.host)) {
        await browser.close();
        return true;
    }
    let confirmed = false;
    const work = (async () => {
        try {
            if (await waitForCheck(browser, (html) => !source.isCheck(html), deps.visibleMs ?? VISIBLE_MS, 3_000, () => confirmed)) {
                const { cookie, userAgent } = await browser.session();
                if (cookie)
                    setLawSourceSession(source.host, cookie, userAgent);
            }
        }
        finally {
            await browser.close();
        }
    })()
        .catch(() => undefined)
        .finally(() => visibleWindows.delete(source.host));
    visibleWindows.set(source.host, { work, confirm: () => (confirmed = true) });
    return true;
}
/** "Gotowe": the open window's session taken and the window closed; whether a session is now held. */
export async function confirmCheckWindow(host) {
    const item = visibleWindows.get(host);
    if (!item)
        return { ready: lawSourceSessionHeaders(host) !== null, open: false };
    item.confirm();
    await item.work;
    return { ready: lawSourceSessionHeaders(host) !== null, open: true };
}
function asResponse(status, body, contentType = "text/html; charset=utf-8") {
    return new Response(status === 204 || status === 304 ? null : body, { status: status === 0 ? 502 : status, headers: { "content-type": contentType } });
}
/** The request as the browser's tab sends it: a text body only (a form's fields). */
function browserRequest(init) {
    const body = init?.body;
    return {
        ...(init?.method ? { method: init.method } : {}),
        headers: headersOf(init),
        ...(typeof body === "string" ? { body } : body instanceof URLSearchParams ? { body: body.toString() } : {})
    };
}
function headersOf(init) {
    const out = {};
    new Headers(init?.headers).forEach((value, name) => {
        out[name] = value;
    });
    return out;
}
export function checkedSourceFetcher(source, fallback, deps = {}) {
    const open = deps.open ?? openCheckBrowser;
    let reader = null;
    const passed = (html) => !source.isCheck(html);
    const route = { direct: 0, browser: 0, refused: 0 };
    const refusal = { status: 0, text: "", bytes: new Uint8Array(0), contentType: "text/html", refused: true, error: undefined };
    const direct = async (url, init) => {
        let response;
        try {
            response = await fallback(url, { ...init, headers: { ...headersOf(init), ...(lawSourceSessionHeaders(source.host) ?? {}) } });
        }
        catch (error) {
            if (!source.refusesServer)
                throw error;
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
        return { status: response.status, text, bytes, contentType: response.headers.get("content-type") ?? "text/html", refused: false, error: undefined };
    };
    const blocked = (answer) => answer.refused || source.isCheck(answer.text);
    const fromDirect = (answer) => {
        route.direct += 1;
        return asResponse(answer.status, answer.bytes, answer.contentType);
    };
    const viaBrowser = async (browser, url, init) => {
        const page = await browser.fetchPage(url, browserRequest(init));
        if (!source.isCheck(page.text))
            route.browser += 1;
        return page;
    };
    const keepSession = async (browser) => {
        const { cookie, userAgent } = await browser.session();
        if (cookie)
            setLawSourceSession(source.host, cookie, userAgent);
    };
    const openVisible = () => {
        void openCheckWindow(source, deps).catch(() => false);
    };
    const fetcher = (async (url, init) => {
        let target;
        try {
            target = new URL(url);
        }
        catch {
            return fallback(url, init);
        }
        const method = (init?.method ?? "GET").toUpperCase();
        // A form's POST goes through the browser only for a source that drops the server's connections (CBOSA's search).
        if (target.hostname !== source.host || (method !== "GET" && !(source.refusesServer && method === "POST")))
            return fallback(url, init);
        if (reader?.alive()) {
            const page = await viaBrowser(reader, url, init);
            if (!source.isCheck(page.text))
                return asResponse(page.status, page.text);
            await reader.close();
            reader = null;
        }
        const first = await direct(url, init);
        if (!blocked(first))
            return fromDirect(first);
        // The user is passing the check in the visible window: the run waits for it.
        if (visibleWindows.has(source.host))
            return asResponse(CHECK_WAITING_STATUS, "");
        const headless = source.visibleOnly ? null : await open(source.url, source.host, true, deps);
        if (!headless && first.refused) {
            // No system browser: the server's own failure as it was (its diagnosis, its status), no window to wait for.
            if (first.error !== undefined)
                throw first.error;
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
    });
    fetcher.route = route;
    fetcher.close = async () => {
        const open = reader;
        reader = null;
        await open?.close();
    };
    return fetcher;
}
