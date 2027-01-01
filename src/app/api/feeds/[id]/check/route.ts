import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { checkFeed } from "@/lib/sync/check-feed";

/**
 * `POST /api/feeds/[id]/check`
 *
 * Read-only diagnostics: tries the feed's primary URL and each fallback in
 * order and reports the per-candidate outcome. Never writes to the database,
 * never advances backoff, never inserts items.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const startTime = Date.now();
  let userId: string | undefined;
  const { id } = await params;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError(
        "POST",
        `/api/feeds/${id}/check`,
        new Error("Unauthorized"),
        undefined,
        Date.now() - startTime,
      );
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    logger.logApiRequestStart("POST", `/api/feeds/${id}/check`, userId);

    const feed = await prisma.feed.findUnique({
      where: { id },
      select: { id: true, userId: true, url: true, fallbackUrls: true },
    });

    if (!feed || feed.userId !== session.user.id) {
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    const result = await checkFeed(feed.url, feed.fallbackUrls ?? []);

    logger.logApiRequestSuccess(
      "POST",
      `/api/feeds/${id}/check`,
      userId,
      Date.now() - startTime,
      { candidates: result.results.length },
    );
    return NextResponse.json(result);
  } catch (error) {
    logger.logApiRequestError(
      "POST",
      `/api/feeds/${id}/check`,
      error as Error,
      userId,
      Date.now() - startTime,
    );
    return NextResponse.json(
      { error: "检查订阅源失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 },
    );
  }
}
