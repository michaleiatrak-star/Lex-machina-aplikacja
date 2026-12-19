import { describe, expect, it } from "vitest";
import { fillFacts, type CaseLawDatabase } from "./case-law-db.js";

describe("case-law database read failures", () => {
  it("a disk I/O error on the facts check does not throw out of fillFacts", () => {
    const broken = { factsReady: () => { throw new Error("disk I/O error"); }, backfillFacts: () => { throw new Error("disk I/O error"); } } as unknown as CaseLawDatabase;
    expect(() => fillFacts(broken)).not.toThrow();
  });
});
