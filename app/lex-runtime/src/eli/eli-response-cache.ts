/**
 * One act, one request: the Sejm ELI answers are kept and every further use of the act reads the kept
 * copy. The file of one pleading asked ELI 527 times for 91 addresses, one act up to 24 times (live
 * pleading 2026-12-22). Calls for the same address that run side by side share one request.
 *
 * An act's data and references may change during the day (a new amendment), so they are kept for an hour;
 * the text of a published act is kept for the day. Only good answers are kept, never an error or a
 * firewall page. The download of the local law copy does not go through here: it always asks ELI.
 */
type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>;

const DATA_MS = 60 * 60 * 1000;
const TEXT_MS = 24 * 60 * 60 * 1000;
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_ENTRY_BYTES = 16 * 1024 * 1024;

type Kept = { status: number; headers: Array<[string, string]>; url: string; body: ArrayBuffer };
type Entry = { at: number; ttl: number; day: string; bytes: number; answer: Promise<Kept | null> };

/** The act's address without the host: api.sejm.gov.pl and its mirror eli.gov.pl give the same act. */
export function eliCacheKey(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const path = parsed.hostname === "api.sejm.gov.pl"
    ? /^\/eli\/acts(\/(?:DU|MP)\/\d{4}\/\d+(?:\/.*)?)$/u.exec(parsed.pathname)
    : parsed.hostname === "eli.gov.pl"
      ? /^\/api\/acts(\/(?:DU|MP)\/\d{4}\/\d+(?:\/.*)?)$/u.exec(parsed.pathname)
      : null;
  return path ? `${path[1]}${parsed.search}` : null;
}

const isText = (key: string) => /\/text(?:\.|\/)/u.test(key);
const dayOf = (at: number) => new Date(at).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });

export function cachedEliFetch(fetcher: FetchLike, now: () => number = Date.now): FetchLike {
  const entries = new Map<string, Entry>();
  let held = 0;
  const drop = (key: string, entry: Entry) => {
    if (entries.get(key) !== entry) return;
    entries.delete(key);
    held -= entry.bytes;
  };
  const respond = (kept: Kept): Response => {
    const response = new Response(kept.body.slice(0), { status: kept.status, headers: kept.headers });
    Object.defineProperty(response, "url", { value: kept.url });
    return response;
  };
  return async (input, init) => {
    const url = String(input);
    const key = (init?.method ?? "GET").toUpperCase() === "GET" ? eliCacheKey(url) : null;
    if (!key) return fetcher(url, init);
    init?.signal?.throwIfAborted();
    const at = now();
    let found = entries.get(key);
    while (found && at - found.at < found.ttl && found.day === dayOf(at)) {
      // Another caller's request that failed or was cut by its own time limit says nothing here: the first of
      // the waiting ones asks again and the others wait for it (api.sejm.gov.pl hanging, 2026-12-22).
      const kept = await found.answer.catch(() => null);
      if (kept) {
        // Most recently used last: the oldest entries go first when the memory limit is reached.
        if (entries.get(key) === found) {
          entries.delete(key);
          entries.set(key, found);
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
        return respond(kept);
      }
      init?.signal?.throwIfAborted();
      const next = entries.get(key);
      if (next === found) break;
      found = next;
    }
    if (found) drop(key, found);

    let passed: Response | null = null;
    const entry: Entry = { at, ttl: isText(key) ? TEXT_MS : DATA_MS, day: dayOf(at), bytes: 0, answer: Promise.resolve(null) };
    entry.answer = (async () => {
      const response = await fetcher(url, init);
      const type = response.headers.get("content-type") ?? "";
      const size = Number(response.headers.get("content-length") ?? 0);
      // An HTML page at a data address is the firewall's, not the act's (eli-mirror.ts).
      if (response.status !== 200 || response.redirected || size > MAX_ENTRY_BYTES || (!isText(key) && !/json/iu.test(type))) {
        passed = response;
        return null;
      }
      const body = await response.arrayBuffer();
      // The body is decoded already: its transfer headers no longer describe it.
      const headers = [...response.headers].filter(([name]) => !/^(?:content-encoding|content-length|transfer-encoding|set-cookie)$/iu.test(name));
      return { status: response.status, headers, url: response.url || url, body };
    })();
    entries.set(key, entry);
    let kept: Kept | null;
    try {
      kept = await entry.answer;
    } catch (error) {
      drop(key, entry);
      throw error;
    }
    if (!kept) {
      drop(key, entry);
      return passed!;
    }
    if (entries.get(key) === entry) {
      entry.bytes = kept.body.byteLength;
      held += entry.bytes;
      if (entry.bytes > MAX_ENTRY_BYTES) drop(key, entry);
      for (const [oldKey, old] of entries) {
        if (held <= MAX_BYTES) break;
        if (old !== entry && old.bytes) drop(oldKey, old);
      }
    }
    return respond(kept);
  };
}
