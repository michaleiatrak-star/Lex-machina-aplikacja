import { describe, expect, it } from "vitest";
import { pickedIdsOf, restoredPicks } from "./picked-documents.js";

const id = (digit: string) => `doc_${digit.repeat(24)}`;
const file = (digit: string, chunkIndices = [1, 2]) => ({ processing: { documentId: id(digit), chunkIndices } });

describe("files picked for a case's chat after the case is opened again", () => {
  it("come back with their present parts; deleted, unread and unreadable ones do not", () => {
    const files = [file("a", [1, 2, 3]), file("b", []), file("c"), { }];
    expect(restoredPicks([], [id("a"), id("b"), id("c"), id("d")], "case-1", files, (item) => item !== files[2])).toEqual([
      { caseId: "case-1", documentId: id("a"), chunkIndices: [1, 2, 3] }
    ]);
  });

  it("join a file attached in the meantime, once", () => {
    const now = { caseId: "case-1", documentId: id("a"), chunkIndices: [1] };
    expect(restoredPicks([now], [id("a"), id("c")], "case-1", [file("a"), file("c")], () => true).map((item) => item.documentId)).toEqual([id("a"), id("c")]);
  });

  it("saves the case's own files only", () => {
    expect(pickedIdsOf([{ caseId: "case-1", documentId: id("a"), chunkIndices: [1] }, { caseId: "firm", documentId: id("b"), chunkIndices: [1] }], "case-1")).toEqual([id("a")]);
  });
});
