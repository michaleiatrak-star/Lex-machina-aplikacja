import { describe, expect, it, vi } from "vitest";
import { ProviderGateway, ProviderRegistry, executionAbort } from "../src/providers/gateway.js";
import { RECONNECT_LIMIT_MS, connectionListener, isConnectionLoss, withReconnect, type ConnectionWait } from "../src/providers/reconnect.js";
import type { ProviderAdapter, ProviderStreamParams, ProviderStreamResult } from "../src/providers/types.js";

const lost = () => new Error("ACCOUNT_SESSION_CLI_FAILED:anthropic:1:API Error: Connection error.");
const base: ProviderStreamParams = { model: "m", systemPrompt: "s", messages: [{ role: "user", content: "x" }] };
const adapter = (stream: (params: ProviderStreamParams) => Promise<ProviderStreamResult>): ProviderAdapter => ({
  id: "anthropic",
  label: "t",
  capabilities: { streaming: true, tools: true, reasoning: true, modelDiscovery: false },
  stream
});
const gateway = (stream: (params: ProviderStreamParams) => Promise<ProviderStreamResult>) => {
  const registry = new ProviderRegistry();
  registry.register(adapter(stream));
  return new ProviderGateway(registry);
};

describe("a lost connection to the model", () => {
  it("is told from failures a repeated call cannot help", () => {
    const refused = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read"), { code: "ECONNRESET" }) });
    for (const error of [lost(), refused, new Error("ACCOUNT_SESSION_CLI_STALLED"), new Error("API Error: 529 overloaded_error"), new Error("stream disconnected before completion"), Object.assign(new Error("x"), { statusCode: 503 }), new Error("getaddrinfo ENOTFOUND api.anthropic.com")]) {
      expect(isConnectionLoss(error), String(error)).toBe(true);
    }
    const stopped = Object.assign(new Error("Connection closed"), { name: "AbortError" });
    for (const error of [stopped, new Error("ACCOUNT_SESSION_AUTH_EXPIRED:anthropic:1:connection error"), new Error("ACCOUNT_SESSION_CAPACITY:anthropic:1:usage limit"), new Error("LOCAL_MODEL_SERVER_UNREACHABLE:ECONNREFUSED"), new Error("API Error: 400 invalid_request_error"), new Error("ACCOUNT_SESSION_CLI_FAILED:anthropic:1"), new Error("pozew: 500 zł")]) {
      expect(isConnectionLoss(error), String(error)).toBe(false);
    }
  });

  it("resumes by itself, says when, and does not repeat finished tools", async () => {
    vi.useFakeTimers();
    try {
      const waits: Array<ConnectionWait | null> = [];
      const ran: string[] = [];
      const restarts = vi.fn();
      let run = 0;
      const answer = connectionListener.run((wait) => waits.push(wait), () =>
        gateway(async (params) => {
          run += 1;
          await params.runTools!([{ id: `a${run}`, name: "eli", input: { act: "KC", art: "118" } }]);
          if (run < 3) throw lost();
          const [again] = await params.runTools!([{ id: "b", name: "eli", input: { art: "118", act: "KC" } }]);
          return { fullText: again!.content };
        }).stream("anthropic", {
          ...base,
          tools: [{ type: "function", function: { name: "eli", description: "", parameters: {} } }],
          callbacks: { onRestart: restarts },
          runTools: async (calls) => calls.map((call) => (ran.push(call.id), { tool_use_id: call.id, content: `wynik ${ran.length}` }))
        })
      );
      await vi.advanceTimersByTimeAsync(5_000 + 15_000);
      // The first run's reading serves the repetitions; a second request in one run is made anew.
      expect(await answer).toEqual({ fullText: "wynik 2" });
      expect(ran).toEqual(["a1", "b"]);
      expect(restarts).toHaveBeenCalledTimes(2);
      expect(waits.map((wait) => wait?.attempt ?? null)).toEqual([1, null, 2, null]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends with the stop of the turn, also during the pause", async () => {
    const stop = new AbortController();
    const calls = vi.fn(async () => { throw lost(); });
    const turn = executionAbort.run(stop.signal, () => gateway(calls).stream("anthropic", base));
    setTimeout(() => stop.abort(), 20);
    await expect(turn).rejects.toMatchObject({ code: "EXECUTION_CANCELLED" });
    expect(calls).toHaveBeenCalledTimes(1);
  });

  it("gives up after the longest wait and passes other failures at once", async () => {
    let clock = 0;
    const calls = vi.fn(async () => { throw lost(); });
    await expect(withReconnect(base, calls, async (ms) => void (clock += ms), () => clock)).rejects.toThrow("Connection error");
    expect(clock).toBeLessThanOrEqual(RECONNECT_LIMIT_MS);
    expect(clock).toBeGreaterThan(RECONNECT_LIMIT_MS - 60_000);
    const refused = vi.fn(async () => { throw new Error("ACCOUNT_SESSION_AUTH_EXPIRED:anthropic:1"); });
    await expect(withReconnect(base, refused)).rejects.toThrow("AUTH_EXPIRED");
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
