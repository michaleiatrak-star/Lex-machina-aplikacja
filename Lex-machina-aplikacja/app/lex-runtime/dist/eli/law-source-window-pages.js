const WAIT_MS = 150_000;
// The desktop window counts as present for this long after its last poll.
const PRESENT_MS = 15_000;
let nextId = 1;
const pending = new Map();
const lastPoll = new Map();
/** The desktop window asks for work: the requests for its host (or all, without a host). */
export function windowPageRequests(host, now = Date.now()) {
    if (host)
        lastPoll.set(host, now);
    else
        lastPoll.set("*", now);
    return [...pending.values()].map((item) => item.request).filter((request) => !host || request.host === host);
}
export function windowPresent(host, now = Date.now()) {
    return now - Math.max(lastPoll.get(host) ?? 0, lastPoll.get("*") ?? 0) < PRESENT_MS;
}
/** The window's answer; false for an unknown or expired request. */
export function resolveWindowPage(id, page) {
    const item = pending.get(id);
    if (!item)
        return false;
    pending.delete(id);
    clearTimeout(item.timer);
    if ("error" in page)
        item.reject(new Error(`LAW_SOURCE_WINDOW_FETCH_FAILED ${page.error.slice(0, 120)}`));
    else
        item.resolve(page);
    return true;
}
export function requestWindowPage(host, url, waitMs = WAIT_MS, capture) {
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
export function windowPageFetcher(host, fallback, present = windowPresent) {
    return async (url, init) => {
        let target;
        try {
            target = new URL(url);
        }
        catch {
            return fallback(url, init);
        }
        if (target.host !== host || !present(host) || (init?.method && init.method !== "GET"))
            return fallback(url, init);
        const page = await requestWindowPage(host, url);
        // The window follows redirects itself; the answer is the final page.
        return new Response(page.status === 204 || page.status === 304 ? null : page.body, {
            status: page.status === 0 ? 502 : page.status,
            headers: { "content-type": page.contentType || "application/octet-stream" }
        });
    };
}
