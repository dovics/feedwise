import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import {
  buildItemPageQuery,
  type ItemPageQuery,
} from "@/lib/items/page-query";
import { translateTitleFilterToPostgres } from "@/lib/items/title-filter";

function translated(pattern: string): string {
  const result = translateTitleFilterToPostgres(pattern);
  expect(result.supported).toBe(true);
  return result.supported ? result.pattern : "";
}

describe("translateTitleFilterToPostgres", () => {
  it("prefixes the pattern with (?p) so . and ^/$ stay whole-string", () => {
    expect(translated("spam")).toBe("(?p)spam");
    expect(translated("^spam$")).toBe("(?p)^spam$");
  });

  it("maps JS word boundaries to the Postgres equivalents", () => {
    expect(translated("\\bsale\\b")).toBe("(?p)\\ysale\\y");
    expect(translated("a\\Bb")).toBe("(?p)a\\Yb");
  });

  it("keeps \\b as backspace inside a character class", () => {
    expect(translated("[\\b]x")).toBe("(?p)[\\b]x");
  });

  it("expands ASCII-only shorthand classes outside brackets", () => {
    expect(translated("\\d+\\w")).toBe("(?p)[0-9]+[A-Za-z0-9_]");
    expect(translated("\\D\\W")).toBe("(?p)[^0-9][^A-Za-z0-9_]");
  });

  it("expands classes without nesting brackets inside a character class", () => {
    expect(translated("[\\d]")).toBe("(?p)[0-9]");
    expect(translated("[\\w-]")).toBe("(?p)[A-Za-z0-9_-]");
    expect(translated("[\\D]")).toBe("(?p)[\\D]");
  });

  it("drops the name of a named capture group", () => {
    expect(translated("(?<year>\\d{4})")).toBe("(?p)(?:[0-9]{4})");
  });

  it("leaves lookbehind alone", () => {
    expect(translated("(?<=a)b")).toBe("(?p)(?<=a)b");
    expect(translated("(?<!a)b")).toBe("(?p)(?<!a)b");
  });

  it("leaves escaped brackets and dots untouched", () => {
    expect(translated("\\[x\\] a\\.b")).toBe("(?p)\\[x\\] a\\.b");
  });

  it("reports ARE-only escapes as unsupported instead of changing their meaning", () => {
    for (const pattern of ["\\Afoo", "foo\\Z", "foo\\z", "\\Qa.b\\E", "\\mfoo\\M"]) {
      expect(translateTitleFilterToPostgres(pattern)).toMatchObject({
        supported: false,
      });
    }
  });
});

function page(overrides: Partial<ItemPageQuery> = {}): ItemPageQuery {
  return {
    feedIds: ["f1"],
    titleFilters: [],
    readStatus: null,
    bookmarked: null,
    searchQuery: null,
    searchScope: null,
    usePriority: true,
    limit: 21,
    skip: 0,
    ...overrides,
  };
}

function render(query: Prisma.Sql): { sql: string; values: unknown[] } {
  // Collapse the template's indentation so assertions stay about the SQL, not
  // about how Prisma lays it out.
  return { sql: query.sql.replace(/\s+/g, " ").trim(), values: query.values };
}

describe("buildItemPageQuery", () => {
  it("orders by priority then pubDate then id", () => {
    const { sql } = render(buildItemPageQuery(page()));
    expect(sql).toContain(
      'ORDER BY "item"."priority_score" DESC, "item"."pub_date" DESC, "item"."id" DESC',
    );
  });

  it("drops priority ordering when scoring is disabled", () => {
    const { sql } = render(buildItemPageQuery(page({ usePriority: false })));
    expect(sql).toContain('ORDER BY "item"."pub_date" DESC, "item"."id" DESC');
    expect(sql).not.toContain("priority_score");
  });

  it("binds the limit and offset last", () => {
    const { sql, values } = render(
      buildItemPageQuery(page({ limit: 21, skip: 40 })),
    );
    expect(sql).toMatch(/LIMIT \? OFFSET \?$/);
    expect(values.slice(-2)).toEqual([21, 40]);
  });

  it("matches nothing when the user has no feeds", () => {
    const { sql } = render(buildItemPageQuery(page({ feedIds: [] })));
    expect(sql).toContain("WHERE FALSE");
    expect(sql).not.toContain("IN ()");
  });

  it("filters by read status only when a filter is set", () => {
    expect(render(buildItemPageQuery(page())).sql).not.toContain('"read"');
    const { sql, values } = render(buildItemPageQuery(page({ readStatus: false })));
    expect(sql).toContain('"item"."read" = ?');
    expect(values).toContain(false);
  });

  it("filters by bookmark state only when asked", () => {
    expect(render(buildItemPageQuery(page())).sql).not.toContain('"bookmarked"');
    const { sql, values } = render(buildItemPageQuery(page({ bookmarked: true })));
    expect(sql).toContain('"item"."bookmarked" = ?');
    expect(values).toContain(true);
    // The bookmark view shares the regular ordering; saving must not reorder.
    expect(sql).toContain(
      'ORDER BY "item"."priority_score" DESC, "item"."pub_date" DESC, "item"."id" DESC',
    );
  });

  it("uses ILIKE for title / description scope like Prisma's insensitive contains", () => {
    const titleOnly = render(
      buildItemPageQuery(page({ searchQuery: "rust", searchScope: "title" })),
    );
    expect(titleOnly.sql).toContain('"item"."title" ILIKE ?');
    expect(titleOnly.sql).not.toContain('"item"."description" ILIKE');
    expect(titleOnly.values).toContain("%rust%");

    const both = render(
      buildItemPageQuery(page({ searchQuery: "rust", searchScope: "all" })),
    );
    expect(both.sql).toContain('"item"."title" ILIKE ? OR "item"."description" ILIKE ?');
  });

  it("excludes rows matching their own feed's title filter", () => {
    const { sql, values } = render(
      buildItemPageQuery(
        page({
          feedIds: ["f1", "f2"],
          titleFilters: [
            { feedId: "f1", pattern: "(?p)spam" },
            { feedId: "f2", pattern: "(?p)\\ysale\\y" },
          ],
        }),
      ),
    );
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain('"item"."title" ~* tf."pattern"');
    expect(sql).toContain(
      'FROM (VALUES (?::text, ?::text), (?::text, ?::text)) AS tf("feed_id", "pattern")',
    );
    expect(values.slice(2, 6)).toEqual([
      "f1",
      "(?p)spam",
      "f2",
      "(?p)\\ysale\\y",
    ]);
  });

  it("omits the NOT EXISTS clause when no feed has a filter", () => {
    expect(render(buildItemPageQuery(page())).sql).not.toContain("NOT EXISTS");
  });
});
