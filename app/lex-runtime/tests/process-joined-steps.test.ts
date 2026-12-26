import { describe, expect, it } from "vitest";
import { joinedCheckpoints, joinedStepsAhead, splitJoinedAnswer } from "../src/process-joined-steps.js";
import { aheadSectionVerdict } from "../src/process-checkpoint-contract.js";
import { PROCESS_PLEADING_CHECKPOINTS, type ProcessPleadingCheckpoint, type ProcessPleadingStage } from "../src/process-pleading-state.js";

const stateAt = (stage: ProcessPleadingStage, next: ProcessPleadingCheckpoint) => ({
  stage,
  mode: "CHECKPOINT" as const,
  checkpoints: Object.fromEntries(
    PROCESS_PLEADING_CHECKPOINTS.map((item, index) => [item, index < PROCESS_PLEADING_CHECKPOINTS.indexOf(next) ? "CLOSED" : "OPEN"])
  ) as Record<ProcessPleadingCheckpoint, "OPEN" | "CLOSED">
});

describe("the number of steps in one answer follows the size of the case", () => {
  const small = joinedStepsAhead({ files: 6, chars: 9_000 }, "");
  const medium = joinedStepsAhead({ files: 15, chars: 150_000 }, "");

  it("small: the strategy waits for the user, then the whole frame in one answer", () => {
    expect(joinedCheckpoints("CP-1a", stateAt("W1", "CP-1a"), small, 6)).toEqual(["CP-1b"]);
    expect(joinedCheckpoints("CP-1c-skan", stateAt("W1", "CP-1c-skan"), small, 6)).toEqual([
      "CP-FSL-D", "CP-1c-macierz", "CP-1c-lancuch", "CP-1d-anomalie", "CP-1d", "CP-W1", "CP-PRE-W2"
    ]);
  });

  it("small: the checks of the draft in one answer, the final review and the draft on their own", () => {
    expect(joinedCheckpoints("CP-PODMIOT", stateAt("W3", "CP-PODMIOT"), small, 6)).toEqual(["CP-QUALITY", "CP-AUDYT"]);
    expect(joinedCheckpoints("CP-PEER", stateAt("W3", "CP-PEER"), small, 6)).toEqual([]);
    expect(joinedCheckpoints("CP-ATAK", stateAt("W2", "CP-ATAK"), small, 6)).toEqual([]);
  });

  it("larger: one step more in W1, every check of the draft on its own; the setting 0 joins nothing", () => {
    expect(joinedCheckpoints("CP-1c-skan", stateAt("W1", "CP-1c-skan"), medium, 15)).toHaveLength(1);
    expect(joinedCheckpoints("CP-PODMIOT", stateAt("W3", "CP-PODMIOT"), medium, 15)).toEqual([]);
    expect(joinedStepsAhead({ files: 200, chars: 9_000_000 }, "")).toBe(0);
    expect(joinedStepsAhead({ files: 6, chars: 9_000 }, "0")).toBe(0);
  });
});

describe("the size of a case whose files are not all sent with the message", () => {
  it("is estimated from the ones sent; with none sent the case is not small", () => {
    expect(joinedStepsAhead({ files: 6, chars: 9_000, attached: 6 }, "")).toBe(7);
    expect(joinedStepsAhead({ files: 6, chars: 9_000, attached: 1 }, "")).toBe(7);
    expect(joinedStepsAhead({ files: 6, chars: 30_000, attached: 1 }, "")).toBe(1);
    expect(joinedStepsAhead({ files: 6, chars: 0, attached: 0 }, "")).toBe(1);
    expect(joinedStepsAhead({ files: 20, chars: 0, attached: 0 }, "")).toBe(0);
  });
});

describe("a register line naming closed and open steps", () => {
  const section = (register: string) => `## [CP-1b] Wybór strategii\nŚcieżki A–C.\n${register}\n✅ CHECKPOINT [CP-1b] — ZAMKNIĘTY`;

  it("does not open a step it names as closed", () => {
    for (const register of [
      "Rejestr: zamknięte CP-1a i CP-1b; otwarty CP-1c-skan i następne.",
      "Rejestr: zamknięte CP-1a, CP-1b, otwarte CP-1c-skan, CP-PD.",
      "Rejestr: zamknięte: CP-1a, CP-1b. Otwarte: CP-1c-skan."
    ]) expect(aheadSectionVerdict("CP-1b", section(register)).missing, register).toEqual([]);
  });

  it("opens the step it names as open", () => {
    expect(aheadSectionVerdict("CP-1b", section("Rejestr: zamknięty CP-1a; otwarte CP-1b, CP-1c-skan.")).closed).toBe(false);
  });

  it("both steps of one answer close", () => {
    const answer = `## [CP-1a] Weryfikacja\nET-2K: lista. ET-4: lista.\nRejestr: zamknięty CP-1a; otwarty CP-1b i następne.\n✅ CHECKPOINT [CP-1a] — ZAMKNIĘTY\n\n${section("Rejestr: zamknięte CP-1a i CP-1b; otwarty CP-1c-skan i następne.")}`;
    const split = splitJoinedAnswer({ answer, checkpoint: "CP-1a", ahead: ["CP-1b"], mode: "CHECKPOINT", factsOf: () => ({}) });
    expect(split?.closed.map((step) => step.checkpoint)).toEqual(["CP-1b"]);
  });
});
