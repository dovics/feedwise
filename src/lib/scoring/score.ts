import type { ScoringConfig } from "./config";
import { clamp, cosineSimilarity, decay, tanhSquash } from "./math";

/**
 * Inputs for scoring one item for one user.
 *
 * `embedding` is the item embedding, `preferenceVector` the user's normalized
 * preference vector. `tagScores` are the user's tag preference scores for the
 * item's feed tags (averaged internally). `feedSignalSum` is the raw aggregate
 * of the feed's event signals (before squashing). `implicit` is this item's raw
 * event signal sum produced by `aggregateEventSignals` (before squashing).
 * `aiImportance` is the shared AI score in [0, 1] (defaults to 0.5).
 */
export interface ItemScoreInput {
  embedding?: number[] | null;
  preferenceVector?: number[] | null;
  tagScores?: number[] | null;
  feedRating?: number | null;
  feedSignalSum?: number | null;
  directRating?: number | null;
  implicit: number;
  aiImportance?: number | null;
  ageDays: number;
}

export interface ItemScoreComponents {
  content: number;
  tag: number;
  feed: number;
  direct: number;
  implicit: number;
  interest: number;
  ai: number;
  fresh: number;
  priority: number;
}

function finiteOr(value: number | null | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export interface InterestInput {
  content: number;
  tag: number;
  feed: number;
  direct: number;
  implicit: number;
}

/**
 * Weighted personal interest in [-1, 1]:
 * `0.45*content + 0.20*tag + 0.15*feed + 0.10*direct + 0.10*implicit`.
 */
export function computeInterest(
  input: InterestInput,
  config: ScoringConfig,
): number {
  return clamp(
    config.wContent * input.content +
      config.wTag * input.tag +
      config.wFeed * input.feed +
      config.wDirect * input.direct +
      config.wImplicit * input.implicit,
    -1,
    1,
  );
}

export interface PriorityInput {
  ai: number;
  interest: number;
  fresh: number;
}

/**
 * Final priority in [0, 1]. `interest` is expected in [-1, 1] and is mapped to
 * [0, 1] internally; `ai` and `fresh` are clamped to [0, 1] first.
 */
export function computePriority(
  input: PriorityInput,
  config: ScoringConfig,
): number {
  const interest01 = (clamp(input.interest, -1, 1) + 1) / 2;
  const ai = clamp(input.ai, 0, 1);
  const fresh = clamp(input.fresh, 0, 1);

  return clamp(
    config.wAi * ai + config.wInterest * interest01 + config.wFresh * fresh,
    0,
    1,
  );
}

/**
 * Computes the full score breakdown for one item. Missing embeddings, empty or
 * mismatched preference vectors yield `content = 0`; a missing AI importance
 * yields the neutral `ai = 0.5`.
 */
export function computeItemScore(
  input: ItemScoreInput,
  config: ScoringConfig,
): ItemScoreComponents {
  const content = clamp(
    cosineSimilarity(input.embedding ?? [], input.preferenceVector ?? []),
    -1,
    1,
  );

  const tagValues = (input.tagScores ?? []).filter((value) =>
    Number.isFinite(value),
  );
  const tag =
    tagValues.length === 0
      ? 0
      : clamp(
          tagValues.reduce((sum, value) => sum + value, 0) /
            tagValues.length,
          -1,
          1,
        );

  const feed = clamp(
    0.7 * finiteOr(input.feedRating, 0) +
      0.3 * tanhSquash(finiteOr(input.feedSignalSum, 0), 5),
    -1,
    1,
  );

  const direct = clamp(finiteOr(input.directRating, 0), -1, 1);

  const implicit = tanhSquash(finiteOr(input.implicit, 0), 2);

  const interest = computeInterest(
    { content, tag, feed, direct, implicit },
    config,
  );

  const ai = clamp(finiteOr(input.aiImportance, 0.5), 0, 1);
  const ageDays = finiteOr(input.ageDays, 0);
  const fresh = decay(ageDays, config.freshnessHalfLifeDays);

  const priority = computePriority({ ai, interest, fresh }, config);

  return { content, tag, feed, direct, implicit, interest, ai, fresh, priority };
}
