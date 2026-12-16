import { describe, expect, it } from "vitest";
import { datasetSummary, shownScope, trainingPreset } from "./training-presets";

describe("recommended training values", () => {
  it("routing with mechanics: rate 0.0002, rank 16; acts: 0.0001, rank 32; continuing: half the rate, rank kept", () => {
    expect(trainingPreset("ROUTING_MECHANICS", false)).toEqual({ epochs: 2, learningRate: 2e-4, loraRank: 16 });
    expect(trainingPreset("ROUTING_MECHANICS", true)).toEqual({ epochs: 2, learningRate: 1e-4 });
    expect(trainingPreset("LAW", false)).toEqual({ epochs: 1, learningRate: 1e-4, loraRank: 32 });
    expect(trainingPreset("BOTH", false)).toEqual({ epochs: 1, learningRate: 1e-4, loraRank: 32 });
    expect(trainingPreset("LAW", true)).toEqual({ epochs: 1, learningRate: 5e-5 });
  });

  it("stage 2: the law's full rate on the stage-1 adapter (its rank), half the rate once it continues itself", () => {
    expect(trainingPreset("LAW_ON_ROUTING", false)).toEqual({ epochs: 1, learningRate: 1e-4 });
    expect(trainingPreset("LAW_ON_ROUTING", true)).toEqual({ epochs: 1, learningRate: 5e-5 });
  });

  it("routing or mechanics alone, saved by older versions, are shown as stage 1", () => {
    expect(shownScope("ROUTING")).toBe("ROUTING_MECHANICS");
    expect(shownScope("MECHANICS")).toBe("ROUTING_MECHANICS");
    expect(shownScope(undefined)).toBe("BOTH");
    expect(shownScope("LAW_ON_ROUTING")).toBe("LAW_ON_ROUTING");
  });
});

describe("datasetSummary", () => {
  it("says a routing set teaches no wording instead of 0 articles from 0 acts", () => {
    const routing = datasetSummary({ train: 139119, valid: 6847, sources: { eliActs: 0, eliArticles: 0, routing: 142702, mechanics: 3264, newestEliCopy: null } });
    expect(routing).toContain("nie brzmienia przepisów");
    expect(routing).not.toContain("0 artykułów");
    const law = datasetSummary({ train: 10, valid: 1, sources: { eliActs: 3, eliArticles: 99, newestEliCopy: "2026-12-06" } });
    expect(law).toContain("99 artykułów z 3 aktów (kopia z 2026-12-06)");
  });
});
