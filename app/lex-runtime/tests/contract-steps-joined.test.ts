import { describe, expect, it } from "vitest";
import { CONTRACT_CHECKPOINT_SECTIONS } from "../src/checkpoint-skill-sections.js";
import { CONTRACT_EDITS_MARKER } from "../src/contract-final-edits.js";
import { contractCheckpointPromptLines } from "../src/execution-engine.js";

// Two ways to finish a contract (2026-12-27): a small one is written and read in one answer; a large one is read
// after its clean text, and the last reading gives edits the application puts into that text.
describe("the last reading of a contract", () => {
  it("gives edits when the clean text was written in an earlier step", () => {
    expect(contractCheckpointPromptLines({ checkpoint: "AU-DISC" }).join("\n")).toContain(CONTRACT_EDITS_MARKER);
  });
  it("asks for the finished text once, and for no edits, when the contract is written in the same answer", () => {
    const joined = contractCheckpointPromptLines({ checkpoint: "AU-GENBUILD", checkpoints: ["AU-GENBUILD", "AU-GENSHARED", "AU-HYBRID", "AU-POST", "AU-STRIP", "AU-DISC"] }).join("\n");
    expect(joined).not.toContain(CONTRACT_EDITS_MARKER);
    expect(joined).toContain("=== TEKST UMOWY ===");
    expect(CONTRACT_CHECKPOINT_SECTIONS["AU-DISC"]).toContain(CONTRACT_EDITS_MARKER);
  });
});
