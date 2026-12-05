import { describe, expect, it } from "vitest";
import { desktopParentGone } from "../src/http/server.js";

describe("the runtime ends with the desktop application (user 2026-12-05)", () => {
  it("Windows: the application's process gone ends the runtime although its parent (the sidecar) lives", () => {
    expect(desktopParentGone(process.ppid, "win32", 4242, () => false)).toBe(true);
    expect(desktopParentGone(process.ppid, "win32", 4242, () => true)).toBe(false);
  });

  it("without the application's process id: the parent changing, as before", () => {
    expect(desktopParentGone(process.ppid, "win32", Number.NaN)).toBe(false);
    expect(desktopParentGone(process.ppid + 1, "win32", Number.NaN)).toBe(true);
    expect(desktopParentGone(1, "darwin", Number.NaN)).toBe(true);
  });
});
