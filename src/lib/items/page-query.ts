import { Prisma } from "@/generated/prisma/client";
import { buildSearchClause } from "@/lib/items/search";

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

/** Everything but the page window: the filters plus the ordering mode. */
export type ItemListScope = Omit<ItemPageQuery, "limit" | "skip">;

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

/** The list ordering, shared by the page query and the reader's neighbours. */
function orderByClause(usePriority: boolean): Prisma.Sql {
  return usePriority
    ? Prisma.sql`ORDER BY "item"."priority_score" DESC, "item"."pub_date" DESC, "item"."id" DESC`
    : Prisma.sql`ORDER BY "item"."pub_date" DESC, "item"."id" DESC`;
}

/**
 * The cursor row, restricted to the caller's own feeds. Selecting it by id
 * alone would let another user's item act as a cursor: its ordering values
 * would then be compared against the caller's rows and could place a
 * plausible "before/after" boundary in a list the caller never saw. An empty
 * CTE means "not in this user's list" and both callers treat it as no cursor.
 */
function cursorClause(feedIds: string[], cursorId: string): Prisma.Sql {
  return Prisma.sql`
    WITH "current_item" AS (
      SELECT "item"."id", "item"."priority_score", "item"."pub_date"
        FROM "item"
       WHERE "item"."id" = ${cursorId}
         AND ${feedClause(feedIds)}
    )`;
}

/** The exact reverse of [orderByClause], i.e. the order the reader walks. */
function reverseOrderByClause(usePriority: boolean): Prisma.Sql {
  return usePriority
    ? Prisma.sql`ORDER BY "item"."priority_score" ASC, "item"."pub_date" ASC NULLS LAST, "item"."id" ASC`
    : Prisma.sql`ORDER BY "item"."pub_date" ASC NULLS LAST, "item"."id" ASC`;
}

/** `WHERE` clause for the list filters — everything except the page window. */
function whereClause(query: ItemListScope): Prisma.Sql {
  const conditions: Prisma.Sql[] = [feedClause(query.feedIds)];

  if (query.readStatus !== null) {
    conditions.push(Prisma.sql`"item"."read" = ${query.readStatus}`);
  }

  if (query.bookmarked !== null) {
    conditions.push(Prisma.sql`"item"."bookmarked" = ${query.bookmarked}`);
  }

  if (query.searchQuery) {
    // Prisma's `contains` used to answer this with one `ILIKE '%q%'`. It now
    // picks between the `tsvector` index and a trigram-backed `ILIKE` per
    // query; the matching semantics live in `lib/items/search.ts`.
    const clause = buildSearchClause(query.searchQuery, query.searchScope);
    // An unrecognised `scope` used to drop the search condition entirely.
    if (clause !== null) {
      conditions.push(clause);
    }
  }

  return Prisma.sql`
    WHERE ${Prisma.join(conditions, " AND ")}
     ${titleFilterClause(query.titleFilters)}`;
}

/**
 * `SELECT "item"."id" … ORDER BY … LIMIT … OFFSET …` for one page of the list.
 * `limit` is the caller's page size; the route asks for one extra id to derive
 * `hasMore`.
 */
export function buildItemPageQuery(query: ItemPageQuery): Prisma.Sql {
  return Prisma.sql`
    SELECT "item"."id"
      FROM "item"
     ${whereClause(query)}
     ${orderByClause(query.usePriority)}
     LIMIT ${query.limit}
    OFFSET ${query.skip}
  `;
}

export interface MarkReadAboveQuery extends ItemListScope {
  cursorId: string;
}

/**
 * `UPDATE "item" SET "read" = true WHERE "id" IN (SELECT … WHERE <cursor is
 * above this row>)` — the "mark everything above read" bulk write.
 *
 * The id range is computed by the same `whereClause` / ordering / cursor
 * predicate the list and the reader use, so a page that is scrolled and
 * sorted in any supported way gets exactly the rows above it. Nothing is sent
 * as an id array: the client only names a cursor, and the server re-derives
 * the sequence, which is the only way pagination and ordering cannot drift
 * apart from what the user saw.
 *
 * `read = false` appears twice on purpose: the cursor's own row is excluded by
 * the "before" predicate, and only unread rows are worth writing. The outer
 * `count` is therefore the number of rows that actually changed.
 */
