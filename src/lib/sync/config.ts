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

function parseOptionalNumber(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") {
    return undefined;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return undefined;
}

/**
 * Resolves a numeric setting with DB > environment > default precedence. The
 * environment is the deployment default; a `SystemConfig` row always wins when
 * present and valid.
 */
function resolveNumber(
  values: Map<string, string>,
  envName: string,
  fallback: number,
): number {
  return (
    parseOptionalNumber(values.get(envName)) ??
    parseOptionalNumber(process.env[envName]) ??
    fallback
  );
}

function resolveBoolean(
  values: Map<string, string>,
  envName: string,
  fallback: boolean,
): boolean {
  return (
    parseOptionalBoolean(values.get(envName)) ??
    parseOptionalBoolean(process.env[envName]) ??
    fallback
  );
}

/**
 * Strings have no invalid representation: an explicit DB row (including an
 * empty one, which means "fall back to OPENAI_MODEL" for `AI_SCORE_MODEL`) wins.
 * Otherwise a non-empty environment value is used before the default.
 */
function resolveString(
  values: Map<string, string>,
  envName: string,
  fallback: string,
): string {
  const fromDb = values.get(envName);
  if (fromDb !== undefined) {
    return fromDb;
  }

  const fromEnv = process.env[envName];
  return fromEnv !== undefined && fromEnv !== "" ? fromEnv : fallback;
}

/**
 * Applies SystemConfig rows over the defaults. Precedence is: valid DB row,
 * then the matching environment variable, then `DEFAULT_SYNC_CONFIG`. Unknown
 * rows are ignored.
 */
export function mergeSyncConfig(rows: SyncConfigRow[]): SyncConfig {
  const values = new Map(rows.map((row) => [row.key, row.value]));

  return {
    intervalMinutes: resolveNumber(
      values,
      "SYNC_INTERVAL_MINUTES",
      DEFAULT_SYNC_CONFIG.intervalMinutes,
    ),
    concurrency: resolveNumber(
      values,
      "SYNC_CONCURRENCY",
      DEFAULT_SYNC_CONFIG.concurrency,
    ),
    batchSize: resolveNumber(
      values,
      "SYNC_BATCH_SIZE",
      DEFAULT_SYNC_CONFIG.batchSize,
    ),
    embeddingEnabled: resolveBoolean(
      values,
      "EMBEDDING_ENABLED",
      DEFAULT_SYNC_CONFIG.embeddingEnabled,
    ),
    embeddingModel: resolveString(
      values,
      "EMBEDDING_MODEL",
      DEFAULT_SYNC_CONFIG.embeddingModel,
    ),
    aiScoringEnabled: resolveBoolean(
      values,
      "AI_SCORING_ENABLED",
      DEFAULT_SYNC_CONFIG.aiScoringEnabled,
    ),
    aiScoreModel: resolveString(
      values,
      "AI_SCORE_MODEL",
      DEFAULT_SYNC_CONFIG.aiScoreModel,
    ),
    aiScoreBatchSize: resolveNumber(
      values,
      "AI_SCORE_BATCH_SIZE",
      DEFAULT_SYNC_CONFIG.aiScoreBatchSize,
    ),
    aiScoreConcurrency: resolveNumber(
      values,
      "AI_SCORE_CONCURRENCY",
      DEFAULT_SYNC_CONFIG.aiScoreConcurrency,
    ),
    aiScoreMaxItemsPerCycle: resolveNumber(
      values,
      "AI_SCORE_MAX_ITEMS_PER_CYCLE",
      DEFAULT_SYNC_CONFIG.aiScoreMaxItemsPerCycle,
    ),
    scoringEnabled: resolveBoolean(
      values,
      "SCORING_ENABLED",
      DEFAULT_SYNC_CONFIG.scoringEnabled,
    ),
    scoreWindowDays: resolveNumber(
      values,
      "SCORE_WINDOW_DAYS",
      DEFAULT_SYNC_CONFIG.scoreWindowDays,
    ),
    ratingLookbackDays: resolveNumber(
      values,
      "RATING_LOOKBACK_DAYS",
      DEFAULT_SYNC_CONFIG.ratingLookbackDays,
    ),
    ratingHalfLifeDays: resolveNumber(
      values,
      "RATING_HALF_LIFE_DAYS",
      DEFAULT_SYNC_CONFIG.ratingHalfLifeDays,
    ),
    scoreMinIntervalMinutes: resolveNumber(
      values,
      "SCORE_MIN_INTERVAL_MINUTES",
      DEFAULT_SYNC_CONFIG.scoreMinIntervalMinutes,
    ),
    recommendMinScore: resolveNumber(
      values,
      "RECOMMEND_MIN_SCORE",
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

/**
 * Clears the in-process config cache. Called after an admin config write (so
 * the change is visible immediately) and from tests.
 */
export function resetSyncConfigCache(): void {
  cachedConfig = undefined;
  cacheExpiresAt = 0;
}
