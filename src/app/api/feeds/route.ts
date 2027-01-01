import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import Parser from "rss-parser";
import { z } from "zod";
import { categorizeFeed } from "@/lib/openai-categorizer";
import { logger } from "@/lib/logger";
import { MAX_FALLBACK_URLS, normalizeFallbackUrls } from "@/lib/feed-urls";
import { fetchFeed } from "@/lib/sync/fetch-feed";

const parser = new Parser({
  timeout: 15000,
  maxRedirects: 5,
  customFields: {
    item: []
  }
});

const feedSchema = z.object({
  url: z.string().url(),
  fallbackUrls: z
    .array(z.string().max(2048))
    .max(MAX_FALLBACK_URLS + 20)
    .optional(),
  titleFilter: z.string().optional(),
  defaultReadStatus: z.boolean().optional()
});

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('POST', '/api/feeds', new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    logger.logApiRequestStart('POST', '/api/feeds', userId);

    const body = await req.json();
    const { url, fallbackUrls: rawFallbackUrls, titleFilter, defaultReadStatus } = feedSchema.parse(body);
    const fallbackUrls = normalizeFallbackUrls(url, rawFallbackUrls);
    if (fallbackUrls.some((value) => !isHttpUrl(value))) {
      return NextResponse.json(
        { error: "备用地址格式无效：仅支持 http(s) URL" },
        { status: 400 },
      );
    }

    logger.info('Feed subscription request received', { userId, url, hasTitleFilter: !!titleFilter });

    const existingFeed = await prisma.feed.findFirst({
      where: {
        url,
        userId: session.user.id
      }
    });

    if (existingFeed) {
      return NextResponse.json(
        { error: "Feed already subscribed" },
        { status: 400 }
      );
    }

    let feed;
    try {
      const candidates = [url, ...fallbackUrls];
      const failures: string[] = [];
      for (const candidate of candidates) {
        try {
          logger.info('Attempting to parse RSS feed', { userId, url: candidate });
          const fetched = await fetchFeed(candidate);
          if (fetched.status !== 200 || !fetched.xml) {
            throw new Error("Feed request returned no body");
          }
          feed = await parser.parseString(fetched.xml);
          logger.info('RSS feed parsed successfully', { userId, url: candidate, feedTitle: feed.title });
          break;
        } catch (candidateError) {
          failures.push(
            candidateError instanceof Error ? candidateError.message : String(candidateError),
          );
        }
      }
      if (!feed) {
        throw new Error(failures.join("; "));
      }
    } catch (parseError) {
      logger.logApiRequestError('POST', '/api/feeds', parseError as Error, userId, Date.now() - startTime, { url, phase: 'rss_parse' });

      if (parseError instanceof Error) {
        if (parseError.message.includes('ETIMEDOUT') || parseError.message.includes('timeout')) {
          return NextResponse.json(
            { error: "连接超时：无法访问 RSS 源，请检查网络连接或稍后重试" },
            { status: 408 }
          );
        }
        if (parseError.message.includes('ENOTFOUND') || parseError.message.includes('getaddrinfo')) {
          return NextResponse.json(
            { error: "域名解析失败：无效的 URL 或网络不可达" },
            { status: 400 }
          );
        }
        if (parseError.message.includes('ECONNREFUSED')) {
          return NextResponse.json(
            { error: "连接被拒绝：目标服务器拒绝连接" },
            { status: 400 }
          );
        }
        if (parseError.message.includes('Invalid XML') || parseError.message.includes('parser')) {
          return NextResponse.json(
            { error: "RSS 格式错误：该 URL 不是有效的 RSS/Atom 源" },
            { status: 400 }
          );
        }
      }

      return NextResponse.json(
        { error: "无法解析 RSS 源：请检查 URL 是否正确" },
        { status: 400 }
      );
    }

    const feedItems = feed.items.map((item) => ({
      title: item.title || "Untitled",
      link: item.link,
      description: item.contentSnippet || item.content || item.description,
      pubDate: item.pubDate ? new Date(item.pubDate) : new Date(),
      read: defaultReadStatus ?? false
    }));

    // 如果设置了标题过滤器，使用正则表达式过滤
    let filteredItems = feedItems;
    if (titleFilter) {
      try {
        const regex = new RegExp(titleFilter, 'i');
        filteredItems = feedItems.filter(item => !regex.test(item.title));
        logger.info('Applied title filter', { userId, url, filterPattern: titleFilter, originalCount: feedItems.length, filteredCount: filteredItems.length });
      } catch (error) {
        logger.warn('Invalid regex filter, skipping filtering', { userId, url, titleFilter }, error as Error);
        // 如果正则表达式无效，不过滤任何项目
      }
    }

    logger.info('Creating feed in database', { userId, url, itemCount: filteredItems.length });

    const newFeed = await prisma.feed.create({
      data: {
        url,
        fallbackUrls,
        title: feed.title || url,
        tags: [],
        titleFilter: titleFilter || null,
        defaultReadStatus: defaultReadStatus ?? false,
        userId: session.user.id,
        items: {
          create: filteredItems
        }
      },
      include: {
        items: true
      }
    });

    logger.logDatabaseOperation('create', 'Feed', { userId, feedId: newFeed.id, itemCount: newFeed.items.length });

    categorizeFeed({
      url: newFeed.url,
      title: newFeed.title || undefined,
      description: feed.description || undefined,
      items: feedItems.slice(0, 5).map(item => ({
        title: item.title || undefined,
        description: item.description || undefined
      }))
    }).then(async (tags) => {
      if (tags) {
        logger.info('Auto-categorization successful', { userId, feedId: newFeed.id, tags });
        await prisma.feed.update({
          where: { id: newFeed.id },
          data: { tags }
        });
      }
    }).catch((error) => {
      logger.warn('Failed to auto-categorize feed', { userId, feedId: newFeed.id }, error as Error);
    });

    logger.logApiRequestSuccess('POST', '/api/feeds', userId, Date.now() - startTime, { feedId: newFeed.id, itemCount: newFeed.items.length });
    return NextResponse.json({ feed: newFeed }, { status: 201 });
  } catch (error) {
    logger.logApiRequestError('POST', '/api/feeds', error as Error, userId, Date.now() - startTime);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "无效的 URL 格式：请输入完整的 RSS 地址（如：https://example.com/rss.xml）" },
        { status: 400 }
      );
    }

    if (error instanceof Error) {
      if (error.message.includes('unique constraint')) {
        return NextResponse.json(
          { error: "该 RSS 源已存在" },
          { status: 409 }
        );
      }
      if (error.message.includes('connect') || error.message.includes('ETIMEDOUT')) {
        return NextResponse.json(
          { error: "数据库连接失败，请稍后重试" },
          { status: 503 }
        );
      }
    }

    return NextResponse.json(
      { error: "添加 RSS 源失败：" + (error instanceof Error ? error.message : "未知错误") },
      { status: 500 }
    );
  }
}

