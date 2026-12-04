import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { recomputeUserScores } from "@/lib/scoring/recompute";
import {
  DEFAULT_SYNC_CONFIG,
  resetSyncConfigCache,
  type SyncConfig,
} from "@/lib/sync/config";
import { buildEmbeddingCacheKey } from "@/lib/sync/embedding-key";
import {
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

const TEST_EMBEDDING_MODEL = "test-embedding-model";
const TEST_EMBEDDING_BASE_URL = "https://embed.test/v1";
/** Cache key the recompute path looks up for the test endpoint. */
const TEST_EMBEDDING_CACHE_KEY = buildEmbeddingCacheKey(
  TEST_EMBEDDING_BASE_URL,
  TEST_EMBEDDING_MODEL,
);
const TEST_AI_MODEL = "test-chat-model";
const MS_PER_DAY = 86_400_000;

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  embeddingEnabled: true,
  embeddingModel: TEST_EMBEDDING_MODEL,
  aiScoringEnabled: true,
  aiScoreModel: TEST_AI_MODEL,
  scoreWindowDays: 30,
  ratingLookbackDays: 180,
  ratingHalfLifeDays: 90,
};

interface SeedItemOptions {
  pubDate?: Date;
  contentHash?: string | null;
  embeddingStatus?: "PENDING" | "DONE" | "FAILED" | "SKIPPED";
  aiScoreStatus?: "PENDING" | "DONE" | "FAILED" | "SKIPPED";
  embedding?: number[];
  aiImportance?: number;
  priorityScore?: number;
  scoreUpdatedAt?: Date | null;
}

/**
 * Creates an item, optionally with matching embedding/AI cache rows, and
 * returns the created item.
 */
