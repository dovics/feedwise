import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { buildItemPageQuery } from "@/lib/items/page-query";
import {
  isInvalidRegularExpressionError,
  resolveListFilters,
} from "@/lib/items/list-filters";
import { buildTeaserHtml } from "@/lib/reader-html";

const DEFAULT_LIMIT = 20;

/** Parse a positive integer query param, falling back instead of returning NaN. */
function parsePageParam(raw: string | null, fallback: number): number {
  const value = parseInt(raw ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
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
    const page = parsePageParam(searchParams.get("page"), 1);
    const limit = parsePageParam(searchParams.get("limit"), DEFAULT_LIMIT);

    logger.logApiRequestStart('GET', '/api/items', userId, {
      feedId: searchParams.get("feedId"),
      tag: searchParams.get("tag"),
      readStatus: searchParams.get("read"),
      searchQuery: searchParams.get("q"),
      searchScope: searchParams.get("scope"),
      sort: searchParams.get("sort"),
      page,
      limit,
    });

    // Shared with the reader's sibling lookup, so both walk one sequence.
    const filters = await resolveListFilters(userId, searchParams);
    const { titleFilters } = filters;

    const skip = (page - 1) * limit;

    // The title filter varies per feed, which Prisma's query builder cannot
    // express: select the page's ids with raw SQL *after* filtering, then
    // hydrate them. Asking for one extra row yields `hasMore` without a COUNT.
    const pageQuery = (activeFilters: typeof titleFilters) =>
      buildItemPageQuery({
        ...filters,
        titleFilters: activeFilters,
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
