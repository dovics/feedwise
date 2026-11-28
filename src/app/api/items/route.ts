import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getSyncConfig } from "@/lib/sync/config";

export async function GET(req: NextRequest) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('GET', '/api/items', new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;

    const searchParams = req.nextUrl.searchParams;
    const feedId = searchParams.get("feedId");
    const tag = searchParams.get("tag");
    const readStatus = searchParams.get("read");
    const searchQuery = searchParams.get("q");
    const searchScope = searchParams.get("scope") as "all" | "title" | "description" | null;
    const sort = searchParams.get("sort");
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");

    // Priority ordering is only meaningful while scoring is enabled; disabling
    // it forces the plain reverse-chronological order regardless of `sort`.
    const scoring = await getSyncConfig();
    const usePriority = sort !== "time" && scoring.scoringEnabled;

    logger.logApiRequestStart('GET', '/api/items', userId, { feedId, tag, readStatus, searchQuery, searchScope, sort, page, limit });

    const skip = (page - 1) * limit;

    // 获取订阅源信息以应用过滤器
    const feeds = await prisma.feed.findMany({
      where: {
        userId: session.user.id,
        ...(feedId && { id: feedId }),
        ...(tag && { tags: { has: tag } })
      },
      select: {
        id: true,
        titleFilter: true
      }
    });

    // 获取所有匹配订阅源的 ID
    const feedIds = feeds.map(f => f.id);

    // 创建过滤器映射
    const filterMap = new Map<string, RegExp | null>();
    feeds.forEach(feed => {
      if (feed.titleFilter) {
        try {
          filterMap.set(feed.id, new RegExp(feed.titleFilter, 'i'));
        } catch (error) {
          logger.warn('Invalid regex filter for feed', { userId, feedId: feed.id, titleFilter: feed.titleFilter }, error as Error);
          filterMap.set(feed.id, null);
        }
      } else {
        filterMap.set(feed.id, null);
      }
    });

    const items = await prisma.item.findMany({
      where: {
        feedId: { in: feedIds },
        ...(readStatus !== null && {
          read: readStatus === "true"
        }),
        ...(searchQuery && {
          ...(searchScope === "title" && {
            title: { contains: searchQuery, mode: "insensitive" }
          }),
          ...(searchScope === "description" && {
            description: { contains: searchQuery, mode: "insensitive" }
          }),
          ...((!searchScope || searchScope === "all") && {
            OR: [
              { title: { contains: searchQuery, mode: "insensitive" } },
              { description: { contains: searchQuery, mode: "insensitive" } }
            ]
          })
        })
      },
      include: {
        feed: true,
        ratings: {
          where: { userId: session.user.id },
          select: { value: true }
        }
      },
      orderBy: usePriority
        ? [{ priorityScore: "desc" }, { pubDate: "desc" }]
        : [{ pubDate: "desc" }],
      take: limit * 2, // 获取更多项目以补偿过滤
      skip: skip
    });

    // 应用标题过滤器
    const filteredItems = items.filter(item => {
      const filter = filterMap.get(item.feedId);
      if (!filter) return true; // 没有过滤器，显示所有项目

      return !filter.test(item.title); // 匹配过滤器的项目将被排除
    }).slice(0, limit); // 确保返回正确的数量

    // Flatten the user's rating into `rating` and drop the raw relation array.
    const itemsWithRating = filteredItems.map(({ ratings, ...item }) => ({
      ...item,
      rating: ratings[0]?.value ?? null
    }));

    logger.logApiRequestSuccess('GET', '/api/items', userId, Date.now() - startTime, { itemCount: itemsWithRating.length, totalFetched: items.length });
    return NextResponse.json({ items: itemsWithRating });
  } catch (error) {
    logger.logApiRequestError('GET', '/api/items', error as Error, userId, Date.now() - startTime);
    return NextResponse.json(
      { error: "Failed to fetch items" },
      { status: 400 }
    );
  }
}