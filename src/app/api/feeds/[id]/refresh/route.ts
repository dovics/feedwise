import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { syncFeed } from "@/lib/sync/sync-feed";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now();
  let userId: string | undefined;
  const { id } = await params;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('POST', `/api/feeds/${id}/refresh`, new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    logger.logApiRequestStart('POST', `/api/feeds/${id}/refresh`, userId);

    const feed = await prisma.feed.findUnique({
      where: { id },
      select: { id: true, userId: true, url: true }
    });

    if (!feed || feed.userId !== session.user.id) {
      logger.warn('Feed not found for refresh', { userId, feedId: id });
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    logger.info('Refreshing RSS feed', { userId, feedId: id, url: feed.url });
    const result = await syncFeed(id);

    if (result.status === "error") {
      const message = result.error ?? "未知错误";
      logger.logApiRequestError('POST', `/api/feeds/${id}/refresh`, new Error(message), userId, Date.now() - startTime, { phase: 'rss_parse' });

      if (message.includes('ETIMEDOUT') || message.toLowerCase().includes('timeout')) {
        return NextResponse.json(
          { error: "连接超时：无法更新 RSS 源，请检查网络连接或稍后重试" },
          { status: 408 }
        );
      }
      if (message.includes('ENOTFOUND') || message.includes('getaddrinfo')) {
        return NextResponse.json(
          { error: "域名解析失败：无效的 URL 或网络不可达" },
          { status: 400 }
        );
      }

      return NextResponse.json(
        { error: "无法解析 RSS 源：" + message },
        { status: 400 }
      );
    }

    logger.info('Feed refresh completed', {
      userId,
      feedId: id,
      status: result.status,
      newItemsCount: result.newItems,
    });

    const updatedFeed = await prisma.feed.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: {
            createdAt: "desc"
          },
          take: 20
        }
      }
    });

    logger.logApiRequestSuccess('POST', `/api/feeds/${id}/refresh`, userId, Date.now() - startTime, { newItemsCount: result.newItems, totalItems: updatedFeed?.items.length || 0 });
    return NextResponse.json({ feed: updatedFeed });
  } catch (error) {
    logger.logApiRequestError('POST', `/api/feeds/${id}/refresh`, error as Error, userId, Date.now() - startTime);

    if (error instanceof Error) {
      if (error.message.includes('connect') || error.message.includes('ETIMEDOUT')) {
        return NextResponse.json(
          { error: "数据库连接失败，请稍后重试" },
          { status: 503 }
        );
      }
    }

    return NextResponse.json(
      { error: "刷新 RSS 源失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 }
    );
  }
}
