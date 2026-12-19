import path from "node:path";
import { describe, expect, it } from "vitest";
import { warmChatPathsInSteps } from "../src/chat-warmup.js";
import { LexSkillRegistry } from "../src/registry.js";

const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");

// The warm-up after start leaves the event loop free between its steps: a timer due meanwhile
// runs before the warm-up ends, not after all of it (3.4 s in one block before 2026-12-19).
describe("rozgrzewka czatu w krokach", () => {
  it("oddaje pętlę zdarzeń między krokami", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    let ticked = false;
    setTimeout(() => {
      ticked = true;
    }, 0);
    let tickedBeforeEnd = false;
    const warm = warmChatPathsInSteps(registry).then((ms) => {
      tickedBeforeEnd = ticked;
      return ms;
    });
    expect(await warm).toBeGreaterThanOrEqual(0);
    expect(tickedBeforeEnd).toBe(true);
  }, 60_000);
});
