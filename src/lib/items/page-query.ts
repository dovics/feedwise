import { Prisma } from "@/generated/prisma/client";

/**
 * `prisma.item.findMany` cannot express a per-row regex (each feed carries its
 * own `titleFilter`), so `/api/items` selects ids with raw SQL and then loads
 * the page by id with Prisma. These helpers own the SQL shape of that query.
 *
 * Ordering must match the Prisma `orderBy` used before this switch so infinite
 * scroll keeps producing a stable, gap-free sequence: `pubDate` can be null
 * (Postgres sorts nulls first on `DESC`), and `id` is the tiebreaker that makes
 * `skip` / `take` deterministic when scores or dates repeat.
 */

export interface TitleFilter {
  feedId: string;
  /** Pattern translated for Postgres by `translateTitleFilterToPostgres`. */
  pattern: string;
}

export interface ItemPageQuery {
  feedIds: string[];
  /** Feeds whose items must be excluded when their title matches. */
  titleFilters: TitleFilter[];
  /** Whether title filters are active at all; empty lists would produce `IN ()`. */
  readStatus: boolean | null;
  /** Restrict the page to bookmarked (or non-bookmarked) rows. */
  bookmarked: boolean | null;
  searchQuery: string | null;
  searchScope: "all" | "title" | "description" | null;
  usePriority: boolean;
  limit: number;
  skip: number;
}

/** Rows whose title matches their own feed's filter are excluded. `NOT EXISTS`
 * keeps feeds without a filter, and lets Postgres evaluate the regex per row. */
function titleFilterClause(titleFilters: TitleFilter[]): Prisma.Sql {
  if (titleFilters.length === 0) {
    return Prisma.empty;
  }

  const values = Prisma.join(
    titleFilters.map(
      (filter) => Prisma.sql`(${filter.feedId}::text, ${filter.pattern}::text)`,
    ),
    ", ",
  );

  return Prisma.sql`
    AND NOT EXISTS (
      SELECT 1
        FROM (VALUES ${values}) AS tf("feed_id", "pattern")
       WHERE tf."feed_id" = "item"."feed_id"
         AND "item"."title" ~* tf."pattern"
    )`;
}

function feedClause(feedIds: string[]): Prisma.Sql {
  if (feedIds.length === 0) {
    return Prisma.sql`FALSE`;
  }
  const values = Prisma.join(
    feedIds.map((feedId) => Prisma.sql`${feedId}::text`),
    ", ",
  );
  return Prisma.sql`"item"."feed_id" IN (${values})`;
}

function searchClause(
  searchQuery: string,
  searchScope: ItemPageQuery["searchScope"],
): Prisma.Sql | null {
  // Mirrors Prisma's `contains` + `mode: "insensitive"` (ILIKE), including its
  // literal `%` / `_` semantics, so the id query selects the same rows.
  const like = `%${searchQuery}%`;
  const titleMatch = Prisma.sql`"item"."title" ILIKE ${like}`;
  const descriptionMatch = Prisma.sql`"item"."description" ILIKE ${like}`;

  // An unrecognised scope used to spread zero conditions into the Prisma
  // `where`, i.e. it searched nothing. Keep that so the two queries agree.
  if (searchScope && searchScope !== "all" && searchScope !== "title" && searchScope !== "description") {
    return null;
  }

  return searchScope === "title"
    ? titleMatch
    : searchScope === "description"
      ? descriptionMatch
      : Prisma.sql`(${titleMatch} OR ${descriptionMatch})`;
}

/**
 * `SELECT "item"."id" … ORDER BY … LIMIT … OFFSET …` for one page of the list.
 * `limit` is the caller's page size; the route asks for one extra id to derive
 * `hasMore`.
 */
export function buildItemPageQuery(query: ItemPageQuery): Prisma.Sql {
  const conditions: Prisma.Sql[] = [feedClause(query.feedIds)];

  if (query.readStatus !== null) {
    conditions.push(Prisma.sql`"item"."read" = ${query.readStatus}`);
  }

  if (query.bookmarked !== null) {
    conditions.push(Prisma.sql`"item"."bookmarked" = ${query.bookmarked}`);
  }

  if (query.searchQuery) {
    const clause = searchClause(query.searchQuery, query.searchScope);
    // An unrecognised `scope` used to drop the search condition entirely.
    if (clause !== null) {
      conditions.push(clause);
    }
  }

  const orderBy = query.usePriority
    ? Prisma.sql`ORDER BY "item"."priority_score" DESC, "item"."pub_date" DESC, "item"."id" DESC`
    : Prisma.sql`ORDER BY "item"."pub_date" DESC, "item"."id" DESC`;

  return Prisma.sql`
    SELECT "item"."id"
      FROM "item"
     WHERE ${Prisma.join(conditions, " AND ")}
     ${titleFilterClause(query.titleFilters)}
     ${orderBy}
     LIMIT ${query.limit}
    OFFSET ${query.skip}
  `;
}
