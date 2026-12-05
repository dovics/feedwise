import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getSyncConfig } from "@/lib/sync/config";
import { buildItemPageQuery, type TitleFilter } from "@/lib/items/page-query";
import { buildTeaserHtml } from "@/lib/reader-html";
import {
  isInvalidRegularExpressionError,
  isPostgresPatternSupported,
  translateTitleFilterToPostgres,
} from "@/lib/items/title-filter";

const DEFAULT_LIMIT = 20;

/** Parse a positive integer query param, falling back instead of returning NaN. */
function parsePageParam(raw: string | null, fallback: number): number {
  const value = parseInt(raw ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Compiles a feed's JavaScript title filter into the Postgres pattern used by
 * the list query. Invalid regexes — rejected by JavaScript or by Postgres — are
 * ignored with a warning, matching how the sync pipeline treats them.
 */
async function compileTitleFilter(
  feed: { id: string; titleFilter: string | null },
  userId: string,
): Promise<string | null> {
  const pattern = feed.titleFilter;
  if (!pattern) {
    return null;
  }

  try {
    new RegExp(pattern, "i");
  } catch (error) {
    logger.warn(
      "Invalid regex filter for feed",
      { userId, feedId: feed.id, titleFilter: pattern },
      error as Error,
    );
    return null;
  }

  const translation = translateTitleFilterToPostgres(pattern);
  if (!translation.supported) {
    logger.warn(
      "Title filter uses a regex construct that cannot run on Postgres; ignoring it",
      { userId, feedId: feed.id, titleFilter: pattern, reason: translation.reason },
    );
    return null;
  }

  if (!(await isPostgresPatternSupported(translation.pattern))) {
    logger.warn(
      "Title filter cannot run on the database regex engine; ignoring it",
      { userId, feedId: feed.id, titleFilter: pattern },
    );
    return null;
  }

  return translation.pattern;
}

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
    const bookmarkedParam = searchParams.get("bookmarked");
    const searchQuery = searchParams.get("q");
    const searchScope = searchParams.get("scope") as "all" | "title" | "description" | null;
    const sort = searchParams.get("sort");
    const page = parsePageParam(searchParams.get("page"), 1);
    const limit = parsePageParam(searchParams.get("limit"), DEFAULT_LIMIT);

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

    const feedIds = feeds.map(f => f.id);
    // Filters run one probe each (cached afterwards), so probe in parallel
    // rather than adding a round trip per filtered feed to first paint.
    const compiled = await Promise.all(
      feeds.map(async (feed) => {
        const pattern = await compileTitleFilter(feed, session.user.id);
        return pattern === null ? null : { feedId: feed.id, pattern };
      }),
    );
    const titleFilters: TitleFilter[] = compiled.filter(
      (filter): filter is TitleFilter => filter !== null,
    );

    // The title filter varies per feed, which Prisma's query builder cannot
    // express: select the page's ids with raw SQL *after* filtering, then
    // hydrate them. Asking for one extra row yields `hasMore` without a COUNT.
    const pageQuery = (filters: TitleFilter[]) =>
      buildItemPageQuery({
        feedIds,
        titleFilters: filters,
        readStatus: readStatus === null ? null : readStatus === "true",
        bookmarked: bookmarkedParam === null ? null : bookmarkedParam === "true",
        searchQuery,
        searchScope,
        usePriority,
        limit: limit + 1,
        skip,
      });

    let pageIds: { id: string }[];
    try {
      pageIds = await prisma.$queryRaw<{ id: string }[]>(pageQuery(titleFilters));
    } catch (error) {
      if (!isInvalidRegularExpressionError(error)) {
        throw error;
      }
      // A regex can slip past the probe above (e.g. the pattern was cached on a
      // different database). Ignoring the filters beats failing every page.
      logger.warn(
        "Postgres rejected the title filter; returning the unfiltered page",
        { userId },
        error as Error,
      );
      pageIds = await prisma.$queryRaw<{ id: string }[]>(pageQuery([]));
    }

    const hasMore = pageIds.length > limit;
    const ids = pageIds.slice(0, limit).map(row => row.id);

    const rows = ids.length === 0
      ? []
      : await prisma.item.findMany({
        where: { id: { in: ids } },
        // The list only needs the teaser; the fetched body is an order of
        // magnitude larger and is loaded by the reader route alone.
        omit: { content: true },
        include: {
          feed: true,
          ratings: {
            where: { userId: session.user.id },
            select: { value: true }
          }
        },
      });

    // `findMany` returns rows in no particular order; restore the page order.
    const rowsById = new Map(rows.map(item => [item.id, item]));

    // Flatten the user's rating into `rating`, drop the raw relation array and
    // attach the pre-sanitized teaser the reader paints from its list cache.
    const items = ids.flatMap(id => {
      const item = rowsById.get(id);
      if (!item) {
        return [];
      }
      const { ratings, ...rest } = item;
      return [{
        ...rest,
        rating: ratings[0]?.value ?? null,
        teaserHtml: buildTeaserHtml(rest),
      }];
    });

    logger.logApiRequestSuccess('GET', '/api/items', userId, Date.now() - startTime, { itemCount: items.length, hasMore });
    return NextResponse.json({ items, hasMore });
  } catch (error) {
    logger.logApiRequestError('GET', '/api/items', error as Error, userId, Date.now() - startTime);
    return NextResponse.json(
      { error: "Failed to fetch items" },
      { status: 400 }
    );
  }
}
