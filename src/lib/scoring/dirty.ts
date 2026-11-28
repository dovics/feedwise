import { prisma } from "@/lib/prisma";

/**
 * Flags a single user for a preference/score recalculation. Used after an
 * explicit signal (rating, manual rescore) where the preference row is allowed
 * to be created.
 */
export async function markNeedsRescore(userId: string): Promise<void> {
  const now = new Date();
  await prisma.userPreference.upsert({
    where: { userId },
    create: { userId, needsRescore: true, rescoreRequestedAt: now },
    update: { needsRescore: true, rescoreRequestedAt: now },
  });
}

/**
 * Flags many users at once. Only existing `UserPreference` rows are updated:
 * users who have never been scored must not get an empty preference row just
 * because a feed produced new items.
 */
export async function markNeedsRescoreMany(
  userIds: string[],
): Promise<void> {
  const uniqueIds = [...new Set(userIds.filter((id) => id !== ""))];
  if (uniqueIds.length === 0) {
    return;
  }

  await prisma.userPreference.updateMany({
    where: { userId: { in: uniqueIds } },
    data: { needsRescore: true, rescoreRequestedAt: new Date() },
  });
}
