import { describe, expect, it, vi } from "vitest";
import { closePreview } from "./preview-queue.js";
import { createDocumentStagingState, skipStagedDocument, stageDocuments, updateStagedDocument } from "./document-staging.js";

const entry = (documentId: string) => ({ request: { review: { documentId } }, resolve: vi.fn() });

describe("previews of several files", () => {
  it("the second waits for the first; the same file opened twice ends with one decision", () => {
    const [first, second, again] = [entry("doc_1"), entry("doc_2"), entry("doc_1")];
    const left = closePreview([first, second, again], "doc_1", "saved");
    expect(first.resolve).toHaveBeenCalledWith("saved");
    expect(again.resolve).toHaveBeenCalledWith("saved");
    expect(second.resolve).not.toHaveBeenCalled();
    expect(left).toEqual([second]);
    expect(closePreview(left, "doc_2", null)).toEqual([]);
    expect(second.resolve).toHaveBeenCalledWith(null);
  });

  it("a file still being processed can be skipped", () => {
    const staged = stageDocuments(createDocumentStagingState(), [new File(["x"], "a.jpg"), new File(["y"], "b.jpg")]);
    const id = staged.items[0]!.id;
    const busy = updateStagedDocument(staged, id, { status: "SAVING" });
    expect(skipStagedDocument(busy, id).items.map((item) => item.file.name)).toEqual(["b.jpg"]);
  });
});
