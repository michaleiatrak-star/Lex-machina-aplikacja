import { describe, expect, it } from "vitest";
import { backgroundThreads, measureLoad, roomForBackground, type Load } from "../src/background-load.js";

const GB = 1024 ** 3;
const load = (cpus: number, busy: number, freeMemory = 8 * GB): Load => ({ cpus, busy, freeMemory });

describe("background work follows the computer's load", () => {
  it("takes at most half of an idle computer and gives the cores back as the load grows", () => {
    expect([0, 0.25, 0.5, 0.75, 1].map((busy) => backgroundThreads(load(4, busy)))).toEqual([2, 2, 1, 0, 0]);
    expect([0, 0.25, 0.5, 0.75, 1].map((busy) => backgroundThreads(load(8, busy)))).toEqual([4, 4, 2, 0, 0]);
    expect([0, 0.5, 0.75, 0.9].map((busy) => backgroundThreads(load(16, busy)))).toEqual([8, 4, 0, 0]);
    expect([0, 0.4, 0.9].map((busy) => backgroundThreads(load(2, busy)))).toEqual([1, 0, 0]);
    expect([0, 0.5].map((busy) => backgroundThreads(load(1, busy)))).toEqual([1, 0]);
  });

  it("reading of scans takes three quarters of a computer nobody uses, and the usual share as soon as somebody does", () => {
    expect([28, 8, 4, 2].map((cpus) => backgroundThreads(load(cpus, 0.05), 0, 0.75))).toEqual([21, 6, 3, 1]);
    expect(backgroundThreads(load(8, 0.25), 0, 0.75)).toBe(backgroundThreads(load(8, 0.25)));
    expect(backgroundThreads(load(8, 0.05, 0.8 * GB), 0, 0.75)).toBe(0);
  });

  it("does not start with little free memory; a worker not loaded yet counts its own", () => {
    expect(backgroundThreads(load(8, 0, 0.8 * GB))).toBe(0);
    expect(backgroundThreads(load(8, 0, 4 * GB))).toBe(4);
    expect(backgroundThreads(load(8, 0, 4 * GB), 3.5 * GB)).toBe(0);
  });

  it("waits while the computer is busy, then takes what is free", async () => {
    const loads = [load(4, 1), load(4, 0.9), load(4, 0.5)];
    let waits = 0;
    expect(await roomForBackground({ measure: async () => loads.shift()!, recheckMs: 1, onWait: () => { waits += 1; } })).toBe(1);
    expect(waits).toBe(2);
  });

  it("a computer always busy: one core after the wait; always short of memory: put off", async () => {
    expect(await roomForBackground({ measure: async () => load(4, 1), recheckMs: 1, patienceMs: 5 })).toBe(1);
    await expect(roomForBackground({ measure: async () => load(4, 0, 0.5 * GB), recheckMs: 1, patienceMs: 5 })).rejects.toThrow("BACKGROUND_WORK_DEFERRED");
  });

  it("measures this computer", async () => {
    const found = await measureLoad(200);
    expect(found.cpus).toBeGreaterThan(0);
    expect(found.busy).toBeGreaterThanOrEqual(0);
    expect(found.busy).toBeLessThanOrEqual(1);
    expect(found.freeMemory).toBeGreaterThan(0);
  });
});