export function buildMarkReadAboveQuery(query: MarkReadAboveQuery): Prisma.Sql {
  const { cursorId, ...scope } = query;

  return Prisma.sql`
    UPDATE "item"
       SET "read" = true
     WHERE "item"."read" = false
       AND "item"."id" IN (
         ${cursorClause(scope.feedIds, cursorId)}
         SELECT "item"."id"
           FROM "item", "current_item"
          ${whereClause(scope)}
            AND ${siblingFilterClause(scope.usePriority, "prev")}
       )
  `;
}

export type SiblingDirection = "next" | "prev";

export interface ItemSiblingQuery extends ItemListScope {
  /** The item the reader is showing; its ordering values are read in SQL so
   * no JavaScript/Postgres date conversion can skew the comparison. */
  cursorId: string;
  direction: SiblingDirection;
}

/**
 * Predicate "this row sits on the requested side of the cursor row" for the
 * non-priority ordering `(pub_date DESC, id DESC)`.
 *
 * Postgres sorts NULLs *first* on `DESC`, so a date-less row precedes every
 * dated row. That cannot be left to `NULL < date` (which is `NULL`, i.e.
 * false): each direction spells out the null cases explicitly.
 */
function dateFilterClause(direction: SiblingDirection): Prisma.Sql {
  return direction === "next"
    ? Prisma.sql`(
        ("current_item"."pub_date" IS NULL AND "item"."pub_date" IS NOT NULL)
        OR "item"."pub_date" < "current_item"."pub_date"
      )`
    : Prisma.sql`(
        ("current_item"."pub_date" IS NOT NULL AND "item"."pub_date" IS NULL)
        OR "item"."pub_date" > "current_item"."pub_date"
      )`;
}

/** Predicate "this row sits on the requested side of the cursor row". */
function siblingFilterClause(
  usePriority: boolean,
  direction: SiblingDirection,
): Prisma.Sql {
  const comparison = Prisma.raw(direction === "next" ? "<" : ">");

  const sameKeyDifferentId = Prisma.sql`
    "item"."pub_date" IS NOT DISTINCT FROM "current_item"."pub_date"
    AND "item"."id" ${comparison} "current_item"."id"`;

  const dateTerm = Prisma.sql`((${dateFilterClause(direction)}) OR (${sameKeyDifferentId}))`;

  if (!usePriority) {
    return dateTerm;
  }

  // `priority_score` is NOT NULL, so its comparison has no null cases.
  return Prisma.sql`(
    "item"."priority_score" ${comparison} "current_item"."priority_score"
    OR (
      "item"."priority_score" = "current_item"."priority_score"
      AND ${dateTerm}
    )
  )`;
}

/**
 * The id immediately before or after `cursorId` in the list sequence, using
 * the same filters and ordering as [buildItemPageQuery]. Returns no rows when
 * the cursor sits at that boundary (or is not visible to the user at all).
 *
 * The neighbour is the *closest* row on that side. `prev` explores the rows
 * before the cursor, so it walks the explicit reverse order — whose null
 * placement (`NULLS LAST` on `ASC`) mirrors the list's `DESC`; `next` explores
 * the rows after it and keeps the list order.
 */
export function buildItemSiblingQuery(query: ItemSiblingQuery): Prisma.Sql {
  const { cursorId, direction, ...scope } = query;
  const orderBy =
    direction === "next"
      ? orderByClause(scope.usePriority)
      : reverseOrderByClause(scope.usePriority);

  return Prisma.sql`
    ${cursorClause(scope.feedIds, cursorId)}
    SELECT "item"."id"
      FROM "item", "current_item"
     ${whereClause(scope)}
       AND ${siblingFilterClause(scope.usePriority, direction)}
     ${orderBy}
     LIMIT 1
  `;
}
