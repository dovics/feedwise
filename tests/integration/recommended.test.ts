import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { buildEmbeddingCacheKey } from "@/lib/sync/embedding-key";
import { GET as getRecommended } from "@/app/api/items/recommended/route";
import { GET as getItemScore } from "@/app/api/items/[id]/score/route";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

const mockedGetServerSession = vi.mocked(getServerSession);
const MS_PER_DAY = 86_400_000;
const TEST_EMBEDDING_BASE_URL = "https://embed.test/v1";
const TEST_EMBEDDING_MODEL = "text-embedding-3-small";

/** Signs the following requests in as `userId`. */
function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "Test User" },
    expires: new Date(Date.now() + MS_PER_DAY).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function recommendedRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items/recommended${query}`);
}

function scoreRequest(id: string): NextRequest {
  return new NextRequest(`http://localhost/api/items/${id}/score`);
}

function itemParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * MS_PER_DAY);
}

interface SeedItem {
  title: string;
  priorityScore: number;
  pubDate: Date;
  read?: boolean;
}

async function seedItem(feedId: string, item: SeedItem): Promise<string> {
  const row = await prisma.item.create({
    data: {
      title: item.title,
      feedId,
      priorityScore: item.priorityScore,
      pubDate: item.pubDate,
      read: item.read ?? false,
    },
  });
  return row.id;
}

