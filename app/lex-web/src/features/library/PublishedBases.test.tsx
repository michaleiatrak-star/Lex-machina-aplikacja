import { describe, expect, it } from "vitest";
import type { PublishedProgress } from "../../api.js";
import { progressLine } from "./PublishedBases";

const item = (extra: Partial<PublishedProgress>): PublishedProgress => ({ label: "UKE", state: "DONE", files: 2, filesDone: 2, bytes: 0, bytesDone: 0, imported: 0, repaired: 0, skipped: 0, invalid: 0, error: null, ...extra });

describe("gotowe bazy z GitHuba", () => {
  it("postęp mówi, co doszło, a co naprawiono", () => {
    expect(progressLine(item({ imported: 12, repaired: 5 }))).toBe("gotowe; nowych 7, naprawionych 5");
    expect(progressLine(item({ files: 0 }))).toBe("wszystko już wczytane");
    expect(progressLine(item({ state: "DOWNLOADING", filesDone: 0, bytes: 30 * 1024 ** 2, bytesDone: 1.5 * 1024 ** 2 }))).toBe("pobieranie pliku 1 z 2 (1,5 z 30 MB); nowych 0, naprawionych 0");
  });
  it("przerwanie podaje powód po polsku, także nieznany", () => {
    expect(progressLine(item({ state: "FAILED", error: "PUBLISHED_BASE_NO_ROOM" }))).toBe("przerwane: Za mało miejsca na dysku na tę bazę.");
    expect(progressLine(item({ state: "FAILED", error: "fetch failed" }))).toBe("przerwane: brak połączenia z repozytorium paczek");
  });
});
