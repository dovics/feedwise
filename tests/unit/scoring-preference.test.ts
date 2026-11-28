import { describe, expect, it } from "vitest";
import { buildPreferenceVector } from "@/lib/scoring/preference";

describe("buildPreferenceVector", () => {
  it("subtracts negative signals and normalizes", () => {
    const v = buildPreferenceVector([
      ...Array(5).fill({ embedding: [1, 0], weight: 1 }),
      { embedding: [1, 0], weight: -0.5 },
    ]);
    expect(v).toEqual([1, 0]);
  });
  it("returns [] with fewer than 5 signals or zero norm", () => {
    expect(buildPreferenceVector([{ embedding: [1, 0], weight: 1 }])).toEqual([]);
    expect(buildPreferenceVector(Array(4).fill({ embedding: [1, 0], weight: 1 }))).toEqual([]);
    expect(buildPreferenceVector(Array(5).fill({ embedding: [0, 0], weight: 1 }))).toEqual([]);
  });
  it("skips embeddings whose dimension differs from the first", () => {
    const v = buildPreferenceVector([
      ...Array(5).fill({ embedding: [1, 0], weight: 1 }),
      { embedding: [1, 0, 0], weight: 1 },
    ]);
    expect(v).toEqual([1, 0]);
  });
});
