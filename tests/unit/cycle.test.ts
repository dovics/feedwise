import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { runSyncCycle } from "@/lib/sync/cycle";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  batchSize: 10,
  concurrency: 2,
  scoringEnabled: true,
};

/**
 * Every phase is injected so the unit test never touches the database. The
 * recorded call order is the contract the worker relies on.
 */
describe("runSyncCycle", () => {
  it("runs sync, embedding, AI, scoring, cleanup and heartbeat in order", async () => {
    const calls: string[] = [];

    const stats = await runSyncCycle(config, {
      listDueFeeds: async () => ["feed-1"],
      syncFeed: async () => {
        calls.push("sync");
        return { status: "new", newItems: 1, userIds: ["u1"] };
      },
      processEmbeddingQueue: async () => {
        calls.push("embedding");
        return { processed: 1, failed: 0, skipped: 0 };
      },
      processAiScoreQueue: async () => {
        calls.push("ai");
        return { processed: 1, failed: 0, skipped: 0 };
      },
      listUsersToScore: async () => ["u1"],
      recomputeUserScores: async () => {
        calls.push("score");
        return { scored: 1 };
      },
      cleanupOrphanCaches: async () => {
        calls.push("cleanup");
      },
      writeHeartbeat: async () => {
        calls.push("heartbeat");
      },
    });

    expect(calls).toEqual([
      "sync",
      "embedding",
      "ai",
      "score",
      "cleanup",
      "heartbeat",
    ]);
    expect(stats).toMatchObject({
      feedsProcessed: 1,
      newItems: 1,
      feedErrors: 0,
      usersScored: 1,
      embeddings: { processed: 1, failed: 0, skipped: 0 },
      aiScores: { processed: 1, failed: 0, skipped: 0 },
    });
    expect(stats.startedAt).toEqual(expect.any(String));
    expect(Number.isNaN(Date.parse(stats.startedAt))).toBe(false);
    expect(stats.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("counts a failing feed without aborting the cycle", async () => {
    const stats = await runSyncCycle(config, {
      listDueFeeds: async () => ["ok", "throws", "reports-error"],
      syncFeed: async (feedId) => {
        if (feedId === "throws") {
          throw new Error("boom");
        }
        if (feedId === "reports-error") {
          return {
            status: "error",
            newItems: 0,
            userIds: [],
            error: "unreachable",
          };
        }
        return { status: "new", newItems: 2, userIds: ["u1"] };
      },
      processEmbeddingQueue: async () => ({
        processed: 0,
        failed: 0,
        skipped: 0,
      }),
      processAiScoreQueue: async () => ({ processed: 0, failed: 0, skipped: 0 }),
      listUsersToScore: async () => [],
      recomputeUserScores: async () => ({ scored: 0 }),
      cleanupOrphanCaches: async () => {},
      writeHeartbeat: async () => {},
    });

    expect(stats.feedsProcessed).toBe(3);
    expect(stats.feedErrors).toBe(2);
    expect(stats.newItems).toBe(2);
  });
});
