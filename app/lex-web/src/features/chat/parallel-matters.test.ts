import { describe, expect, it } from "vitest";
import { createTurnQueue, firstMatter, heldElsewhere, matterStates, mayOpenBeside, openBeside, reportMatter, showMatter, WINDOW_LIMIT } from "./parallel-matters";

const keys = (state: ReturnType<typeof firstMatter>) => state.windows.map((item) => item.key);

describe("several matters at once", () => {
  it("a working matter keeps its window while another is opened; an idle one gives its place", () => {
    let state = reportMatter(firstMatter(), "m1", "A", true);
    state = openBeside(state, { caseId: "B" }, "m2");
    expect(keys(state)).toEqual(["m1", "m2"]);
    expect(state.visible).toBe("m2");
    expect(matterStates(state)).toEqual(new Map([["A", "working"]]));
    // Back to A: B, not working, is closed.
    expect(keys(showMatter(state, "m1"))).toEqual(["m1"]);
  });

  it("a matter finished out of sight stays, marked ready, until it is seen", () => {
    let state = reportMatter(firstMatter(), "m1", "A", true);
    state = openBeside(state, { caseId: "B" }, "m2");
    state = reportMatter(state, "m1", "A", false);
    expect(matterStates(state)).toEqual(new Map([["A", "ready"]]));
    expect(heldElsewhere(state, "A")?.key).toBe("m1");
    state = showMatter(state, "m1");
    expect(matterStates(state)).toEqual(new Map());
  });

  it("three messages in work, the fourth waits; a stopped wait leaves the queue", async () => {
    const turns = createTurnQueue();
    const ends = [await turns.take(), await turns.take(), await turns.take()];
    expect(turns.full()).toBe(true);
    const order: string[] = [];
    const stop = new AbortController();
    const fourth = turns.take(stop.signal);
    const fifth = turns.take().then((end) => { order.push("fifth"); return end; });
    stop.abort();
    await expect(fourth).rejects.toThrow("EXECUTION_CANCELLED");
    expect(order).toEqual([]);
    ends[0]?.();
    ends[0]?.();
    (await fifth)();
    expect(order).toEqual(["fifth"]);
    expect(turns.full()).toBe(false);
  });

  it("more matters than work at once can be opened, up to the window limit", () => {
    let state = reportMatter(firstMatter(), "m1", "A", true);
    state = reportMatter(openBeside(state, { caseId: "B" }, "m2"), "m2", "B", true);
    expect(mayOpenBeside(state)).toBe(true);
    state = reportMatter(openBeside(state, { caseId: "C" }, "m3"), "m3", "C", true);
    expect(keys(showMatter(state, "m2"))).toEqual(["m1", "m2", "m3"]);
    expect(mayOpenBeside(state)).toBe(true);
    for (let i = 4; i <= WINDOW_LIMIT; i += 1) state = reportMatter(openBeside(state, { caseId: `S${i}` }, `m${i}`), `m${i}`, `S${i}`, true);
    expect(mayOpenBeside(state)).toBe(false);
    expect(openBeside(state, { caseId: "Z" }, "m9")).toBe(state);
  });

  it("the same matter is never opened in two windows; no matter chosen is not a match", () => {
    const state = openBeside(reportMatter(firstMatter(), "m1", "A", true), { caseId: "" }, "m2");
    expect(heldElsewhere(state, "A")?.key).toBe("m1");
    expect(heldElsewhere(state, "")).toBeUndefined();
    expect(reportMatter(state, "m2", "", false)).toBe(state);
  });
});