export async function GET() {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('GET', '/api/feeds', new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    logger.logApiRequestStart('GET', '/api/feeds', userId);

    // Explicit select: internal fields (`etag`, `lastModified`, `userId`) stay
    // server-side while every health field the settings/list UIs render is
    // returned.
    const feeds = await prisma.feed.findMany({
      where: {
        userId: session.user.id
      },
      select: {
        id: true,
        url: true,
        fallbackUrls: true,
        title: true,
        tags: true,
        defaultReadStatus: true,
        titleFilter: true,
        createdAt: true,
        updatedAt: true,
        consecutiveFailures: true,
        lastError: true,
        lastErrorAt: true,
        lastErrorDetail: true,
        lastAttemptAt: true,
        lastFetchedAt: true,
        lastSuccessAt: true,
        lastSuccessUrl: true,
        nextFetchAt: true,
        _count: {
          select: {
            items: true
          }
        }
      },
      orderBy: {
        createdAt: "desc"
      }
    });

    // `_count` cannot filter, so the unread totals come from one grouped query
    // rather than a per-feed count (which would grow with the feed list).
    const unreadRows = await prisma.item.groupBy({
      by: ["feedId"],
      where: {
        read: false,
        feed: { userId: session.user.id },
      },
      _count: { _all: true },
    });
    const unreadByFeed = new Map(
      unreadRows.map((row) => [row.feedId, row._count._all]),
    );

    const feedsWithUnread = feeds.map((feed) => ({
      ...feed,
      unreadCount: unreadByFeed.get(feed.id) ?? 0,
    }));

    logger.logApiRequestSuccess('GET', '/api/feeds', userId, Date.now() - startTime, { feedCount: feeds.length });
    return NextResponse.json({ feeds: feedsWithUnread });
  } catch (error) {
    logger.logApiRequestError('GET', '/api/feeds', error as Error, userId, Date.now() - startTime);
    return NextResponse.json(
      { error: "Failed to fetch feeds" },
      { status: 400 }
    );
  }
}