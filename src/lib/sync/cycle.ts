import type { QueueResult as AiScoreQueueResult } from "./ai-score-queue";
import type { SyncConfig } from "./config";
import type { QueueResult as ContentQueueResult } from "./content-queue";
import type { QueueResult as EmbeddingQueueResult } from "./embedding-queue";
import { mapWithConcurrency } from "./map-concurrency";
import type { SyncFeedResult } from "./sync-feed";

/** Upper bound on how long one cycle spends draining due feeds. */
const CYCLE_FEED_BUDGET_MS = 8 * 60 * 1000;
/** Cached embeddings/scores unused for this long and unreferenced are pruned. */
const ORPHAN_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60_000;

/**
 * Statistics from one worker cycle. `embeddings`/`aiScores` keep the queue's
 * `{ processed, failed, skipped }` shape so the admin endpoint can show queue
 * throughput without re-querying.
 */
export interface CycleStats {
  startedAt: string;
  durationMs: number;
  feedsProcessed: number;
  newItems: number;
  feedErrors: number;
  contents: ContentQueueResult;
  embeddings: EmbeddingQueueResult;
  aiScores: AiScoreQueueResult;
  usersScored: number;
}

/**
 * Injection seams for {@link runSyncCycle}. The default implementation uses
 * the real modules; tests supply fakes so no database or network is required.
 */
export interface CycleDeps {
  listDueFeeds(
    now: Date,
    limit: number,
    excludeFeedIds: ReadonlySet<string>,
  ): Promise<string[]>;
  syncFeed(
    feedId: string,
    options: { now: Date; config: SyncConfig },
  ): Promise<SyncFeedResult>;
  processContentQueue(config: SyncConfig): Promise<ContentQueueResult>;
  processEmbeddingQueue(config: SyncConfig): Promise<EmbeddingQueueResult>;
  processAiScoreQueue(config: SyncConfig): Promise<AiScoreQueueResult>;
  listUsersToScore(now: Date, config: SyncConfig): Promise<string[]>;
  recomputeUserScores(
    userId: string,
    config: SyncConfig,
    now: Date,
  ): Promise<{ scored: number }>;
  cleanupOrphanCaches(now: Date): Promise<void>;
  writeHeartbeat(stats: CycleStats): Promise<void>;
}

/**
 * Real dependencies. Every module that reaches Prisma is imported lazily so
 * importing this file (for example from a fake-only unit test) does not
 * instantiate the Prisma client.
 */
const defaultDeps: CycleDeps = {
  async listDueFeeds(now, limit, excludeFeedIds) {
    const { prisma } = await import("@/lib/prisma");
    const feeds = await prisma.feed.findMany({
      where: {
        OR: [{ nextFetchAt: { lte: now } }, { nextFetchAt: null }],
        ...(excludeFeedIds.size > 0
          ? { id: { notIn: [...excludeFeedIds] } }
          : {}),
      },
      orderBy: { nextFetchAt: { sort: "asc", nulls: "first" } },
      take: limit,
      select: { id: true },
    });
    return feeds.map((feed) => feed.id);
  },

  async syncFeed(feedId, options) {
    const { syncFeed } = await import("./sync-feed");
    return syncFeed(feedId, options);
  },

  async processContentQueue(config) {
    const { processContentQueue } = await import("./content-queue");
    return processContentQueue(config);
  },

  async processEmbeddingQueue(config) {
    const { processEmbeddingQueue } = await import("./embedding-queue");
    return processEmbeddingQueue(config);
  },

  async processAiScoreQueue(config) {
    const { processAiScoreQueue } = await import("./ai-score-queue");
    return processAiScoreQueue(config);
  },

  async listUsersToScore(now, config) {
    const { prisma } = await import("@/lib/prisma");
    const minIntervalMs =
      Math.max(0, config.scoreMinIntervalMinutes) * MS_PER_MINUTE;
    const lastScoredBefore = new Date(now.getTime() - minIntervalMs);

    const rows = await prisma.userPreference.findMany({
      where: {
        needsRescore: true,
        OR: [
          { lastScoredAt: null },
          { lastScoredAt: { lte: lastScoredBefore } },
        ],
      },
      select: { userId: true },
    });
    return rows.map((row) => row.userId);
  },

  async recomputeUserScores(userId, config, now) {
    const { recomputeUserScores } = await import("@/lib/scoring/recompute");
    return recomputeUserScores(userId, config, now);
  },

  async cleanupOrphanCaches(now) {
    const { prisma } = await import("@/lib/prisma");
    const cutoffIso = new Date(
      now.getTime() - ORPHAN_CACHE_TTL_MS,
    ).toISOString();

    // Keep rows still referenced by an item; only unreferenced cache entries
    // older than 30 days are removed.
    await prisma.$executeRaw`
      DELETE FROM "content_embedding" AS c
       WHERE (c."created_at" AT TIME ZONE 'UTC') < ${cutoffIso}::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM "item" AS i WHERE i."content_hash" = c."hash"
         )`;
    await prisma.$executeRaw`
      DELETE FROM "content_score" AS c
       WHERE (c."created_at" AT TIME ZONE 'UTC') < ${cutoffIso}::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM "item" AS i WHERE i."content_hash" = c."hash"
         )`;
  },

  async writeHeartbeat(stats) {
    const { writeHeartbeat } = await import("../../../worker/heartbeat");
    return writeHeartbeat(stats);
  },
};

