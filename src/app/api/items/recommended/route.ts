import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getSyncConfig } from "@/lib/sync/config";
import { buildTeaserHtml } from "@/lib/reader-html";

const MS_PER_DAY = 86_400_000;
/** Recommended items must have been published within this window. */
const RECOMMEND_WINDOW_DAYS = 14;

/**
 * `GET /api/items/recommended`
 *
 * Returns the current user's unread items from the last 14 days (using
 * `createdAt` when `pubDate` is missing), excluding items they rated -1. Once
 * the user has a preference vector, items below
 * `RECOMMEND_MIN_SCORE` are filtered out; cold-start users see everything in
 * priority order.
 */
export async function GET(req: NextRequest) {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError(
        "GET",
        "/api/items/recommended",
        new Error("Unauthorized"),
        undefined,
        Date.now() - startTime,
      );
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;

    const searchParams = req.nextUrl.searchParams;
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");
    const skip = (page - 1) * limit;

    logger.logApiRequestStart("GET", "/api/items/recommended", userId, {
      page,
      limit,
    });

    const [preference, config] = await Promise.all([
      prisma.userPreference.findUnique({
        where: { userId },
        select: { vector: true },
      }),
      getSyncConfig(),
    ]);

    const coldStart = preference === null || preference.vector.length === 0;
    const cutoff = new Date(Date.now() - RECOMMEND_WINDOW_DAYS * MS_PER_DAY);

    const items = await prisma.item.findMany({
      where: {
        feed: { userId },
        read: false,
        // Date-less items stay eligible via their insertion time (spec §7.5
        // uses `pubDate ?? createdAt`).
        OR: [
          { pubDate: { gte: cutoff } },
          { pubDate: null, createdAt: { gte: cutoff } },
        ],
        // Never recommend items the user explicitly disliked.
        ratings: { none: { userId, value: -1 } },
        ...(coldStart
          ? {}
          : { priorityScore: { gte: config.recommendMinScore } }),
      },
      // Same as the main list: the fetched body is only needed by the reader.
      omit: { content: true },
      include: {
        feed: true,
        ratings: {
          where: { userId },
          select: { value: true },
        },
      },
      orderBy: [{ priorityScore: "desc" }, { pubDate: "desc" }],
      skip,
      // One extra row tells the client whether another page exists.
      take: limit + 1,
    });

    const hasMore = items.length > limit;
    const pageItems = hasMore ? items.slice(0, limit) : items;

    // Flatten the user's rating into `rating`, drop the raw relation array and
    // attach the pre-sanitized teaser the reader paints from its list cache.
    const itemsWithRating = pageItems.map(({ ratings, ...item }) => ({
      ...item,
      rating: ratings[0]?.value ?? null,
      teaserHtml: buildTeaserHtml(item),
    }));

    logger.logApiRequestSuccess(
      "GET",
      "/api/items/recommended",
      userId,
      Date.now() - startTime,
      { itemCount: itemsWithRating.length, coldStart, hasMore },
    );
    return NextResponse.json({ items: itemsWithRating, coldStart, hasMore });
  } catch (error) {
    logger.logApiRequestError(
      "GET",
      "/api/items/recommended",
      error as Error,
      userId,
      Date.now() - startTime,
    );
    return NextResponse.json(
      { error: "Failed to fetch recommended items" },
      { status: 500 },
    );
  }
}
