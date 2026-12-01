import { describe, expect, it } from "vitest";
import { updateConversationDraft, moveUnassignedDraft } from "./conversation-draft";

describe("unsent conversation drafts", () => {
  it("retrieves an independent draft on returning from another case", () => {
    const a = updateConversationDraft(new Map(), "case-a", "draft A");
    expect(a.get("case-b")).toBeUndefined();
    const b = updateConversationDraft(a, "case-b", "draft B");
    const drafts = updateConversationDraft(b, "case-a", (current) => `${current} + example`);
    expect(drafts.get("case-a")).toBe("draft A + example");
    expect(drafts.get("case-b")).toBe("draft B");
    expect(drafts.get("")).toBeUndefined();
  });

  it("clears the scratch draft for a new conversation without removing a named draft", () => {
    const from = new Map([["", "unsent"], ["case-a", "keep"]]);
    const reset = updateConversationDraft(from, "", "");
    expect(reset.has("")).toBe(false);
    expect(reset.get("case-a")).toBe("keep");
  });

  it("preserves the draft when the first upload creates its case", () => {
    const from = new Map([["", "unsent"], ["case-a", "keep"]]);
    const drafts = moveUnassignedDraft(from, "case-b");
    expect(drafts.get("case-b")).toBe("unsent");
    expect(drafts.has("")).toBe(false);
    expect(drafts.get("case-a")).toBe("keep");
  });
  it("keeps both drafts when assigning an unbound conversation to an existing case", () => {
    const from = new Map([["", "new work"], ["case-a", "existing work"]]);
    const drafts = moveUnassignedDraft(from, "case-a");
    expect(drafts.get("case-a")).toBe("existing work\n\nnew work");
    expect(drafts.has("")).toBe(false);
    const overLimit = new Map([["", "new work"], ["case-a", "x".repeat(20_000)]]);
    expect(moveUnassignedDraft(overLimit, "case-a")).toBe(overLimit);
  });
});
