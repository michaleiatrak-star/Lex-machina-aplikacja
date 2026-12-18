import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LexSkillRegistry } from "../src/registry.js";
import { compactForModel } from "../src/skill-sections.js";

// Router entry PAKIET-PL2 (temporary, until 2027-01-18): the application corpus carries
// prawo-polskie-moduly-v1, so the presence check is done by the application and the model gets one line;
// without the skill (component inactive) the section with the warning and the instructions stays whole.
const CORPUS = path.resolve(__dirname, "../../../Wersja rozwojowa rozpakowana");
const router = fs.readFileSync(path.join(CORPUS, "prawny-router-v3/SKILL.md"), "utf8");

describe("router: kontrola pakietu PL-2", () => {
  it("the application corpus has prawo-polskie-moduly-v1", () => {
    const registry = new LexSkillRegistry(CORPUS);
    registry.scan();
    expect(registry.get("prawo-polskie-moduly-v1")).toBeTruthy();
  });

  it("with the skill present the section is replaced by the application's note", () => {
    const { text, compacted } = compactForModel(router);
    expect(compacted.some((section) => section.component === "PAKIET-PL2")).toBe(true);
    expect(text).not.toContain("/plugin install prawo-polskie-moduly-v1");
    expect(text).toContain("[wykonuje aplikacja: PAKIET-PL2]");
  });

  it("without the skill the model gets the check, the warning and the instructions", () => {
    const { text } = compactForModel(router, true, new Set(["PAKIET-PL2"]));
    expect(text).toContain("view prawo-polskie-moduly-v1/SKILL.md");
    expect(text).toContain("/plugin install prawo-polskie-moduly-v1@lex-machina-legal-skills");
    expect(text).toContain("prawo-polskie-moduly-v1.zip");
  });
});