async function setConfig(key: string, value: string): Promise<void> {
  await prisma.systemConfig.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("recommended API", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({
      where: {
        key: {
          in: [
            "RECOMMEND_MIN_SCORE",
            "OPENAI_MODEL",
            "EMBEDDING_MODEL",
            "OPENAI_BASE_URL",
            "OPENAI_API_KEY",
            "EMBEDDING_BASE_URL",
            "EMBEDDING_API_KEY",
          ],
        },
      },
    });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
  });

  afterEach(() => {
    resetSyncConfigCache();
  });

  it("excludes disliked items and applies the threshold", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const other = await createTestUserWithFeed();

    await prisma.userPreference.create({
      data: { userId: user.id, vector: [1, 0, 0] },
    });
    await setConfig("RECOMMEND_MIN_SCORE", "0.55");
    resetSyncConfigCache();

    const olderHigh = await seedItem(feed.id, {
      title: "Older high",
      priorityScore: 0.9,
      pubDate: daysAgo(2),
    });
    await seedItem(feed.id, {
      title: "Newer high",
      priorityScore: 0.9,
      pubDate: daysAgo(1),
    });
    await seedItem(feed.id, {
      title: "Below threshold",
      priorityScore: 0.4,
      pubDate: daysAgo(1),
    });
    const disliked = await seedItem(feed.id, {
      title: "Disliked",
      priorityScore: 0.95,
      pubDate: daysAgo(1),
    });
    await seedItem(feed.id, {
      title: "Already read",
      priorityScore: 0.95,
      pubDate: daysAgo(1),
      read: true,
    });
    await seedItem(feed.id, {
      title: "Too old",
      priorityScore: 0.99,
      pubDate: daysAgo(20),
    });
    await seedItem(other.feed.id, {
      title: "Someone else's item",
      priorityScore: 0.99,
      pubDate: daysAgo(1),
    });

    await prisma.itemRating.create({
      data: { userId: user.id, itemId: disliked, value: -1 },
    });
    await prisma.itemRating.create({
      data: { userId: user.id, itemId: olderHigh, value: 1 },
    });
    signInAs(user.id);

    const response = await getRecommended(recommendedRequest());

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      coldStart: boolean;
      items: Array<Record<string, unknown>>;
    };

    expect(body.coldStart).toBe(false);
    expect(body.items.map((item) => item.title)).toEqual([
      "Newer high",
      "Older high",
    ]);
    expect(body.items[1].rating).toBe(1);
    expect(body.items[0].rating).toBeNull();
    for (const item of body.items) {
      expect(item).not.toHaveProperty("ratings");
    }
  });

  it("returns coldStart and no threshold when vector is empty", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await setConfig("RECOMMEND_MIN_SCORE", "0.55");
    resetSyncConfigCache();

    await seedItem(feed.id, {
      title: "Low but visible",
      priorityScore: 0.1,
      pubDate: daysAgo(1),
    });
    signInAs(user.id);

    // No UserPreference row at all is cold start.
    const noRow = await getRecommended(recommendedRequest());
    expect(noRow.status).toBe(200);
    const noRowBody = (await noRow.json()) as {
      coldStart: boolean;
      items: Array<{ title: string }>;
    };
    expect(noRowBody.coldStart).toBe(true);
    expect(noRowBody.items.map((item) => item.title)).toEqual([
      "Low but visible",
    ]);

    // An existing row with an empty vector is also cold start.
    await prisma.userPreference.create({
      data: { userId: user.id, vector: [] },
    });

    const emptyRow = await getRecommended(recommendedRequest());
    expect(emptyRow.status).toBe(200);
    const emptyRowBody = (await emptyRow.json()) as {
      coldStart: boolean;
      items: Array<{ title: string }>;
    };
    expect(emptyRowBody.coldStart).toBe(true);
    expect(emptyRowBody.items.map((item) => item.title)).toEqual([
      "Low but visible",
    ]);
  });

  it("includes date-less items whose createdAt is inside the window", async () => {
    const { user, feed } = await createTestUserWithFeed();

    await prisma.item.create({
      data: {
        title: "Undated recent",
        feedId: feed.id,
        pubDate: null,
        createdAt: daysAgo(1),
        priorityScore: 0.8,
      },
    });
    await prisma.item.create({
      data: {
        title: "Undated old",
        feedId: feed.id,
        pubDate: null,
        createdAt: daysAgo(20),
        priorityScore: 0.99,
      },
    });
    signInAs(user.id);

    const response = await getRecommended(recommendedRequest());

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      coldStart: boolean;
      items: Array<{ title: string }>;
    };
    expect(body.coldStart).toBe(true);
    expect(body.items.map((item) => item.title)).toEqual(["Undated recent"]);
  });

  it("returns hasMore from an extra row instead of the page length", async () => {
    const { user, feed } = await createTestUserWithFeed();

    for (let i = 0; i < 3; i += 1) {
      await seedItem(feed.id, {
        title: `Item ${i}`,
        priorityScore: 0.5,
        pubDate: daysAgo(1),
      });
    }
    signInAs(user.id);

    const first = await getRecommended(recommendedRequest("?limit=2"));
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      items: unknown[];
      hasMore: boolean;
    };
    expect(firstBody.items).toHaveLength(2);
    expect(firstBody.hasMore).toBe(true);

    const second = await getRecommended(recommendedRequest("?limit=2&page=2"));
    const secondBody = (await second.json()) as {
      items: unknown[];
      hasMore: boolean;
    };
    expect(secondBody.items).toHaveLength(1);
    expect(secondBody.hasMore).toBe(false);
  });

  it("returns score breakdown with aiReason", async () => {
    const { user, feed } = await createTestUserWithFeed({
      tags: ["tech"],
    });
    await prisma.userPreference.create({
      data: { userId: user.id, vector: [1, 0, 0] },
    });
    await prisma.userTagPreference.create({
      data: { userId: user.id, tag: "tech", score: 0.5, sampleCount: 3 },
    });
    await setConfig("OPENAI_MODEL", "test-chat-model");
    await setConfig("OPENAI_BASE_URL", "https://chat.example/v1");
    await setConfig("OPENAI_API_KEY", "chat-key");
    await setConfig("EMBEDDING_BASE_URL", TEST_EMBEDDING_BASE_URL);
    await setConfig("EMBEDDING_MODEL", TEST_EMBEDDING_MODEL);
    resetSyncConfigCache();

    const contentHash = hashContent("Understand priorities", null);
    const item = await prisma.item.create({
      data: {
        title: "Understand priorities",
        feedId: feed.id,
        contentHash,
        pubDate: new Date(),
        priorityScore: 0.8,
      },
    });
    await prisma.contentEmbedding.create({
      data: {
        hash: contentHash,
        model: buildEmbeddingCacheKey(
          TEST_EMBEDDING_BASE_URL,
          TEST_EMBEDDING_MODEL,
        ),
        embedding: [1, 0, 0],
      },
    });
    await prisma.contentScore.create({
      data: {
        hash: contentHash,
        model: "test-chat-model",
        importance: 0.8,
        reason: "very relevant to the user",
      },
    });
    await prisma.itemRating.create({
      data: { userId: user.id, itemId: item.id, value: 1 },
    });
    await prisma.itemEvent.create({
      data: { userId: user.id, itemId: item.id, type: "OPEN_EXTERNAL" },
    });
    signInAs(user.id);

    const response = await getItemScore(
      scoreRequest(item.id),
      itemParams(item.id),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;

    expect(body.aiReason).toBe("very relevant to the user");
    expect(body.ai).toBeCloseTo(0.8, 5);
    expect(body.content).toBeCloseTo(1, 5);
    expect(body.tag).toBeCloseTo(0.5, 5);
    expect(body.direct).toBeCloseTo(1, 5);
    expect(body.implicit).toBeGreaterThan(0);
    expect(body.interest).toBeGreaterThan(0);
    expect(body.fresh).toBeGreaterThan(0.9);
    expect(body.priority).toBeGreaterThan(0);
    expect(body.priority).toBeLessThanOrEqual(1);
  });

});
