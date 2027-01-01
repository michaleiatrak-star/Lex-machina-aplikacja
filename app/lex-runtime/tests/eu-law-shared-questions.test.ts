import { describe, expect, it, vi } from "vitest";
import { euActState } from "../src/eu-law-verifier.js";

const answer = (query: string) => JSON.stringify({ results: { bindings: query.includes("act_consolidated") ? [{ c: { value: "02016R0679-20160504" } }] : [{ inforce: { value: "true" }, title: { value: "RODO" } }] } });
const server = (failFirst: number) => {
  const queries: string[] = [];
  const fetcher = async (_url: unknown, init?: { body?: unknown }) => {
    const query = new URLSearchParams(String(init?.body)).get("query")!;
    queries.push(query);
    return queries.length <= failFirst ? new Response("", { status: 504 }) : new Response(answer(query), { status: 200 });
  };
  return { queries, fetcher: fetcher as never };
};

describe("questions about an EU act", () => {
  it("are asked once for several articles, and the versions are found from the act", async () => {
    const { queries, fetcher } = server(0);
    const states = await Promise.all([1, 2, 3].map(() => euActState(fetcher, "32016R0679")));
    expect(states.map((state) => state?.consolidated.at(-1)?.celex)).toEqual(Array(3).fill("02016R0679-20160504"));
    expect(queries).toHaveLength(2);
    expect(queries[1]).toContain('resource_legal_id_celex "32016R0679"');
  });
  it("are repeated once after a gateway error, and an outage is not kept", async () => {
    expect((await euActState(server(1).fetcher, "32016R0679"))?.inForce).toBe(true);
    const down = server(2);
    await expect(euActState(down.fetcher, "32016R0679")).rejects.toThrow("504");
    expect((await euActState(down.fetcher, "32016R0679"))?.inForce).toBe(true);
  });
  it("left hanging, are asked a second time beside the first", async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const fetcher = (async (_url: unknown, init?: { body?: unknown }) => {
        const query = new URLSearchParams(String(init?.body)).get("query")!;
        asked += 1;
        if (asked === 1) return new Promise<Response>(() => undefined);
        return new Response(answer(query), { status: 200 });
      }) as never;
      const state = euActState(fetcher, "32016R0679");
      await vi.advanceTimersByTimeAsync(4_000);
      expect(asked).toBe(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect((await state)?.inForce).toBe(true);
      expect(asked).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
