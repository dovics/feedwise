import { describe, expect, it } from "vitest";
import {
  buildSearchClause,
  containsCjk,
  toLikePattern,
  toTsQuery,
} from "@/lib/items/search";

/** The SQL text and bound values, as Postgres will receive them. */
function render(query: string, scope: "all" | "title" | "description" | null) {
  const clause = buildSearchClause(query, scope);
  return clause === null
    ? null
    : { sql: clause.sql, values: clause.values };
}

describe("containsCjk", () => {
  it.each([
    ["开源工具", "simplified Chinese"],
    ["電腦控制", "traditional Chinese"],
    ["カタカナ", "katakana"],
    ["ひらがな", "hiragana"],
    ["한국어", "hangul"],
  ])("detects CJK in %s (%s)", (query) => {
    expect(containsCjk(query)).toBe(true);
  });

  it.each(["kubernetes", "postgres-16", "Rust 2024", "𝐜𝐚𝐟𝐞", ""])(
    "does not treat %s as CJK",
    (query) => {
      expect(containsCjk(query)).toBe(false);
    },
  );
});

describe("toTsQuery", () => {
  it("prefix-matches the last word so live typing finds partial words", () => {
    expect(toTsQuery("kub")).toBe("kub:*");
  });

  it("keeps earlier words exact and ANDs them", () => {
    expect(toTsQuery("rust async")).toBe("rust & async:*");
  });

  it("normalises punctuation and whitespace between words", () => {
    expect(toTsQuery("  postgres,   indexing!  ")).toBe("postgres & indexing:*");
  });

  it("returns null for a query with no word characters", () => {
    expect(toTsQuery("!!")).toBeNull();
    expect(toTsQuery("%%%")).toBeNull();
  });

  it("returns null when the query contains CJK", () => {
    expect(toTsQuery("开源")).toBeNull();
    expect(toTsQuery("rust 开源")).toBeNull();
  });

  it("never lets tsquery operators through", () => {
    // `&`, `|`, `!`, `:` are stripped with the other non-word characters.
    expect(toTsQuery("a&b|c!d:e")).toBe("a & b & c & d & e:*");
  });
});

describe("toLikePattern", () => {
  it("escapes LIKE metacharacters so they match literally", () => {
    expect(toLikePattern("100%")).toBe("%100\\%%");
    expect(toLikePattern("a_b")).toBe("%a\\_b%");
    expect(toLikePattern("c:\\path")).toBe("%c:\\\\path%");
  });
});

describe("buildSearchClause", () => {
  it("uses the tsvector index for plain English in the default scope", () => {
    const rendered = render("kubernetes", "all");
    expect(rendered?.sql).toContain("search_tsv");
    expect(rendered?.values).toEqual(["kubernetes:*"]);
  });

  it("uses the tsvector index when no scope is given", () => {
    expect(render("kubernetes", null)?.sql).toContain("search_tsv");
  });

  it("falls back to ILIKE for Chinese on both columns", () => {
    const rendered = render("开源", "all");
    expect(rendered?.sql).not.toContain("search_tsv");
    expect(rendered?.sql).toContain('"item"."title" ILIKE');
    expect(rendered?.sql).toContain('"item"."description" ILIKE');
    expect(rendered?.values).toEqual(["%开源%", "%开源%"]);
  });

  it("falls back to ILIKE when the query has no word characters", () => {
    const rendered = render("!!", "all");
    expect(rendered?.sql).toContain("ILIKE");
    expect(rendered?.values).toEqual(["%!!%", "%!!%"]);
  });

  it("searches only the requested column for a column scope", () => {
    const title = render("rust", "title");
    expect(title?.sql).toContain('"item"."title" ILIKE');
    expect(title?.sql).not.toContain("description");
    expect(title?.values).toEqual(["%rust%"]);

    // A CJK column scope uses the same single-column path, not the tsvector.
    const description = render("开源", "description");
    expect(description?.sql).toContain('"item"."description" ILIKE');
    expect(description?.sql).not.toContain('"item"."title"');
    expect(description?.values).toEqual(["%开源%"]);
  });

  it("trims surrounding whitespace before matching", () => {
    expect(render("  rust  ", "title")?.values).toEqual(["%rust%"]);
  });

  it("returns no condition for a blank query", () => {
    expect(render("", "all")).toBeNull();
    expect(render("   ", "all")).toBeNull();
  });

  it("returns no condition for an unknown scope, matching the old behaviour", () => {
    expect(render("rust", "author" as never)).toBeNull();
  });
});
