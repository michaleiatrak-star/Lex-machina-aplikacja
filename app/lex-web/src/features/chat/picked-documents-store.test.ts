import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPickedDocuments, savePickedDocuments } from "./picked-documents-store.js";

const pick = { caseId: "case-1", documentId: `doc_${"a".repeat(24)}`, chunkIndices: [1, 2, 3] };

describe("files picked for a case's chat", () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name)
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("come back when the case is opened again, for that user and case only", () => {
    savePickedDocuments("u1", "case-1", [pick]);
    expect(loadPickedDocuments("u1", "case-1")).toEqual([pick]);
    expect(loadPickedDocuments("u1", "case-2")).toEqual([]);
    expect(loadPickedDocuments("u2", "case-1")).toEqual([]);
  });

  it("are forgotten once unpicked, and a broken entry gives none", () => {
    savePickedDocuments("u1", "case-1", [pick]);
    savePickedDocuments("u1", "case-1", []);
    expect(kept.size).toBe(0);
    localStorage.setItem("lex.pickedDocuments.u1.case-1", '[{"documentId":"x","chunkIndices":[1]},null]');
    expect(loadPickedDocuments("u1", "case-1")).toEqual([]);
  });
});
