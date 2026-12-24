import { describe, expect, it } from "vitest";
import { plainStepReason, stepSummaryText } from "./PipelineChoices.js";

describe("powód pominiętego kroku", () => {
  it("notatka programu o liczbie plików jest zdaniem po polsku, bez kodów", () => {
    expect(plainStepReason("DETERMINISTIC_NA: persisted case evidence inventory contains 0 files; CP-1c-skan applies only when files are present.")).toBe("w sprawie nie ma plików");
    expect(plainStepReason("DETERMINISTIC_NA: persisted case evidence inventory contains 3 file(s); CP-PD threshold is >=40 files.")).toBe("w sprawie jest za mało plików na ten krok (3)");
    expect(plainStepReason("brak świadków")).toBe("brak świadków");
    const text = stepSummaryText({ done: 4, total: 6, open: [], skipped: [{ checkpoint: "CP-1d", reason: "DETERMINISTIC_NA: persisted case evidence inventory contains 0 documents; CP-1d applies when at least one document is present." }] } as never, false);
    expect(text).not.toMatch(/DETERMINISTIC|CP-1d/u);
  });
});
