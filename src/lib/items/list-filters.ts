import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getSyncConfig } from "@/lib/sync/config";
import type { TitleFilter } from "@/lib/items/page-query";
import {
  isInvalidRegularExpressionError,
  isPostgresPatternSupported,
  translateTitleFilterToPostgres,
} from "@/lib/items/title-filter";

/**
 * The list filters shared by `GET /api/items` and the reader's sibling
 * lookup. Both must resolve the query string the same way, otherwise the
 * reader would walk a different sequence than the list it was opened from.
 */
export interface ListFilters {
  feedIds: string[];
  /** Feeds whose items must be excluded when their title matches. */
  titleFilters: TitleFilter[];
  /** `false` = unread only, `true` = read only, `null` = no filter. */
  readStatus: boolean | null;
  /** `true` = bookmarks only, `false` = non-bookmarks only, `null` = all. */
  bookmarked: boolean | null;
  searchQuery: string | null;
  searchScope: "all" | "title" | "description" | null;
  /**
   * Priority ordering is only meaningful while scoring is enabled; disabling
   * it forces the plain reverse-chronological order regardless of `sort`.
   */
  usePriority: boolean;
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

/**
 * Resolves the list query string into the filters the page and sibling
 * queries run with.
 */
export async function resolveListFilters(
  userId: string,
  searchParams: URLSearchParams,
): Promise<ListFilters> {
  const feedId = searchParams.get("feedId");
  const tag = searchParams.get("tag");
  const readStatus = searchParams.get("read");
  const bookmarkedParam = searchParams.get("bookmarked");
  const searchQuery = searchParams.get("q");
  const searchScope = searchParams.get("scope") as
    | "all"
    | "title"
    | "description"
    | null;
  const sort = searchParams.get("sort");

  const scoring = await getSyncConfig();
  const usePriority = sort !== "time" && scoring.scoringEnabled;

  const feeds = await prisma.feed.findMany({
    where: {
      userId,
      ...(feedId && { id: feedId }),
      ...(tag && { tags: { has: tag } }),
    },
    select: {
      id: true,
      titleFilter: true,
    },
  });

  // Filters run one probe each (cached afterwards), so probe in parallel
  // rather than adding a round trip per filtered feed to first paint.
  const compiled = await Promise.all(
    feeds.map(async (feed) => {
      const pattern = await compileTitleFilter(feed, userId);
      return pattern === null ? null : { feedId: feed.id, pattern };
    }),
  );

  return {
    feedIds: feeds.map((feed) => feed.id),
    titleFilters: compiled.filter(
      (filter): filter is TitleFilter => filter !== null,
    ),
    readStatus: readStatus === null ? null : readStatus === "true",
    bookmarked: bookmarkedParam === null ? null : bookmarkedParam === "true",
    searchQuery,
    searchScope,
    usePriority,
  };
}

export { isInvalidRegularExpressionError };
