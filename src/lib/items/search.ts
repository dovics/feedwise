import { Prisma } from "@/generated/prisma/client";

/**
 * Search over `title` + `description` (never `content` — see docs/roadmap.md
 * §3). How a query is matched depends on both the query string and the chosen
 * scope:
 *
 * - **scope `all` (the default), no CJK** → `search_tsv @@ to_tsquery('simple', …)`.
 *   `simple` keeps words verbatim (no stemming, no stopwords), which is what a
 *   technical reader expects: "rust" must not also match "rusty".
 * - **scope `all`, any CJK** → `ILIKE '%q%'` on title-or-description. `simple`
 *   cannot segment Chinese (a whole run of Han characters becomes one token),
 *   so substring matching is the real semantics. The trigram GIN indexes keep
 *   a leading-wildcard `ILIKE` off a Seq Scan from 3 characters up.
 * - **scope `title` / `description`** → `ILIKE '%q%'` on that column only.
 *   The generated `search_tsv` spans both columns, so it cannot answer a
 *   single-column scope; each column has its own trigram index instead.
 *
 * The search box queries as the user types, so the *last* word is matched as a
 * prefix (`kub:*`): otherwise "kub" would return nothing until the whole word
 * is typed. Earlier words stay exact, which is what narrowing a multi-word
 * query needs.
 */

export type SearchScope = "all" | "title" | "description";

/**
 * Hiragana, Katakana, CJK Ext A, CJK Unified, CJK Compatibility and Hangul:
 * the scripts where a word boundary is not a space.
 */
const CJK_PATTERN = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/;

export function containsCjk(query: string): boolean {
  return CJK_PATTERN.test(query);
}

/**
 * The `to_tsquery` expression for a non-CJK query, or `null` when the query
 * has no word characters at all (e.g. "!!"). An empty tsquery matches every
 * row, so such a query must stay on the `ILIKE` path, where `%!!%` filters as
 * expected.
 *
 * Tokens are `[\p{L}\p{N}]+` only, so none of tsquery's operators (`&`, `|`,
 * `!`, `:`) can be injected by the user; the only syntax added is the joining
 * ` & ` and the trailing `:*` prefix operator.
 */
export function toTsQuery(query: string): string | null {
  if (containsCjk(query)) {
    return null;
  }
  const words = query.match(/[\p{L}\p{N}]+/gu);
  if (words === null || words.length === 0) {
    return null;
  }
  const last = words[words.length - 1];
  return [...words.slice(0, -1), `${last}:*`].join(" & ");
}

/** `%q%` with LIKE metacharacters escaped, so `100%` means the literal text. */
export function toLikePattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function likeOn(column: "title" | "description", query: string): Prisma.Sql {
  const pattern = toLikePattern(query);
  // Explicit `ESCAPE` so the backslashes above are read literally regardless
  // of `standard_conforming_strings`.
  return column === "title"
    ? Prisma.sql`"item"."title" ILIKE ${pattern} ESCAPE '\\'`
    : Prisma.sql`"item"."description" ILIKE ${pattern} ESCAPE '\\'`;
}

function anyColumnLike(query: string): Prisma.Sql {
  return Prisma.sql`(${likeOn("title", query)} OR ${likeOn("description", query)})`;
}

/**
 * The search condition for one list query, or `null` when there is nothing to
 * search (blank query, unknown scope). Callers treat `null` as "no condition".
 */
export function buildSearchClause(
  query: string,
  scope: SearchScope | null,
): Prisma.Sql | null {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (scope === "title") {
    return likeOn("title", trimmed);
  }
  if (scope === "description") {
    return likeOn("description", trimmed);
  }
  if (scope !== null && scope !== "all") {
    // An unrecognised scope used to spread zero conditions into the Prisma
    // `where`, i.e. it searched nothing. Keep that so both queries agree.
    return null;
  }

  const tsQuery = toTsQuery(trimmed);
  if (tsQuery === null) {
    return anyColumnLike(trimmed);
  }
  // `to_tsquery` (not `websearch_`) because the expression is built from
  // sanitised word tokens only, and prefix matching cannot be expressed with
  // `plainto_tsquery`.
  return Prisma.sql`"item"."search_tsv" @@ to_tsquery('simple', ${tsQuery})`;
}