async function seedItem(
  feedId: string,
  title: string,
  options: SeedItemOptions = {},
) {
  const contentHash =
    options.contentHash === undefined
      ? hashContent(title, null)
      : options.contentHash;

  const item = await prisma.item.create({
    data: {
      feedId,
      title,
      contentHash,
      pubDate: options.pubDate,
      embeddingStatus: options.embeddingStatus ?? "DONE",
      aiScoreStatus: options.aiScoreStatus ?? "DONE",
      priorityScore: options.priorityScore ?? 0,
      scoreUpdatedAt: options.scoreUpdatedAt ?? null,
    },
  });

  if (contentHash && options.embedding) {
    await prisma.contentEmbedding.create({
      data: {
        hash: contentHash,
        model: TEST_EMBEDDING_CACHE_KEY,
        embedding: options.embedding,
      },
    });
  }

  if (contentHash && options.aiImportance !== undefined) {
    await prisma.contentScore.create({
      data: {
        hash: contentHash,
        model: TEST_AI_MODEL,
        importance: options.aiImportance,
      },
    });
  }

  return item;
}

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * MS_PER_DAY);
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("recomputeUserScores", () => {
  beforeEach(async () => {
    await resetDatabase();
    // Pin the embedding endpoint so cache lookups use a known key.
    await resetSyncConfigCache();
    await prisma.systemConfig.deleteMany({
      where: {
        key: {
          in: [
            "OPENAI_BASE_URL",
            "OPENAI_API_KEY",
            "EMBEDDING_BASE_URL",
            "EMBEDDING_API_KEY",
          ],
        },
      },
    });
    await prisma.systemConfig.createMany({
      data: [
        { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
        { key: "OPENAI_API_KEY", value: "chat-key" },
        { key: "EMBEDDING_BASE_URL", value: TEST_EMBEDDING_BASE_URL },
      ],
    });
  });

  it("recomputes vector, tag preferences and item scores", async () => {
    const now = new Date();
    const { user, feed } = await createTestUserWithFeed({ tags: ["tech"] });
    await prisma.userPreference.create({
      data: { userId: user.id, needsRescore: true },
    });

    const embedding = [1, 0, 0];
    const items: Awaited<ReturnType<typeof seedItem>>[] = [];
    for (let index = 0; index < 5; index += 1) {
      const item = await seedItem(feed.id, `Rated ${index}`, {
        pubDate: daysAgo(now, 1),
        embedding,
        aiImportance: index === 0 ? 0.9 : undefined,
      });
      await prisma.itemRating.create({
        data: { userId: user.id, itemId: item.id, value: 1 },
      });
      items.push(item);
    }

    // A positive implicit signal for the first item, which should raise its
    // score above the rating-only items with the same attributes.
    await prisma.itemEvent.create({
      data: {
        userId: user.id,
        itemId: items[0].id,
        type: "OPEN_EXTERNAL",
        createdAt: daysAgo(now, 1),
      },
    });

    const result = await recomputeUserScores(user.id, config, now);

    expect(result).toEqual({ scored: 5 });

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.vector).toHaveLength(3);
    const norm = Math.sqrt(
      preference.vector.reduce((sum, value) => sum + value * value, 0),
    );
    expect(norm).toBeCloseTo(1, 5);
    expect(preference.needsRescore).toBe(false);
    expect(preference.lastScoredAt).not.toBeNull();
    expect(preference.positiveCount).toBe(5);
    expect(preference.negativeCount).toBe(0);

    const tagPreferences = await prisma.userTagPreference.findMany({
      where: { userId: user.id },
    });
    expect(tagPreferences).toHaveLength(1);
    expect(tagPreferences[0].tag).toBe("tech");
    expect(tagPreferences[0].score).toBeGreaterThan(0);
    // Five ratings plus the event on the first item.
    expect(tagPreferences[0].sampleCount).toBe(6);

    const scored = await prisma.item.findMany({
      where: { id: { in: items.map((item) => item.id) } },
    });
    const byId = new Map(scored.map((item) => [item.id, item]));
    for (const item of items) {
      const after = byId.get(item.id);
      expect(after?.scoreUpdatedAt?.getTime()).toBe(now.getTime());
      expect(after?.priorityScore).toBeGreaterThan(0);
      expect(after?.priorityScore).toBeLessThanOrEqual(1);
    }
    const first = byId.get(items[0].id);
    const last = byId.get(items[4].id);
    expect(first!.priorityScore).toBeGreaterThan(last!.priorityScore);
  });

  it("ignores feed ratings when building tag preferences", async () => {
    const now = new Date();
    const { user } = await createTestUserWithFeed({ tags: ["finance"] });

    const result = await recomputeUserScores(user.id, config, now);

    expect(result).toEqual({ scored: 0 });

    const tagPreferences = await prisma.userTagPreference.findMany({
      where: { userId: user.id },
    });
    expect(tagPreferences).toHaveLength(0);

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.vector).toEqual([]);
    expect(preference.needsRescore).toBe(false);
  });

  it("does not crash when items have SKIPPED embedding/AI", async () => {
    const now = new Date();
    const { user, feed } = await createTestUserWithFeed({ tags: ["misc"] });
    const item = await seedItem(feed.id, "Skipped article", {
      pubDate: daysAgo(now, 2),
      contentHash: null,
      embeddingStatus: "SKIPPED",
      aiScoreStatus: "SKIPPED",
    });

    const result = await recomputeUserScores(user.id, config, now);

    expect(result).toEqual({ scored: 1 });
    const after = await prisma.item.findUniqueOrThrow({
      where: { id: item.id },
    });
    expect(after.scoreUpdatedAt?.getTime()).toBe(now.getTime());
    // ai = 0.5, interest = 0 => 0.45*0.5 + 0.40*0.5 + 0.15*fresh > 0.4.
    expect(after.priorityScore).toBeGreaterThan(0.4);

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.vector).toEqual([]);
    expect(preference.needsRescore).toBe(false);
  });

  it("respects the scoring window", async () => {
    const now = new Date();
    const { user, feed } = await createTestUserWithFeed({ tags: ["tech"] });
    const oldScoreUpdatedAt = daysAgo(now, 40);
    const oldItem = await seedItem(feed.id, "Old article", {
      pubDate: daysAgo(now, 40),
      priorityScore: 0.123,
      scoreUpdatedAt: oldScoreUpdatedAt,
    });
    const recentItem = await seedItem(feed.id, "Recent article", {
      pubDate: daysAgo(now, 1),
      embedding: [1, 0, 0],
    });

    const result = await recomputeUserScores(user.id, config, now);

    expect(result).toEqual({ scored: 1 });

    const oldAfter = await prisma.item.findUniqueOrThrow({
      where: { id: oldItem.id },
    });
    expect(oldAfter.priorityScore).toBe(0.123);
    expect(oldAfter.scoreUpdatedAt?.getTime()).toBe(
      oldScoreUpdatedAt.getTime(),
    );

    const recentAfter = await prisma.item.findUniqueOrThrow({
      where: { id: recentItem.id },
    });
    expect(recentAfter.scoreUpdatedAt?.getTime()).toBe(now.getTime());
    expect(recentAfter.priorityScore).toBeGreaterThan(0);
  });
});
