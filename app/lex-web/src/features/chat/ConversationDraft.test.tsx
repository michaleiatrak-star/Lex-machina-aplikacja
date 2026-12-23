import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { createDraftStore, DraftTextArea } from "./ConversationDraft";

it("tells of a changed text only, so the same text redraws nothing", () => {
  const store = createDraftStore();
  const listener = vi.fn();
  const stop = store.subscribe(listener);
  for (const text of ["C", "Cz", "Cz", "Czy"]) store.edit("a", text);
  expect(store.get("a")).toBe("Czy");
  expect(listener).toHaveBeenCalledTimes(3);
  stop();
  store.edit("a", (current) => `${current} można`);
  expect(store.get("a")).toBe("Czy można");
  expect(listener).toHaveBeenCalledTimes(3);
});

it("each conversation keeps its own text; an unassigned one moves to its case", () => {
  const store = createDraftStore();
  store.edit("", "pierwsze pytanie");
  store.edit("b", "inny szkic");
  store.moveUnassigned("a");
  expect([store.get(""), store.get("a"), store.get("b")]).toEqual(["", "pierwsze pytanie", "inny szkic"]);
});

it("the field is drawn with the props of the message field", () => {
  const html = renderToStaticMarkup(<DraftTextArea store={createDraftStore()} caseId="a" aria-label="pole" maxLength={20_000} disabled />);
  expect(html).toMatch(/^<textarea[^>]*aria-label="pole"/u);
  expect(html).toContain("disabled");
});
