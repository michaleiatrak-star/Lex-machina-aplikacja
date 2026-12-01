import { describe, expect, it } from "vitest";
import { diagnosticLine, runtimeDiagnosticLogPath } from "../src/http/server.js";

describe("runtime diagnostic log (desktop app has no console)", () => {
  it("keeps code-prefixed lines only, cut to 400 characters", () => {
    expect(diagnosticLine("LOCAL_PRIVACY_MODEL_DEGRADED:timeout")).toBe("LOCAL_PRIVACY_MODEL_DEGRADED:timeout");
    expect(diagnosticLine(`LOCAL_STANZA_PERSISTENT_UNAVAILABLE:${"x".repeat(900)}`)?.length).toBe(400);
    expect(diagnosticLine("Jan Kowalski zeznał, że…")).toBeNull();
    expect(diagnosticLine("")).toBeNull();
  });

  it("lives next to the crash log on Windows", () => {
    expect(runtimeDiagnosticLogPath({ LOCALAPPDATA: "C:\\\\Users\\\\x\\\\AppData\\\\Local" })).toMatch(/LexMachina[\\/]runtime\.log$/);
  });
});
