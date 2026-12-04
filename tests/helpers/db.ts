import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * Empties every table a test might touch. `CASCADE` also clears dependants
 * (items, ratings, events, preferences) so each test starts from a clean slate.
 */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "user", "feed", "item", "content_embedding", "content_score", "ai_usage_daily" RESTART IDENTITY CASCADE',
  );
}

/**
 * Creates a user with unique defaults so tests never collide on `email`.
 */
export async function createTestUser(
  overrides: Partial<Prisma.UserUncheckedCreateInput> = {},
) {
  return prisma.user.create({
    data: {
      email: `test-${randomUUID()}@example.com`,
      password: "hashed-password",
      name: "Test User",
      ...overrides,
    },
  });
}

/**
 * Creates a feed owned by `userId` with a unique URL by default.
 */
export async function createTestFeed(
  userId: string,
  overrides: Partial<Prisma.FeedUncheckedCreateInput> = {},
) {
  return prisma.feed.create({
    data: {
      url: `https://example.com/feed-${randomUUID()}.xml`,
      title: "Test Feed",
      userId,
      ...overrides,
    },
  });
}

/**
 * Convenience seed for tests that only need a user with one feed.
 */
export async function createTestUserWithFeed(
  feedOverrides: Partial<Prisma.FeedUncheckedCreateInput> = {},
) {
  const user = await createTestUser();
  const feed = await createTestFeed(user.id, feedOverrides);
  return { user, feed };
}
