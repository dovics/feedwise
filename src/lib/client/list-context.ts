/**
 * The list view an article was opened from.
 *
 * The reader needs it to walk the same sequence as the list: `prev` / `next`
 * are resolved by `GET /api/items/[id]/siblings`, which takes the list route's
 * own query string. Storing that query string at click time is enough — the
 * reader never has to re-fetch or page the whole list into memory.
 */

export type ReadStatusFilter = "all" | "read" | "unread";
export type SearchScope = "all" | "title" | "description";
export type SortValue = "priority" | "time";

export interface ListContext {
  feedId: string | null;
  tag: string | null;
  readStatus: ReadStatusFilter;
  bookmarkedOnly: boolean;
  searchQuery: string;
  searchScope: SearchScope;
  sort: SortValue;
}

/** How the reader knows which list was in front of the user when it opened. */
export interface StoredListContext extends ListContext {
  /**
   * `recommended` items come from `/api/items/recommended`, which has its own
   * ordering and window. There is no equivalent sibling sequence, so the
   * reader disables its previous/next controls there instead of guessing.
   */
  source: "items" | "recommended";
}

export const LIST_CONTEXT_KEY = "feedwise_list_context";

/** The main list's defaults (see `HomePage`'s initial state). */
export const DEFAULT_LIST_CONTEXT: ListContext = {
  feedId: null,
  tag: null,
  readStatus: "unread",
  bookmarkedOnly: false,
  searchQuery: "",
  searchScope: "all",
  sort: "priority",
};

export function saveListContext(context: StoredListContext): void {
  try {
    sessionStorage.setItem(LIST_CONTEXT_KEY, JSON.stringify(context));
  } catch {
    // Storage can be unavailable (private mode / quota). The reader then
    // falls back to the default list, which is still a valid sequence.
  }
}

export function loadListContext(): StoredListContext | null {
  try {
    const raw = sessionStorage.getItem(LIST_CONTEXT_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredListContext>;
    return {
      ...DEFAULT_LIST_CONTEXT,
      // Anything but an explicit "recommended" is treated as the main list.
      source: parsed.source === "recommended" ? "recommended" : "items",
      feedId: parsed.feedId ?? null,
      tag: parsed.tag ?? null,
      readStatus:
        parsed.readStatus === "read" || parsed.readStatus === "all"
          ? parsed.readStatus
          : DEFAULT_LIST_CONTEXT.readStatus,
      bookmarkedOnly: Boolean(parsed.bookmarkedOnly),
      searchQuery: typeof parsed.searchQuery === "string" ? parsed.searchQuery : "",
      searchScope:
        parsed.searchScope === "title" || parsed.searchScope === "description"
          ? parsed.searchScope
          : DEFAULT_LIST_CONTEXT.searchScope,
      sort: parsed.sort === "time" ? "time" : "priority",
    };
  } catch {
    return null;
  }
}

/**
 * The list route's query string for this context. Shared by the reader's
 * sibling lookup so its filters and ordering match `/api/items` exactly.
 */
export function buildListQuery(context: ListContext): string {
  const params = new URLSearchParams();
  if (context.feedId) params.append("feedId", context.feedId);
  if (context.tag) params.append("tag", context.tag);
  if (context.readStatus !== "all") {
    params.append("read", context.readStatus === "read" ? "true" : "false");
  }
  if (context.searchQuery) params.append("q", context.searchQuery);
  if (context.bookmarkedOnly) params.append("bookmarked", "true");
  if (context.searchScope !== "all") params.append("scope", context.searchScope);
  params.append("sort", context.sort);
  return params.toString();
}

/** `GET /api/items/[id]/siblings` URL for this context. */
export function siblingsUrl(itemId: string, context: ListContext): string {
  const query = buildListQuery(context);
  return `/api/items/${itemId}/siblings${query ? `?${query}` : ""}`;
}