/**
 * Processes due feeds in `config.batchSize` batches until none remain or the
 * 8-minute feed budget is spent, then drains the content, embedding and AI
 * queues, rescores dirty users, prunes orphaned caches, and finally writes the
 * heartbeat. A single feed failure is counted and logged but never aborts the
 * other phases.
 */
export async function runSyncCycle(
  config: SyncConfig,
  deps: CycleDeps = defaultDeps,
): Promise<CycleStats> {
  const startedAt = new Date();
  const feedDeadline = startedAt.getTime() + CYCLE_FEED_BUDGET_MS;
  const batchSize = Math.max(1, Math.floor(config.batchSize));
  const processedFeedIds = new Set<string>();

  let feedsProcessed = 0;
  let newItems = 0;
  let feedErrors = 0;

  while (Date.now() < feedDeadline) {
    const dueFeedIds = await deps.listDueFeeds(
      startedAt,
      batchSize,
      processedFeedIds,
    );
    const freshFeedIds = dueFeedIds.filter(
      (feedId) => !processedFeedIds.has(feedId),
    );
    if (freshFeedIds.length === 0) {
      break;
    }

    for (const feedId of freshFeedIds) {
      processedFeedIds.add(feedId);
    }

    await mapWithConcurrency(
      freshFeedIds,
      config.concurrency,
      async (feedId): Promise<void> => {
        try {
          const result = await deps.syncFeed(feedId, {
            now: startedAt,
            config,
          });
          newItems += result.newItems;
          if (result.status === "error") {
            feedErrors += 1;
            console.error(
              `[sync] feed ${feedId} failed: ${result.error ?? "unknown error"}`,
            );
          }
        } catch (error) {
          feedErrors += 1;
          console.error(`[sync] feed ${feedId} threw`, error);
        }
        feedsProcessed += 1;
      },
    );

    if (dueFeedIds.length < batchSize) {
      break;
    }
  }

  // Post-feed phases are isolated: a transient queue, scoring or cleanup
  // failure must not prevent the heartbeat write (an absent heartbeat marks
  // the worker as stopped even though it is alive). A failed phase contributes
  // a zeroed result and the cycle keeps the stats accumulated so far.
  // Content fetching runs first: it fills the reader body, which is what the
  // user sees next, and is independent of the embedding and scoring queues.
  let contents: ContentQueueResult;
  try {
    contents = await deps.processContentQueue(config);
  } catch (error) {
    console.error("[sync] content queue failed", error);
    contents = { processed: 0, failed: 0, skipped: 0 };
  }

  let embeddings: EmbeddingQueueResult;
  try {
    embeddings = await deps.processEmbeddingQueue(config);
  } catch (error) {
    console.error("[sync] embedding queue failed", error);
    embeddings = { processed: 0, failed: 0, skipped: 0 };
  }

  let aiScores: AiScoreQueueResult;
  try {
    aiScores = await deps.processAiScoreQueue(config);
  } catch (error) {
    console.error("[sync] AI score queue failed", error);
    aiScores = { processed: 0, failed: 0, skipped: 0 };
  }

  let usersScored = 0;
  try {
    const userIds = config.scoringEnabled
      ? await deps.listUsersToScore(startedAt, config)
      : [];
    for (const userId of userIds) {
      try {
        await deps.recomputeUserScores(userId, config, startedAt);
        usersScored += 1;
      } catch (error) {
        console.error(`[score] user ${userId} recompute failed`, error);
      }
    }
  } catch (error) {
    console.error("[score] user selection failed", error);
  }

  try {
    await deps.cleanupOrphanCaches(startedAt);
  } catch (error) {
    console.error("[sync] orphan cache cleanup failed", error);
  }

  const stats: CycleStats = {
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    feedsProcessed,
    newItems,
    feedErrors,
    contents,
    embeddings,
    aiScores,
    usersScored,
  };
  await deps.writeHeartbeat(stats);
  return stats;
}

/**
 * Sleeps for up to `ms`, waking early when `isStopping()` becomes true. The
 * worker uses this so SIGTERM does not have to wait out a full interval.
 */
export async function sleepInterruptible(
  ms: number,
  isStopping: () => boolean,
): Promise<void> {
  const deadline = Date.now() + Math.max(0, ms);

  while (!isStopping()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, Math.min(remaining, 250));
    });
  }
}
