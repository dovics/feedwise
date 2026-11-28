import { prisma } from "@/lib/prisma";

export interface SyncConfig {
  intervalMinutes: number;
  concurrency: number;
  batchSize: number;
  embeddingEnabled: boolean;
  embeddingModel: string;
  aiScoringEnabled: boolean;
  aiScoreModel: string;
  aiScoreBatchSize: number;
  aiScoreConcurrency: number;
  aiScoreMaxItemsPerCycle: number;
  scoringEnabled: boolean;
  scoreWindowDays: number;
  ratingLookbackDays: number;
  ratingHalfLifeDays: number;
  scoreMinIntervalMinutes: number;
  recommendMinScore: number;
}

/**
 * Runtime switches and thresholds for sync/scoring. Scoring weights (W_*) are
 * intentionally excluded: they live in `src/lib/scoring/config.ts` and are
 * environment-only so the admin panel cannot tune them.
 */
export const DEFAULT_SYNC_CONFIG: SyncConfig = Object.freeze({
  intervalMinutes: 10,
  concurrency: 5,
  batchSize: 500,
  embeddingEnabled: true,
  embeddingModel: "text-embedding-3-small",
  aiScoringEnabled: true,
  aiScoreModel: "",
  aiScoreBatchSize: 10,
  aiScoreConcurrency: 2,
  aiScoreMaxItemsPerCycle: 200,
  scoringEnabled: true,
  scoreWindowDays: 30,
  ratingLookbackDays: 180,
  ratingHalfLifeDays: 90,
  scoreMinIntervalMinutes: 10,
  recommendMinScore: 0.55,
});

export interface SyncConfigRow {
  key: string;
  value: string;
}

const CACHE_TTL_MS = 60_000;

let cachedConfig: SyncConfig | undefined;
let cacheExpiresAt = 0;

function parseNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return fallback;
}

function parseString(raw: string | undefined, fallback: string): string {
  return raw === undefined ? fallback : raw;
}

/**
 * Applies SystemConfig rows over the defaults. Missing or invalid values fall
 * back to `DEFAULT_SYNC_CONFIG`; unknown rows are ignored.
 */
export function mergeSyncConfig(rows: SyncConfigRow[]): SyncConfig {
  const values = new Map(rows.map((row) => [row.key, row.value]));

  return {
    intervalMinutes: parseNumber(
      values.get("SYNC_INTERVAL_MINUTES"),
      DEFAULT_SYNC_CONFIG.intervalMinutes,
    ),
    concurrency: parseNumber(
      values.get("SYNC_CONCURRENCY"),
      DEFAULT_SYNC_CONFIG.concurrency,
    ),
    batchSize: parseNumber(
      values.get("SYNC_BATCH_SIZE"),
      DEFAULT_SYNC_CONFIG.batchSize,
    ),
    embeddingEnabled: parseBoolean(
      values.get("EMBEDDING_ENABLED"),
      DEFAULT_SYNC_CONFIG.embeddingEnabled,
    ),
    embeddingModel: parseString(
      values.get("EMBEDDING_MODEL"),
      DEFAULT_SYNC_CONFIG.embeddingModel,
    ),
    aiScoringEnabled: parseBoolean(
      values.get("AI_SCORING_ENABLED"),
      DEFAULT_SYNC_CONFIG.aiScoringEnabled,
    ),
    aiScoreModel: parseString(
      values.get("AI_SCORE_MODEL"),
      DEFAULT_SYNC_CONFIG.aiScoreModel,
    ),
    aiScoreBatchSize: parseNumber(
      values.get("AI_SCORE_BATCH_SIZE"),
      DEFAULT_SYNC_CONFIG.aiScoreBatchSize,
    ),
    aiScoreConcurrency: parseNumber(
      values.get("AI_SCORE_CONCURRENCY"),
      DEFAULT_SYNC_CONFIG.aiScoreConcurrency,
    ),
    aiScoreMaxItemsPerCycle: parseNumber(
      values.get("AI_SCORE_MAX_ITEMS_PER_CYCLE"),
      DEFAULT_SYNC_CONFIG.aiScoreMaxItemsPerCycle,
    ),
    scoringEnabled: parseBoolean(
      values.get("SCORING_ENABLED"),
      DEFAULT_SYNC_CONFIG.scoringEnabled,
    ),
    scoreWindowDays: parseNumber(
      values.get("SCORE_WINDOW_DAYS"),
      DEFAULT_SYNC_CONFIG.scoreWindowDays,
    ),
    ratingLookbackDays: parseNumber(
      values.get("RATING_LOOKBACK_DAYS"),
      DEFAULT_SYNC_CONFIG.ratingLookbackDays,
    ),
    ratingHalfLifeDays: parseNumber(
      values.get("RATING_HALF_LIFE_DAYS"),
      DEFAULT_SYNC_CONFIG.ratingHalfLifeDays,
    ),
    scoreMinIntervalMinutes: parseNumber(
      values.get("SCORE_MIN_INTERVAL_MINUTES"),
      DEFAULT_SYNC_CONFIG.scoreMinIntervalMinutes,
    ),
    recommendMinScore: parseNumber(
      values.get("RECOMMEND_MIN_SCORE"),
      DEFAULT_SYNC_CONFIG.recommendMinScore,
    ),
  };
}

/**
 * Loads the merged config from the database, caching the result for 60 seconds.
 * Pass `{ force: true }` to bypass the cache.
 */
export async function getSyncConfig(
  options?: { force?: boolean },
): Promise<SyncConfig> {
  const now = Date.now();
  if (!options?.force && cachedConfig !== undefined && now < cacheExpiresAt) {
    return cachedConfig;
  }

  const rows = await prisma.systemConfig.findMany({
    select: { key: true, value: true },
  });

  const config = mergeSyncConfig(rows);
  cachedConfig = config;
  cacheExpiresAt = Date.now() + CACHE_TTL_MS;
  return config;
}

/** Clears the in-process config cache. Intended for tests. */
export function resetSyncConfigCache(): void {
  cachedConfig = undefined;
  cacheExpiresAt = 0;
}
