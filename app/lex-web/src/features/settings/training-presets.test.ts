import { describe, expect, it } from "vitest";
import { trainingPreset } from "./training-presets";

describe("recommended training values", () => {
  it("routing and mechanics: rate 0.0002, rank 16; acts: 0.0001, rank 32; continuing: half the rate, rank kept", () => {
    expect(trainingPreset("ROUTING", false)).toEqual({ epochs: 2, learningRate: 2e-4, loraRank: 16 });
    expect(trainingPreset("MECHANICS", false)).toEqual({ epochs: 3, learningRate: 2e-4, loraRank: 16 });
    expect(trainingPreset("MECHANICS", true)).toEqual({ epochs: 3, learningRate: 1e-4 });
    expect(trainingPreset("LAW", false)).toEqual({ epochs: 1, learningRate: 1e-4, loraRank: 32 });
    expect(trainingPreset("BOTH", false)).toEqual({ epochs: 1, learningRate: 1e-4, loraRank: 32 });
    expect(trainingPreset("LAW", true)).toEqual({ epochs: 1, learningRate: 5e-5 });
    expect(trainingPreset("ROUTING", true)).toEqual({ epochs: 2, learningRate: 1e-4 });
  });
});
