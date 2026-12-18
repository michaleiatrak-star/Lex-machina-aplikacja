import { describe, expect, it } from "vitest";
import { instructionOptIn } from "../src/session-executor.js";

const env = (value: object) => `__LEX_SKILLS_V1__ ${JSON.stringify(value)}\nZbuduj chronologię sprawy.`;

describe("instructionOptIn", () => {
  it("mechanical turn: routing and module register", () => {
    expect(instructionOptIn({ query: env({ auto: false, manual: ["chronologia-sprawy-v1"] }) })).toEqual(["ROUTING", "REJESTR-MODULOW"]);
  });
  it("turn settled by the routing model: module register as an index", () => {
    expect(instructionOptIn({ query: env({ auto: false, manual: ["chronologia-sprawy-v1", "dr-04-prawo-pracy-zus-swiadczenia"], modelRouted: true, workflow: "chronologia-sprawy-v1" }) })).toEqual(["REJESTR-MODULOW"]);
  });
  it("a workflow turn (auto with the workflow skill) and the model choosing skills: module register only", () => {
    expect(instructionOptIn({ query: env({ auto: true, manual: ["chronologia-sprawy-v1"], workflow: "chronologia-sprawy-v1" }) })).toEqual(["REJESTR-MODULOW"]);
    expect(instructionOptIn({ query: env({ auto: true, manual: [] }), modelSelectsSkills: true })).toEqual(["REJESTR-MODULOW"]);
  });
});
