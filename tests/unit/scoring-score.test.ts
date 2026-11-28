import { describe, expect, it } from "vitest";
import { DEFAULT_SCORING_CONFIG } from "@/lib/scoring/config";
import {
  computeInterest,
  computeItemScore,
  computePriority,
} from "@/lib/scoring/score";

describe("computeInterest", () => {
  it("applies the five component weights", () => {
    expect(
      computeInterest(
        { content: 1, tag: 1, feed: 1, direct: 1, implicit: 1 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBeCloseTo(1, 10);
    expect(
      computeInterest(
        { content: -1, tag: -1, feed: -1, direct: -1, implicit: -1 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBeCloseTo(-1, 10);
    expect(
      computeInterest(
        { content: 0.5, tag: 0, feed: 0, direct: 0, implicit: 0 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBeCloseTo(0.225, 10);
  });
});

describe("computePriority", () => {
  it("cold start priority is 0.575", () => {
    expect(
      computePriority(
        { ai: 0.5, interest: 0, fresh: 1 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBeCloseTo(0.575, 6);
  });

  it("maps interest -1..1 into 0..1 before weighting", () => {
    expect(
      computePriority(
        { ai: 0, interest: -1, fresh: 0 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBe(0);
    expect(
      computePriority({ ai: 0, interest: 1, fresh: 0 }, DEFAULT_SCORING_CONFIG),
    ).toBeCloseTo(0.4, 10);
    expect(
      computePriority({ ai: 1, interest: 1, fresh: 1 }, DEFAULT_SCORING_CONFIG),
    ).toBeCloseTo(1, 10);
  });

  it("clamps out-of-range inputs into 0..1", () => {
    expect(
      computePriority({ ai: 2, interest: 5, fresh: 3 }, DEFAULT_SCORING_CONFIG),
    ).toBe(1);
    expect(
      computePriority(
        { ai: -1, interest: -5, fresh: -1 },
        DEFAULT_SCORING_CONFIG,
      ),
    ).toBe(0);
  });
});

describe("computeItemScore", () => {
  it("cold start item scores exactly as the neutral baseline", () => {
    const score = computeItemScore(
      { implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );

    expect(score.content).toBe(0);
    expect(score.tag).toBe(0);
    expect(score.feed).toBe(0);
    expect(score.direct).toBe(0);
    expect(score.implicit).toBe(0);
    expect(score.interest).toBe(0);
    expect(score.ai).toBe(0.5);
    expect(score.fresh).toBe(1);
    expect(score.priority).toBeCloseTo(0.575, 6);
  });

  it("computes content by cosine similarity", () => {
    const score = computeItemScore(
      {
        embedding: [1, 0],
        preferenceVector: [1, 0],
        implicit: 0,
        ageDays: 0,
      },
      DEFAULT_SCORING_CONFIG,
    );
    expect(score.content).toBeCloseTo(1, 10);
  });

  it("sets content to 0 when vectors are missing, empty or mismatched", () => {
    const missing = computeItemScore(
      { preferenceVector: [1, 0], implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );
    const empty = computeItemScore(
      { embedding: [1, 0], preferenceVector: [], implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );
    const mismatched = computeItemScore(
      {
        embedding: [1, 0],
        preferenceVector: [1, 0, 0],
        implicit: 0,
        ageDays: 0,
      },
      DEFAULT_SCORING_CONFIG,
    );

    expect(missing.content).toBe(0);
    expect(empty.content).toBe(0);
    expect(mismatched.content).toBe(0);
  });

  it("averages tag scores and treats no tags as 0", () => {
    const scored = computeItemScore(
      { tagScores: [0.5, -0.5], implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );
    const none = computeItemScore(
      { tagScores: [], implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );

    expect(scored.tag).toBeCloseTo(0, 10);
    expect(none.tag).toBe(0);
  });

  it("combines feed rating and feed signal sum, clamped to -1..1", () => {
    const liked = computeItemScore(
      { feedRating: 1, feedSignalSum: 0, implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );
    const disliked = computeItemScore(
      { feedRating: -1, feedSignalSum: 0, implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );
    const saturated = computeItemScore(
      { feedRating: 1, feedSignalSum: 100, implicit: 0, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );

    expect(liked.feed).toBeCloseTo(0.7, 10);
    expect(disliked.feed).toBeCloseTo(-0.7, 10);
    expect(saturated.feed).toBeCloseTo(1, 10);
  });

  it("uses the direct rating and squashes implicit signals", () => {
    const score = computeItemScore(
      { directRating: -1, implicit: 2, ageDays: 0 },
      DEFAULT_SCORING_CONFIG,
    );

    expect(score.direct).toBe(-1);
    expect(score.implicit).toBeCloseTo(Math.tanh(1), 10);
  });

  it("defaults a missing AI importance to 0.5", () => {
    expect(
      computeItemScore({ implicit: 0, ageDays: 0 }, DEFAULT_SCORING_CONFIG).ai,
    ).toBe(0.5);
    expect(
      computeItemScore(
        { implicit: 0, aiImportance: null, ageDays: 0 },
        DEFAULT_SCORING_CONFIG,
      ).ai,
    ).toBe(0.5);
    expect(
      computeItemScore(
        { implicit: 0, aiImportance: 0.9, ageDays: 0 },
        DEFAULT_SCORING_CONFIG,
      ).ai,
    ).toBe(0.9);
  });

  it("computes freshness from age and the configured half-life", () => {
    expect(
      computeItemScore({ implicit: 0, ageDays: 7 }, DEFAULT_SCORING_CONFIG)
        .fresh,
    ).toBeCloseTo(0.5, 10);
    expect(
      computeItemScore({ implicit: 0, ageDays: 14 }, DEFAULT_SCORING_CONFIG)
        .fresh,
    ).toBeCloseTo(0.25, 10);
  });

  it("composes interest and priority from all components", () => {
    const score = computeItemScore(
      {
        embedding: [1, 0],
        preferenceVector: [1, 0],
        tagScores: [0.5, -0.5],
        feedRating: 1,
        feedSignalSum: 0,
        directRating: 1,
        implicit: 0,
        aiImportance: 1,
        ageDays: 0,
      },
      DEFAULT_SCORING_CONFIG,
    );

    expect(score.interest).toBeCloseTo(0.655, 10);
    expect(score.priority).toBeCloseTo(0.931, 10);
  });
});
