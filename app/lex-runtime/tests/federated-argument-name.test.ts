import { describe, expect, it } from "vitest";
import { withRequiredArgumentName } from "../src/legal-federation-tool-runtime.js";

const schema = {
  properties: { numerKrs: { type: "string" }, rejestr: { type: "string" } },
  required: ["numerKrs"]
};

describe("withRequiredArgumentName", () => {
  it("passes the only required argument on under the tool's own name", () => {
    expect(withRequiredArgumentName({ krs: "0000000001", rejestr: "P" }, schema)).toEqual({ numerKrs: "0000000001", rejestr: "P" });
  });

  it("changes nothing when the call is right or it is not clear what was meant", () => {
    for (const args of [{ numerKrs: "1", krs: "2" }, { krs: "1", nip: "2" }, { krs: 1 }, {}]) {
      expect(withRequiredArgumentName(args, schema)).toBe(args);
    }
    const two = { krs: "1" };
    expect(withRequiredArgumentName(two, { properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a", "b"] })).toBe(two);
    expect(withRequiredArgumentName(two, undefined)).toBe(two);
  });
});
