import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LiveElapsed, LiveTurnDetails, createLiveTurnStore, followRuntime } from "./LiveTurn.js";

const steps = () => ({ current: 1, total: 2, phases: [{ key: "a", label: "Etap A", status: "active", details: [] }] }) as never;
afterEach(() => vi.useRealTimers());

describe("the working message's live values", () => {
  it("tells its readers only of a change; the same phases in a new object are none", () => {
    const store = createLiveTurnStore();
    const heard = vi.fn();
    const leave = store.subscribe(heard);
    store.update({ steps: steps() });
    const first = store.get().steps;
    store.update({ steps: steps() });
    store.update({ draft: "" });
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get().steps).toBe(first);
    store.update({ draft: "Pozew" });
    expect(heard).toHaveBeenCalledTimes(2);
    leave();
    store.update({ draft: "" });
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("counts seconds, checks the runtime and starts the next turn from zero", async () => {
    vi.useFakeTimers();
    const store = createLiveTurnStore();
    const probe = vi.fn().mockResolvedValueOnce({}).mockRejectedValue(new Error("offline"));
    const end = followRuntime(store, probe);
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.get()).toMatchObject({ elapsedSeconds: 3, pulse: "OK" });
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.get().pulse).toBe("LOST");
    end();
    await vi.advanceTimersByTimeAsync(9000);
    expect(store.get()).toMatchObject({ elapsedSeconds: 0, pulse: "CHECKING" });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("renders the clock and the details", () => {
    const store = createLiveTurnStore();
    expect(renderToStaticMarkup(<LiveElapsed store={store} />)).toBe("0s");
    expect(renderToStaticMarkup(<LiveTurnDetails store={store} developerMode={false} />)).toContain("chat-working-meta");
  });
});
