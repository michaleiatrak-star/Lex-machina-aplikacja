import { expect, it } from "vitest";
import { needsUserWindow, runText } from "./CaseLawLibrarySection";

const run = { at: "2026-12-24T19:00:00.000Z", requests: 0, stored: 0, duplicates: 0 };

it("a source held by the application (disk, turn) shows why and opens no check window", () => {
  const held = { ...run, waiting: "czeka na swoją kolej", held: true };
  expect(needsUserWindow(held)).toBe(false);
  expect(runText(held)).toContain("czeka na swoją kolej");
  expect(needsUserWindow({ ...run, waiting: "czeka na przepisanie kodu z obrazka" })).toBe(true);
  expect(needsUserWindow(run)).toBe(false);
  expect(needsUserWindow(null)).toBe(false);
});
