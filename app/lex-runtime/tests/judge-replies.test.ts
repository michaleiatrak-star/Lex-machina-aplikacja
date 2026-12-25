import { describe, expect, it, vi } from "vitest";
import { judgeReplies } from "../src/judge-replies.js";

describe("judge replies within one answer", () => {
  it("asks once for the same input, again for another one", async () => {
    const ask = vi.fn(async (_system: string, content: string) => `{"verdicts":[{"signature":"${content}"}]}`);
    const judge = judgeReplies(ask);
    const first = await judge("S", "art. 119 KC");
    expect(await judge("S", "art. 119 KC")).toBe(first);
    await judge("S", "art. 646 KC");
    await judge("T", "art. 119 KC");
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("does not keep an error or a reply without verdicts", async () => {
    const ask = vi
      .fn<(system: string, content: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error("limit"))
      .mockResolvedValueOnce("przepraszam")
      .mockResolvedValueOnce('{"verdicts":[]}')
      .mockResolvedValue('{"verdicts":[{"signature":"x"}]}');
    const judge = judgeReplies(ask);
    await expect(judge("S", "x")).rejects.toThrow("limit");
    await judge("S", "x");
    await judge("S", "x");
    await judge("S", "x");
    await judge("S", "x");
    expect(ask).toHaveBeenCalledTimes(4);
  });
});
