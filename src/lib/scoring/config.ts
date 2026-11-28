export interface ScoringConfig {
  wContent: number;
  wTag: number;
  wFeed: number;
  wDirect: number;
  wImplicit: number;
  wAi: number;
  wInterest: number;
  wFresh: number;
  freshnessHalfLifeDays: number;
  coldStartPriority: number;
}

/**
 * Default scoring weights. These are intentionally not part of SystemConfig:
 * overrides are supplied through environment variables only.
 */
export const DEFAULT_SCORING_CONFIG: ScoringConfig = Object.freeze({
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

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Resolves scoring weights from the environment on every call so that
 * configuration changes (including tests) never read stale values.
 */
export function getScoringConfig(): ScoringConfig {
  return {
    wContent: envNumber("W_CONTENT", DEFAULT_SCORING_CONFIG.wContent),
    wTag: envNumber("W_TAG", DEFAULT_SCORING_CONFIG.wTag),
    wFeed: envNumber("W_FEED", DEFAULT_SCORING_CONFIG.wFeed),
    wDirect: envNumber("W_DIRECT", DEFAULT_SCORING_CONFIG.wDirect),
    wImplicit: envNumber("W_IMPLICIT", DEFAULT_SCORING_CONFIG.wImplicit),
    wAi: envNumber("W_AI", DEFAULT_SCORING_CONFIG.wAi),
    wInterest: envNumber("W_INTEREST", DEFAULT_SCORING_CONFIG.wInterest),
    wFresh: envNumber("W_FRESH", DEFAULT_SCORING_CONFIG.wFresh),
    freshnessHalfLifeDays: envNumber(
      "FRESHNESS_HALF_LIFE_DAYS",
      DEFAULT_SCORING_CONFIG.freshnessHalfLifeDays,
    ),
    coldStartPriority: envNumber(
      "COLD_START_PRIORITY",
      DEFAULT_SCORING_CONFIG.coldStartPriority,
    ),
  };
}
