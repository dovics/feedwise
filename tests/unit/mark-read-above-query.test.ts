import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import {
  buildMarkReadAboveQuery,
  type MarkReadAboveQuery,
} from "@/lib/items/page-query";

function scope(overrides: Partial<MarkReadAboveQuery> = {}): MarkReadAboveQuery {
  return {
    feedIds: ["f1"],
    titleFilters: [],
    readStatus: null,
    bookmarked: null,
    searchQuery: null,
    searchScope: null,
    usePriority: true,
    cursorId: "cursor",
    ...overrides,
  };
}

function render(query: Prisma.Sql): { sql: string; values: unknown[] } {
  return { sql: query.sql.replace(/\s+/g, " ").trim(), values: query.values };
}

/**
 * The bulk write must reuse the list's own predicate rather than a fresh one:
 * the "above" side of the cursor, the same ordering the reader walks in
 * reverse, and only unread rows. These assertions pin the SQL shape the
 * feasibility of the endpoint rests on.
 */
describe("buildMarkReadAboveQuery", () => {
  it("updates read only, and only on rows that are still unread", () => {
    const { sql } = render(buildMarkReadAboveQuery(scope()));
    expect(sql).toMatch(/^UPDATE "item" SET "read" = true/);
    expect(sql).toContain(`WHERE "item"."read" = false`);
  });

  it("binds the cursor and never emits an id array", () => {
    const { sql, values } = render(buildMarkReadAboveQuery(scope()));
    expect(values).toContain("cursor");
    expect(sql).toContain(`"item"."id" IN (`);
    expect(sql).not.toMatch(/IN \(\?[^)]*,\s*\?/); // no list of ids
  });

  it("walks the prev side of the cursor (rows above it in the list)", () => {
    const { sql } = render(buildMarkReadAboveQuery(scope()));
    // `prev` is the explicit reverse comparison: strictly greater keys.
    expect(sql).toMatch(/"item"\."priority_score" > "current_item"\."priority_score"/);
    expect(sql).toMatch(/"item"\."pub_date" > "current_item"\."pub_date"/);
    // Never the `next` direction.
    expect(sql).not.toMatch(/"item"\."priority_score" < "current_item"\."priority_score"/);
  });

  it("drops priority when scoring is disabled and uses the date cursor", () => {
    const { sql } = render(buildMarkReadAboveQuery(scope({ usePriority: false })));
    // The CTE still selects the key columns; what matters is that the *order
    // key* no longer includes the score.
    expect(sql).not.toMatch(/"item"\."priority_score" [<>=]/);
    expect(sql).toMatch(/"item"\."pub_date" > "current_item"\."pub_date"/);
  });

  it("carries the list filters: feed, read, bookmark and search", () => {
    const { sql } = render(
      buildMarkReadAboveQuery(
        scope({ readStatus: false, bookmarked: true, searchQuery: "rust", searchScope: "title" }),
      ),
    );
    expect(sql).toContain(`"item"."feed_id" IN (`);
    expect(sql).toContain(`"item"."read" = ?`);
    expect(sql).toContain(`"item"."bookmarked" = ?`);
    expect(sql).toContain("ILIKE");
  });

  it("matches nothing when the user has no feeds", () => {
    const { sql } = render(buildMarkReadAboveQuery(scope({ feedIds: [] })));
    expect(sql).toContain("WHERE FALSE");
    expect(sql).not.toContain("IN ()");
  });

  it("keeps the per-feed title filter exclusion", () => {
    const { sql } = render(
      buildMarkReadAboveQuery(
        scope({ titleFilters: [{ feedId: "f1", pattern: "(?p)spam" }] }),
      ),
    );
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain("tf.");
  });
});
