import { afterEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_SYNC_CONFIG,
  getSyncConfig,
  mergeSyncConfig,
  resetSyncConfigCache,
} from "@/lib/sync/config";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: {
      findMany: vi.fn(),
    },
  },
}));

describe("mergeSyncConfig", () => {
  it("falls back to defaults for missing and invalid values", () => {
    const c = mergeSyncConfig([
      { key: "SYNC_INTERVAL_MINUTES", value: "15" },
      { key: "AI_SCORING_ENABLED", value: "false" },
      { key: "RECOMMEND_MIN_SCORE", value: "not-a-number" },
    ]);
    expect(c.intervalMinutes).toBe(15);
    expect(c.aiScoringEnabled).toBe(false);
    expect(c.recommendMinScore).toBe(0.55);
  });

  it("returns the defaults when there are no rows", () => {
    expect(mergeSyncConfig([])).toEqual(DEFAULT_SYNC_CONFIG);
  });

  it("defaults content fetching on, at 100 per cycle, with the known blocklist", () => {
    const c = mergeSyncConfig([]);
    expect(c.contentFetchEnabled).toBe(true);
    expect(c.contentFetchMaxItemsPerCycle).toBe(100);
    expect(c.contentFetchHostBlocklist).toContain("t.me");
    expect(c.contentFetchHostBlocklist).toContain("telegram.*");
    expect(c.maxItemsPerFeed).toBe(300);
  });

  it("only accepts literal true/false for booleans", () => {
    const c = mergeSyncConfig([
      { key: "EMBEDDING_ENABLED", value: "TRUE" },
      { key: "SCORING_ENABLED", value: "1" },
    ]);
    expect(c.embeddingEnabled).toBe(DEFAULT_SYNC_CONFIG.embeddingEnabled);
    expect(c.scoringEnabled).toBe(DEFAULT_SYNC_CONFIG.scoringEnabled);
  });

  it("ignores non-finite and blank numbers", () => {
    const c = mergeSyncConfig([
      { key: "SYNC_BATCH_SIZE", value: "Infinity" },
      { key: "SCORE_WINDOW_DAYS", value: "" },
    ]);
    expect(c.batchSize).toBe(DEFAULT_SYNC_CONFIG.batchSize);
    expect(c.scoreWindowDays).toBe(DEFAULT_SYNC_CONFIG.scoreWindowDays);
  });

  it("maps every valid key onto its field", () => {
    const c = mergeSyncConfig([
      { key: "SYNC_INTERVAL_MINUTES", value: "15" },
      { key: "SYNC_CONCURRENCY", value: "6" },
      { key: "SYNC_BATCH_SIZE", value: "250" },
      { key: "EMBEDDING_ENABLED", value: "false" },
      { key: "EMBEDDING_MODEL", value: "text-embedding-3-large" },
      { key: "AI_SCORING_ENABLED", value: "false" },
      { key: "AI_SCORE_MODEL", value: "gpt-custom" },
      { key: "AI_SCORE_BATCH_SIZE", value: "20" },
      { key: "AI_SCORE_CONCURRENCY", value: "3" },
      { key: "AI_SCORE_MAX_ITEMS_PER_CYCLE", value: "400" },
      { key: "SCORING_ENABLED", value: "false" },
      { key: "SCORE_WINDOW_DAYS", value: "60" },
      { key: "RATING_LOOKBACK_DAYS", value: "365" },
      { key: "RATING_HALF_LIFE_DAYS", value: "45" },
      { key: "SCORE_MIN_INTERVAL_MINUTES", value: "5" },
      { key: "RECOMMEND_MIN_SCORE", value: "0.7" },
      { key: "CONTENT_FETCH_ENABLED", value: "false" },
      { key: "CONTENT_FETCH_MAX_ITEMS_PER_CYCLE", value: "50" },
      { key: "CONTENT_FETCH_HOST_BLOCKLIST", value: "t.me,telegram.*" },
      { key: "max_items_per_feed", value: "250" },
    ]);
    expect(c).toEqual({
      intervalMinutes: 15,
      concurrency: 6,
      batchSize: 250,
      embeddingEnabled: false,
      embeddingModel: "text-embedding-3-large",
      aiScoringEnabled: false,
      aiScoreModel: "gpt-custom",
      aiScoreBatchSize: 20,
      aiScoreConcurrency: 3,
      aiScoreMaxItemsPerCycle: 400,
      scoringEnabled: false,
      scoreWindowDays: 60,
      ratingLookbackDays: 365,
      ratingHalfLifeDays: 45,
      scoreMinIntervalMinutes: 5,
      recommendMinScore: 0.7,
      contentFetchEnabled: false,
      contentFetchMaxItemsPerCycle: 50,
      contentFetchHostBlocklist: "t.me,telegram.*",
      maxItemsPerFeed: 250,
    });
  });
});

describe("mergeSyncConfig environment defaults", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses environment variables when no DB row exists", () => {
    vi.stubEnv("SYNC_INTERVAL_MINUTES", "30");
    vi.stubEnv("EMBEDDING_ENABLED", "false");
    vi.stubEnv("EMBEDDING_MODEL", "env-embedding-model");
    vi.stubEnv("RECOMMEND_MIN_SCORE", "0.7");

    const c = mergeSyncConfig([]);

    expect(c.intervalMinutes).toBe(30);
    expect(c.embeddingEnabled).toBe(false);
    expect(c.embeddingModel).toBe("env-embedding-model");
    expect(c.recommendMinScore).toBe(0.7);
  });

  it("uses the environment when a DB row is invalid", () => {
    vi.stubEnv("SYNC_INTERVAL_MINUTES", "25");

    const c = mergeSyncConfig([
      { key: "SYNC_INTERVAL_MINUTES", value: "not-a-number" },
    ]);

    expect(c.intervalMinutes).toBe(25);
  });

  it("lets a valid DB row override the environment", () => {
    vi.stubEnv("SYNC_INTERVAL_MINUTES", "30");
    vi.stubEnv("AI_SCORING_ENABLED", "true");

    const c = mergeSyncConfig([
      { key: "SYNC_INTERVAL_MINUTES", value: "7" },
      { key: "AI_SCORING_ENABLED", value: "false" },
    ]);

    expect(c.intervalMinutes).toBe(7);
    expect(c.aiScoringEnabled).toBe(false);
  });
});

describe("getSyncConfig", () => {
  afterEach(() => {
    resetSyncConfigCache();
    vi.mocked(prisma.systemConfig.findMany).mockReset();
    vi.restoreAllMocks();
  });

  it("caches the merged config for 60 seconds and supports force refresh", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const findMany = vi.mocked(prisma.systemConfig.findMany);
    findMany.mockResolvedValue([
      { key: "SYNC_INTERVAL_MINUTES", value: "15" },
    ] as never);

    resetSyncConfigCache();
    expect((await getSyncConfig()).intervalMinutes).toBe(15);
    expect((await getSyncConfig()).intervalMinutes).toBe(15);
    expect(findMany).toHaveBeenCalledTimes(1);

    findMany.mockResolvedValue([
      { key: "SYNC_INTERVAL_MINUTES", value: "20" },
    ] as never);
    expect((await getSyncConfig({ force: true })).intervalMinutes).toBe(20);
    expect(findMany).toHaveBeenCalledTimes(2);

    now.mockReturnValue(1_000_000 + 60_001);
    expect((await getSyncConfig()).intervalMinutes).toBe(20);
    expect(findMany).toHaveBeenCalledTimes(3);
  });
});
