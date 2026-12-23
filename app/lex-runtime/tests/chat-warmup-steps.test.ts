import fs from "node:fs";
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

  it("rozgrzewa też rozpoznawanie zadania, także dla pisowni bez polskich liter", async () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    const asked: string[] = [];
    await warmChatPathsInSteps(registry, undefined, { executiveSkillFor: (message) => asked.push(message) });
    expect(new Set(asked).size).toBe(3);
    expect(asked.some((text) => !/[ąćęłńóśźż]/iu.test(text))).toBe(true);
  }, 60_000);

  // Without the desktop shell the server starts another way: it never warmed up before 2026-12-23.
  it("rusza przy obu sposobach startu serwera", () => {
    const server = fs.readFileSync(path.resolve(__dirname, "../src/http/server.ts"), "utf8");
    expect(server.match(/^\s*warmChat\(\);$/gmu)).toHaveLength(2);
  });
});
