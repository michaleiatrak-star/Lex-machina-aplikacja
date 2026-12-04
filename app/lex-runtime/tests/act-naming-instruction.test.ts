import { describe, expect, it } from "vitest";
import { ACT_NAMING_INSTRUCTION, LEGAL_VERIFICATION_SYSTEM_APPENDIX } from "../src/verification-tool-runtime.js";

describe("zasada: akt przy każdym artykule (test umowy 2026-12-04)", () => {
  it("jest w instrukcji weryfikacji przepisów i nie każe podawać Dz.U. z pamięci", () => {
    expect(LEGAL_VERIFICATION_SYSTEM_APPENDIX).toContain(ACT_NAMING_INSTRUCTION);
    expect(ACT_NAMING_INSTRUCTION).toMatch(/Never a bare/u);
    expect(ACT_NAMING_INSTRUCTION).toMatch(/Do not write a Dz\.U\. year\/position from memory/u);
  });
});
