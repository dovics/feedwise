import { beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getWorkerStatus } from "@/app/api/admin/worker/route";
import {
  createTestFeed,
  createTestUser,
  resetDatabase,
} from "../helpers/db";

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

const mockedGetServerSession = vi.mocked(getServerSession);
const MS_PER_DAY = 86_400_000;

/** Signs the following requests in as `userId` with the given role. */
function signInAs(userId: string, role = "USER"): void {
  mockedGetServerSession.mockResolvedValue({
    user: {
      id: userId,
      email: `${userId}@example.com`,
      name: "Test User",
      role,
    },
    expires: new Date(Date.now() + MS_PER_DAY).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("admin worker API", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({
      where: {
        key: {
          in: ["WORKER_HEARTBEAT", "WORKER_STATS", "SYNC_INTERVAL_MINUTES"],
        },
      },
    });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
  });

  it("rejects non-admin users with 403", async () => {
    const user = await createTestUser({ role: "USER" });
    signInAs(user.id, "USER");

    const response = await getWorkerStatus();

    expect(response.status).toBe(403);
  });

  it("returns heartbeat, stats, queue counts and failing feeds for admins", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    const brokenFeed = await createTestFeed(admin.id, {
      title: "Broken feed",
      url: "https://broken.example.com/feed.xml",
      fallbackUrls: ["https://mirror.example.com/feed.xml"],
      consecutiveFailures: 3,
      lastError: "timed out",
      lastErrorAt: new Date("2026-01-01T00:10:00.000Z"),
      lastAttemptAt: new Date("2026-01-01T00:10:00.000Z"),
      lastFetchedAt: new Date("2026-01-01T00:00:00.000Z"),
      lastSuccessAt: new Date("2026-01-01T00:00:00.000Z"),
      lastSuccessUrl: "https://mirror.example.com/feed.xml",
      nextFetchAt: new Date("2026-01-01T00:15:00.000Z"),
    });
    await createTestFeed(admin.id, { title: "Healthy feed" });

    const stats = {
      startedAt: "2026-01-01T00:00:00.000Z",
      durationMs: 1234,
      feedsProcessed: 2,
      newItems: 5,
      feedErrors: 1,
      embeddings: { processed: 1, failed: 0, skipped: 0 },
      aiScores: { processed: 1, failed: 0, skipped: 0 },
      usersScored: 1,
    };
    await prisma.systemConfig.createMany({
      data: [
        {
          key: "WORKER_HEARTBEAT",
          value: "2026-01-01T00:05:00.000Z",
        },
        { key: "WORKER_STATS", value: JSON.stringify(stats) },
      ],
    });

    const statuses = [
      { embeddingStatus: "PENDING", aiScoreStatus: "PENDING" },
      { embeddingStatus: "PENDING", aiScoreStatus: "DONE" },
      { embeddingStatus: "DONE", aiScoreStatus: "FAILED" },
    ] as const;
    for (const [index, status] of statuses.entries()) {
      await prisma.item.create({
        data: {
          feedId: brokenFeed.id,
          title: `Item ${index}`,
          embeddingStatus: status.embeddingStatus,
          aiScoreStatus: status.aiScoreStatus,
        },
      });
    }

    signInAs(admin.id, "ADMIN");

    const response = await getWorkerStatus();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      heartbeat: string | null;
      intervalMinutes: number;
      stats: typeof stats | null;
      embedding: Record<string, number>;
      aiScores: Record<string, number>;
      failingFeeds: Array<Record<string, unknown>>;
    };

    expect(body.heartbeat).toBe("2026-01-01T00:05:00.000Z");
    expect(body.intervalMinutes).toBe(10);
    expect(body.stats).toEqual(stats);
    expect(body.embedding).toEqual({ PENDING: 2, DONE: 1 });
    expect(body.aiScores).toEqual({ PENDING: 1, DONE: 1, FAILED: 1 });
    expect(body.failingFeeds).toHaveLength(1);
    expect(body.failingFeeds[0]).toMatchObject({
      id: brokenFeed.id,
      title: "Broken feed",
      url: "https://broken.example.com/feed.xml",
      fallbackUrls: ["https://mirror.example.com/feed.xml"],
      lastError: "timed out",
      lastErrorAt: "2026-01-01T00:10:00.000Z",
      consecutiveFailures: 3,
      lastAttemptAt: "2026-01-01T00:10:00.000Z",
      lastFetchedAt: "2026-01-01T00:00:00.000Z",
      lastSuccessAt: "2026-01-01T00:00:00.000Z",
      lastSuccessUrl: "https://mirror.example.com/feed.xml",
      nextFetchAt: "2026-01-01T00:15:00.000Z",
    });
  });

  it("reports today's and the last 7 days' AI usage", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    const now = new Date("2026-12-04T12:00:00.000Z");
    // Fake only Date so Prisma's own timers keep working.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
    await prisma.aiUsageDaily.createMany({
      data: [
        // Today: two models, two kinds.
        {
          date: new Date("2026-12-04T00:00:00.000Z"),
          kind: "AI_SCORE",
          model: "chat-a",
          calls: 3,
          inputTokens: 300,
          outputTokens: 60,
        },
        {
          date: new Date("2026-12-04T00:00:00.000Z"),
          kind: "EMBEDDING",
          model: "embed-a",
          calls: 5,
          inputTokens: 500,
          outputTokens: 0,
        },
        // Five days ago: inside the 7-day window.
        {
          date: new Date("2026-11-29T00:00:00.000Z"),
          kind: "SUMMARY",
          model: "chat-a",
          calls: 1,
          inputTokens: 1000,
          outputTokens: 200,
        },
        // Eight days ago: outside the window.
        {
          date: new Date("2026-11-26T00:00:00.000Z"),
          kind: "AI_SCORE",
          model: "chat-a",
          calls: 9,
          inputTokens: 9000,
          outputTokens: 900,
        },
      ],
    });
    signInAs(admin.id, "ADMIN");

    const response = await getWorkerStatus();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      aiUsage: {
        today: { calls: number; inputTokens: number; outputTokens: number };
        last7Days: {
          calls: number;
          inputTokens: number;
          outputTokens: number;
          byKind: Record<string, { calls: number; inputTokens: number; outputTokens: number }>;
        };
      };
    };

    expect(body.aiUsage.today).toEqual({
      calls: 8,
      inputTokens: 800,
      outputTokens: 60,
      byKind: {
        AI_SCORE: { calls: 3, inputTokens: 300, outputTokens: 60 },
        EMBEDDING: { calls: 5, inputTokens: 500, outputTokens: 0 },
      },
    });
    // The 8-day-old row must be excluded.
    expect(body.aiUsage.last7Days).toMatchObject({
      calls: 9,
      inputTokens: 1800,
      outputTokens: 260,
    });
    expect(body.aiUsage.last7Days.byKind).toEqual({
      AI_SCORE: { calls: 3, inputTokens: 300, outputTokens: 60 },
      EMBEDDING: { calls: 5, inputTokens: 500, outputTokens: 0 },
      SUMMARY: { calls: 1, inputTokens: 1000, outputTokens: 200 },
    });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports zeroed AI usage when no calls have been recorded", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    signInAs(admin.id, "ADMIN");

    const response = await getWorkerStatus();
    const body = (await response.json()) as {
      aiUsage: {
        today: { calls: number; inputTokens: number; outputTokens: number };
        last7Days: { calls: number; inputTokens: number; outputTokens: number };
      };
    };

    expect(body.aiUsage.today).toMatchObject({ calls: 0, inputTokens: 0, outputTokens: 0 });
    expect(body.aiUsage.last7Days).toMatchObject({ calls: 0, inputTokens: 0, outputTokens: 0 });
  });

  it("still returns the rest of the status when the usage aggregate fails", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    signInAs(admin.id, "ADMIN");
    // A missing table (e.g. the migration has not been applied yet) must not
    // take the whole admin card down.
    const spy = vi
      .spyOn(prisma.aiUsageDaily, "findMany")
      .mockRejectedValue(new Error("relation \"ai_usage_daily\" does not exist"));

    try {
      const response = await getWorkerStatus();
      const body = (await response.json()) as { heartbeat: string | null; aiUsage: unknown };

      expect(response.status).toBe(200);
      expect(body.heartbeat).toBeNull();
      expect(body.aiUsage).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("reports the configured sync interval", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    await prisma.systemConfig.create({
      data: { key: "SYNC_INTERVAL_MINUTES", value: "30" },
    });
    resetSyncConfigCache();
    signInAs(admin.id, "ADMIN");

    const response = await getWorkerStatus();

    expect(response.status).toBe(200);
    const body = (await response.json()) as { intervalMinutes: number };
    expect(body.intervalMinutes).toBe(30);
  });

  it("allows SUPER_ADMIN and reports absent worker state as null", async () => {
    const superAdmin = await createTestUser({ role: "SUPER_ADMIN" });
    signInAs(superAdmin.id, "SUPER_ADMIN");

    const response = await getWorkerStatus();

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      heartbeat: string | null;
      stats: unknown;
      embedding: Record<string, number>;
      aiScores: Record<string, number>;
      failingFeeds: unknown[];
    };
    expect(body.heartbeat).toBeNull();
    expect(body.stats).toBeNull();
    expect(body.embedding).toEqual({});
    expect(body.aiScores).toEqual({});
    expect(body.failingFeeds).toEqual([]);
  });
});
