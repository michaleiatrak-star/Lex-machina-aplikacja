import { describe, expect, it } from "vitest";
import { cachedEliFetch, eliCacheKey } from "../src/eli/eli-response-cache.js";

const ACT = "https://api.sejm.gov.pl/eli/acts/DU/2026/468";
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const NOON = Date.parse("2026-12-22T11:00:00Z");

describe("one act, one request to ELI", () => {
  it("calls side by side and later ones share one request, the mirror's address too; each reads its own body", async () => {
    let calls = 0;
    const fetcher = cachedEliFetch(async () => { calls += 1; return json({ n: calls }); }, () => NOON);
    const answers = await Promise.all([fetcher(ACT), fetcher(ACT), fetcher(ACT)]);
    expect(await Promise.all(answers.map((answer) => answer.json()))).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }]);
    const mirrored = await fetcher("https://eli.gov.pl/api/acts/DU/2026/468");
    expect(mirrored.ok).toBe(true);
    expect(await mirrored.json()).toEqual({ n: 1 });
    expect(calls).toBe(1);
  });

  it("an act's data is asked for again after an hour and on a new day; a published text is kept for the day", async () => {
    let at = NOON, calls = 0;
    const fetcher = cachedEliFetch(async (url) => { calls += 1; return /text/.test(String(url)) ? new Response("tekst", { headers: { "content-type": "text/html" } }) : json({}); }, () => at);
    await fetcher(ACT); await fetcher(`${ACT}/text.html`);
    at += 61 * 60_000;
    await fetcher(ACT); await fetcher(`${ACT}/text.html`);
    expect(calls).toBe(3);
    at = Date.parse("2026-12-22T23:30:00Z");
    await fetcher(`${ACT}/text.html`);
    expect(calls).toBe(4);
  });

  it("an error, a firewall page and another caller's time limit are never kept", async () => {
    const queue = [() => json({}, 503), () => new Response("<html>", { headers: { "content-type": "text/html" } }), () => { throw new Error("TIMEOUT"); }, () => json({ ok: 1 })];
    let calls = 0;
    const fetcher = cachedEliFetch(async () => queue[calls++]!(), () => NOON);
    expect((await fetcher(ACT)).status).toBe(503);
    expect(await (await fetcher(ACT)).text()).toBe("<html>");
    const [first, second] = await Promise.allSettled([fetcher(ACT), fetcher(ACT)]);
    expect(first.status).toBe("rejected");
    expect(second.status).toBe("fulfilled");
    expect(calls).toBe(4);
  });

  it("after a failed shared request one of the waiting callers asks again, not all of them", async () => {
    let calls = 0;
    const fetcher = cachedEliFetch(async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 5)); if (calls === 1) throw new Error("TIMEOUT"); return json({ n: calls }); }, () => NOON);
    const answers = await Promise.allSettled([fetcher(ACT), fetcher(ACT), fetcher(ACT), fetcher(ACT)]);
    expect(answers.map((answer) => answer.status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled"]);
    expect(calls).toBe(2);
  });

  it("only an act's own address is kept: searches and other sites go through", () => {
    expect(eliCacheKey(`${ACT}/references`)).toBe("/DU/2026/468/references");
    expect(eliCacheKey("https://api.sejm.gov.pl/eli/acts/search?title=x")).toBeNull();
    expect(eliCacheKey("https://example.com/eli/acts/DU/2026/468")).toBeNull();
  });
});
