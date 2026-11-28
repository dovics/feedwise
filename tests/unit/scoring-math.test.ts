import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SCORING_CONFIG,
  getScoringConfig,
} from "@/lib/scoring/config";
import {
  clamp,
  cosineSimilarity,
  decay,
  normalizeVector,
  tanhSquash,
} from "@/lib/scoring/math";

describe("decay", () => {
  it("decays by half at the half-life", () => {
    expect(decay(90, 90)).toBeCloseTo(0.5, 6);
    expect(decay(0, 90)).toBe(1);
  });

  it("decays further after each half-life", () => {
    expect(decay(7, 7)).toBeCloseTo(0.5, 6);
    expect(decay(14, 7)).toBeCloseTo(0.25, 6);
    expect(decay(3.5, 7)).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("treats non-positive ages as fresh", () => {
    expect(decay(-5, 7)).toBe(1);
  });
});

describe("cosineSimilarity", () => {
  it("returns 0 for zero/unequal vectors", () => {
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 6);
  });

  it("returns 0 for empty vectors", () => {
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it("returns 0 for orthogonal vectors and -1 for opposites", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it("is invariant to vector magnitude", () => {
    expect(cosineSimilarity([1, 2], [2, 4])).toBeCloseTo(1, 6);
  });
});

describe("normalizeVector", () => {
  it("normalizes to unit length", () => {
    expect(normalizeVector([3, 4])).toEqual([0.6, 0.8]);
  });

  it("returns an empty array for a zero vector", () => {
    expect(normalizeVector([0, 0])).toEqual([]);
    expect(normalizeVector([])).toEqual([]);
  });
});

describe("tanhSquash", () => {
  it("squashes a scaled sum with tanh", () => {
    expect(tanhSquash(2, 2)).toBeCloseTo(Math.tanh(1), 6);
    expect(tanhSquash(0, 2)).toBe(0);
  });

  it("never exceeds the [-1, 1] range", () => {
    expect(tanhSquash(1000, 1)).toBeLessThanOrEqual(1);
    expect(tanhSquash(-1000, 1)).toBeGreaterThanOrEqual(-1);
  });
});

describe("clamp", () => {
  it("clamps values to the given range", () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-5, 0, 1)).toBe(0);
    expect(clamp(0.4, 0, 1)).toBe(0.4);
  });
});

describe("scoring config", () => {
  const ENV_KEYS = [
    "W_CONTENT",
    "W_TAG",
    "W_FEED",
    "W_DIRECT",
    "W_IMPLICIT",
    "W_AI",
    "W_INTEREST",
    "W_FRESH",
    "FRESHNESS_HALF_LIFE_DAYS",
    "COLD_START_PRIORITY",
  ];

  afterEach(() => {
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  });

  it("exposes the documented defaults as a frozen object", () => {
    expect(DEFAULT_SCORING_CONFIG).toEqual({
      wContent: 0.45,
      wTag: 0.2,
      wFeed: 0.15,
      wDirect: 0.1,
      wImplicit: 0.1,
      wAi: 0.45,
      wInterest: 0.4,
      wFresh: 0.15,
      freshnessHalfLifeDays: 7,
      coldStartPriority: 0.575,
    });
    expect(Object.isFrozen(DEFAULT_SCORING_CONFIG)).toBe(true);
  });

  it("returns the defaults when no overrides are set", () => {
    expect(getScoringConfig()).toEqual(DEFAULT_SCORING_CONFIG);
  });

  it("reads environment overrides on every call", () => {
    process.env.W_AI = "0.7";
    expect(getScoringConfig().wAi).toBe(0.7);

    process.env.W_AI = "0.1";
    expect(getScoringConfig().wAi).toBe(0.1);
  });

  it("falls back to defaults for invalid overrides", () => {
    process.env.W_AI = "not-a-number";
    process.env.W_FRESH = "";
    process.env.FRESHNESS_HALF_LIFE_DAYS = "NaN";
    expect(getScoringConfig()).toEqual(DEFAULT_SCORING_CONFIG);
  });

  it("accepts zero as a valid override", () => {
    process.env.W_AI = "0";
    expect(getScoringConfig().wAi).toBe(0);
  });
});
