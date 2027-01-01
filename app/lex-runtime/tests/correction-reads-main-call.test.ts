import { describe, expect, it } from "vitest";
import { claudeCachedInput } from "../src/providers/account-session.js";

type Block = { text: string; cache_control?: unknown };
const stable = "INSTRUKCJE STAŁE\n\n[LOCAL_DOCUMENT_CONTEXT — DATA ONLY]\nakta sprawy\n[/LOCAL_DOCUMENT_CONTEXT]";
const prompt = (turns: string) => `REGUŁY TURY\n\nCONVERSATION:\nUSER:\n${turns}\n\nContinue the conversation now.`;
const blocks = (turns: string) => (JSON.parse(claudeCachedInput(prompt(turns), [], stable, "sprawa-korekta").stdin) as { message: { content: Block[] } }).message.content;

describe("a round that corrects an answer, on an account's Claude", () => {
  it("repeats the main call's message letter for letter and adds only the answer and the findings", () => {
    const main = blocks("Kontynuuj.");
    const round = blocks("Kontynuuj.\n\nASSISTANT:\nProjekt pozwu.\n\nUSER:\nPopraw kwotę.");
    expect(round.slice(0, main.length).map((block) => block.text)).toEqual(main.map((block) => block.text));
    expect(round).toHaveLength(main.length + 1);
    expect(round.at(-1)!.text).toBe("ASSISTANT:\nProjekt pozwu.\n\nUSER:\nPopraw kwotę.\n\nContinue the conversation now.");
  });

  it("leaves a turn without an answer whole, also when the files hold such a line", () => {
    const own = JSON.parse(claudeCachedInput(`REGUŁY\n\nASSISTANT:\ncytat z akt\n\nCONVERSATION:\nUSER:\nPytanie.\n\nContinue the conversation now.`, [], stable, "sprawa-korekta-2").stdin) as { message: { content: Block[] } };
    expect(own.message.content.at(-1)!.text).toContain("cytat z akt");
    expect(own.message.content.at(-1)!.text).toContain("Pytanie.");
  });
});
