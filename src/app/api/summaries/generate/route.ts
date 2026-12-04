import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { generateDailySummary, createDailySummary, getTodaySummary, getUserSummaryLanguage } from "@/lib/summary-generator";
import { summaryLockKey, withSummaryLock } from "@/lib/summary-lock";
import { singleFlight } from "@/lib/single-flight";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Result of the guarded generation, shared by every concurrent caller. */
type GenerateOutcome =
  | { kind: "summary"; summary: NonNullable<Awaited<ReturnType<typeof getTodaySummary>>> }
  | { kind: "empty" }
  | { kind: "failed"; error?: string }
  | { kind: "timedOut" };

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('POST', '/api/summaries/generate', new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    // Narrowed copy: `userId` stays optional for the catch block below.
    const currentUserId = userId;
    logger.logApiRequestStart('POST', '/api/summaries/generate', userId);

    const lockKey = summaryLockKey(currentUserId);

    // Concurrent requests from this process (multi-tab, page mount racing a
    // manual click) must not each pay for an LLM call: the first one runs the
    // work and everyone else awaits the same promise.
    const outcome = await singleFlight<GenerateOutcome>(lockKey, async () => {
      // Check if summary already exists for today. This deliberately happens
      // before taking any lock.
      const existingSummary = await getTodaySummary(currentUserId);
      if (existingSummary) {
        logger.info('Summary already exists for today', { userId, summaryId: existingSummary.id });
        return { kind: "summary", summary: existingSummary };
      }

      // Another process (another tab hitting a different app instance) may be
      // generating right now: the advisory lock serialises generation and a
      // loser waits for the winner's row instead of calling the LLM again.
      return (
        (await withSummaryLock<GenerateOutcome>({
          key: lockKey,
          poll: async () => {
            const found = await getTodaySummary(currentUserId);
            return found ? { kind: "summary", summary: found } : null;
          },
          run: () => generate(currentUserId),
        })) ?? { kind: "timedOut" }
      );
    });

    switch (outcome.kind) {
      case "summary":
        logger.logApiRequestSuccess('POST', '/api/summaries/generate', userId, Date.now() - startTime, { summaryId: outcome.summary.id, itemCount: outcome.summary.itemCount });
        return NextResponse.json({ summary: outcome.summary });
      case "empty":
        return NextResponse.json({ summary: null });
      case "timedOut":
        logger.warn('Timed out waiting for a concurrent summary generation', { userId });
        return NextResponse.json({ summary: null, error: "摘要正在生成中，请稍后刷新" });
      case "failed":
        return NextResponse.json({ summary: null, error: outcome.error });
    }
  } catch (error) {
    logger.logApiRequestError('POST', '/api/summaries/generate', error as Error, userId, Date.now() - startTime);
    // Return null on error (don't block user login)
    return NextResponse.json({ summary: null });
  }
}

/** Generates and persists today's summary. Only called while holding the lock. */
async function generate(userId: string): Promise<GenerateOutcome> {
  // Get user's summary language preference
  const language = await getUserSummaryLanguage(userId);
  logger.info('Generating daily summary', { userId, language });

  // Calculate 24 hours ago
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  // Check if there are any unread items in the last 24 hours
  const itemCount = await prisma.item.count({
    where: {
      read: false,
      pubDate: {
        gte: twentyFourHoursAgo
      },
      feed: {
        userId
      }
    }
  });

  if (itemCount === 0) {
    // No unread items, return null
    logger.info('No unread items in last 24 hours', { userId });
    return { kind: "empty" };
  }

  logger.info('Found unread items for summary', { userId, itemCount });

  // Generate summary
  const result = await generateDailySummary(userId, language);

  if (!result.success || !result.content) {
    // Failed to generate, return null (don't show error to user on auto-check)
    logger.warn('Failed to generate daily summary', { userId, error: result.error });
    return { kind: "failed", error: result.error };
  }

  // Save to database with actual item count and article map
  const summary = await createDailySummary(userId, result.content, language, result.itemCount || itemCount, result.articleMap);

  return { kind: "summary", summary };
}
