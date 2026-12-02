import { describe, expect, it } from "vitest";
import { bulkProcessingNote } from "./WorkspaceManager";

describe("powód braku przetwarzania zaznaczonych", () => {
  it("brak dostępu do oryginałów, format bez przetwarzania, wszystko przetworzone; nic, gdy jest co przetworzyć", () => {
    expect(bulkProcessingNote(true, false, 1, 0, 0)).toMatch(/dostępu do oryginałów/u);
    expect(bulkProcessingNote(true, true, 2, 0, 2)).toMatch(/w tym formacie/u);
    expect(bulkProcessingNote(true, true, 2, 0, 1)).toMatch(/już przetworzone/u);
    expect(bulkProcessingNote(true, true, 2, 1, 0)).toBe("");
    expect(bulkProcessingNote(false, false, 2, 0, 0)).toBe("");
  });
});
