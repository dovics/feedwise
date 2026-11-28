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
      consecutiveFailures: 3,
      lastError: "timed out",
      lastFetchedAt: new Date("2026-01-01T00:00:00.000Z"),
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
      lastError: "timed out",
      consecutiveFailures: 3,
      lastFetchedAt: "2026-01-01T00:00:00.000Z",
    });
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
