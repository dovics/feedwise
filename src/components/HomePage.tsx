"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { UserMenu } from "@/components/UserMenu";
import { DailySummary } from "@/components/DailySummary";
import { Sidebar, type UnreadCounts } from "@/components/Sidebar";
import { WorkerStatusBanner } from "@/components/WorkerStatusBanner";
import { FilterTabs } from "@/components/FilterTabs";
import { ItemList } from "@/components/ItemList";
import { SearchBox } from "@/components/SearchBox";
import { SortToggle, SortValue } from "@/components/SortToggle";
import { shouldPollFirstPage } from "@/lib/client/polling";
import { EDGE_WIDTH, resolveSwipe } from "@/lib/client/swipe";
import { useBookmarkToggle } from "@/lib/client/bookmark";
import { useRateItem } from "@/lib/client/rate";
import { createSSEParser } from "@/lib/client/sse-parser";
import {
  DEFAULT_LIST_CONTEXT,
  loadListContext,
  saveListContext,
} from "@/lib/client/list-context";
import {
  createStreamState,
  finalizeStream,
  readSummaryError,
  reduceStreamEvent,
} from "@/lib/client/summary-client";
import { Item } from "@/types/item";
import type { SummaryRecord } from "@/types/summary";

type ReadStatusFilter = "all" | "read" | "unread";
type SearchScope = "all" | "title" | "description";

/**
 * The list as it looked just before the user opened an article.
 *
 * Entering the reader is a full document navigation (the rows are plain
 * anchors), so the home page remounts on the way back and would otherwise
 * start from an empty list. This snapshot lets it paint the previous rows
 * immediately; the filter state lives in `saveListContext` and is re-queried
 * by the home page on mount, so the snapshot never has to carry it too.
 */
const HOME_STATE_KEY = "feedwise_home_state";

interface HomeSnapshot {
  scrollPosition: number;
  items: Item[];
}

/**
 * Tolerates a missing key and any corrupt value: the snapshot only feeds the
 * first paint, so a bad one must fall back to an empty list, never throw.
 */
function readHomeSnapshot(): HomeSnapshot | null {
  try {
    const raw = sessionStorage.getItem(HOME_STATE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<HomeSnapshot>;
    return {
      scrollPosition:
        typeof parsed.scrollPosition === "number" ? parsed.scrollPosition : 0,
      items: Array.isArray(parsed.items) ? parsed.items : [],
    };
  } catch {
    return null;
  }
}

/** One-shot: the snapshot is only good for the navigation that just ended. */
function takeHomeSnapshot(): HomeSnapshot | null {
  const snapshot = readHomeSnapshot();
  try {
    sessionStorage.removeItem(HOME_STATE_KEY);
  } catch {
    // Storage gone mid-session; the refetch below still corrects the list.
  }
  return snapshot;
}

export function HomePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const t = useTranslations();
  const tHome = useTranslations('home');

  // Local state (only for items and filtering)
  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [readStatusFilter, setReadStatusFilter] = useState<ReadStatusFilter>("unread");
  const [sort, setSort] = useState<SortValue>("priority");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  // "收藏" view: the same list restricted to bookmarked items. It is a filter
  // on the list, not a separate page, so ItemList is reused as-is.
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  // The row whose "mark above read" is in flight; one at a time, so repeated
  // taps on another row cannot stack overlapping writes.
  const [markingReadAboveId, setMarkingReadAboveId] = useState<string | null>(null);

  // Summary state
  const [summary, setSummary] = useState<SummaryRecord | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  // Flipped once the initial "does today's summary exist?" probe resolves, so
  // the card does not announce "not generated yet" while it is still asking.
  const [summaryChecked, setSummaryChecked] = useState(false);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [markReadError, setMarkReadError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Unread totals come from the sidebar's feed/tag queries, so both surfaces
  // agree and there is no second aggregate endpoint to keep in sync.
  const [unreadCounts, setUnreadCounts] = useState<UnreadCounts | null>(null);
  // Incremented after any read-state change so the sidebar re-reads its counts.
  const [unreadRefreshSignal, setUnreadRefreshSignal] = useState(0);
  const signalUnreadRefresh = useCallback(() => {
    setUnreadRefreshSignal((value) => value + 1);
  }, []);

  // Sidebar drawer gestures: a right swipe from the left edge opens it, a left
  // swipe inside it closes it. `trackRef` only records where the current touch
  // started; whether it turned into a swipe is decided in `resolveSwipe`, which
  // ignores mostly-vertical movement so scrolling never opens the drawer.
  const swipeTrackRef = useRef<{
    startX: number;
    startY: number;
    fromEdge: boolean;
    insideSidebar: boolean;
  } | null>(null);

  useEffect(() => {
    // Listeners are only useful on touch devices; keep them off desktops.
    if (typeof window === "undefined" || !("ontouchstart" in window)) return;

    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      const sidebar = document.getElementById("sidebar");
      const target = event.target as Node | null;
      swipeTrackRef.current = {
        startX: touch.clientX,
        startY: touch.clientY,
        fromEdge: touch.clientX <= EDGE_WIDTH,
        insideSidebar: Boolean(sidebar && target && sidebar.contains(target)),
      };
    };

    const onTouchEnd = (event: TouchEvent) => {
      const track = swipeTrackRef.current;
      swipeTrackRef.current = null;
      const touch = event.changedTouches[0];
      if (!track || !touch) return;

      const outcome = resolveSwipe({
        ...track,
        endX: touch.clientX,
        endY: touch.clientY,
      });
      if (outcome === "open") {
        setSidebarOpen(true);
      } else if (outcome === "close") {
        setSidebarOpen(false);
      }
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  // The overlay and the drawer are `lg:hidden` in CSS but stay mounted below
  // `lg` only; Escape still has to close the drawer for keyboard users.
  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  // Fetch items data
  const fetchItems = useCallback(async (
    feedId?: string | null,
    tag?: string | null,
    readStatus?: ReadStatusFilter,
    query?: string,
    scope?: SearchScope,
    pageNum: number = 1,
    append: boolean = false,
    sortValue: SortValue = "priority",
    onlyBookmarked: boolean = false
  ) => {
    try {
      const params = new URLSearchParams();
      if (feedId) params.append("feedId", feedId);
      if (tag) params.append("tag", tag);
      if (readStatus && readStatus !== "all") {
        params.append("read", readStatus === "read" ? "true" : "false");
      }
      if (query) params.append("q", query);
      if (scope && scope !== "all") params.append("scope", scope);
      if (onlyBookmarked) params.append("bookmarked", "true");
      params.append("sort", sortValue);
      params.append("page", pageNum.toString());
      params.append("limit", "20");

      const url = `/api/items?${params.toString()}`;
      const res = await fetch(url);
      const data = await res.json();

      if (res.ok) {
        const newItems = data.items || [];
        setItems(prevItems => {
          if (append) {
            const existingIds = new Set(prevItems.map(item => item.id));
            const uniqueNewItems = newItems.filter((item: Item) => !existingIds.has(item.id));
            return [...prevItems, ...uniqueNewItems];
          } else {
            return newItems;
          }
        });
        // The server computed `hasMore` from the filtered result set, so a page
        // shortened by title filters no longer ends infinite scroll early.
        setHasMore(data.hasMore ?? (newItems.length === 20));
        setPage(pageNum);
      }
    } catch (error) {
      console.error("Failed to fetch items:", error);
    }
  }, []);

  // Infinite scroll
  useEffect(() => {
    const handleScroll = () => {
      const scrollTop = window.scrollY;
      const windowHeight = window.innerHeight;
      const docHeight = document.documentElement.scrollHeight;

      if (scrollTop + windowHeight >= docHeight - 200 && hasMore && !loadingMore) {
        loadMoreItems();
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [hasMore, loadingMore, selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, sort]);

  const loadMoreItems = useCallback(async () => {
    if (loadingMore || !hasMore) return;

    setLoadingMore(true);
    const nextPage = page + 1;
    await fetchItems(selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, nextPage, true, sort, bookmarkedOnly);
    setLoadingMore(false);
  }, [loadingMore, hasMore, page, selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, sort, bookmarkedOnly, fetchItems]);

  // Handle selection changes from Sidebar
  const handleFeedSelect = useCallback((feedId: string | null) => {
    setSelectedFeedId(feedId);
    setSelectedTag(null);
    setBookmarkedOnly(false);
    setItems([]);
    setPage(1);
    fetchItems(feedId, null, readStatusFilter, searchQuery, searchScope, 1, false, sort, false);
    setSidebarOpen(false);
  }, [fetchItems, readStatusFilter, searchQuery, searchScope, sort]);

  const handleTagSelect = useCallback((tag: string | null) => {
    setSelectedFeedId(null);
    setSelectedTag(tag);
    setBookmarkedOnly(false);
    setItems([]);
    setPage(1);
    fetchItems(null, tag, readStatusFilter, searchQuery, searchScope, 1, false, sort, false);
    setSidebarOpen(false);
  }, [fetchItems, readStatusFilter, searchQuery, searchScope, sort]);

  // The saved view resets the read filter: a saved item is still saved after
  // being read, and the default "unread" tab would silently hide most of the
  // list. Search and sort still apply.
  const handleBookmarksSelect = useCallback(() => {
    setSelectedFeedId(null);
    setSelectedTag(null);
    setBookmarkedOnly(true);
    setReadStatusFilter("all");
    setItems([]);
    setPage(1);
    fetchItems(null, null, "all", searchQuery, searchScope, 1, false, sort, true);
    setSidebarOpen(false);
  }, [fetchItems, searchQuery, searchScope, sort]);

  const handleReadStatusFilterChange = useCallback((filter: ReadStatusFilter) => {
    setReadStatusFilter(filter);
    setItems([]);
    setPage(1);
    fetchItems(selectedFeedId, selectedTag, filter, searchQuery, searchScope, 1, false, sort, bookmarkedOnly);
  }, [fetchItems, selectedFeedId, selectedTag, searchQuery, searchScope, sort, bookmarkedOnly]);

  const handleSortChange = useCallback((nextSort: SortValue) => {
    setSort(nextSort);
    setItems([]);
    setPage(1);
    fetchItems(selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, 1, false, nextSort, bookmarkedOnly);
  }, [fetchItems, selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, bookmarkedOnly]);

  const handleSearch = useCallback((query: string, scope: SearchScope) => {
    setSearchQuery(query);
    setSearchScope(scope);
    setItems([]);
    setPage(1);
    fetchItems(selectedFeedId, selectedTag, readStatusFilter, query, scope, 1, false, sort, bookmarkedOnly);
  }, [fetchItems, selectedFeedId, selectedTag, readStatusFilter, sort, bookmarkedOnly]);

  // Background refresh: poll every 60s and on focus/visibility returns. Only
  // runs while the tab is visible, and only when the user is still on page 1:
  // replacing `items` after infinite scroll has loaded more pages would drop
  // those pages. Polling never scrolls the page. A manual refresh resets to
  // page 1 and re-enables polling.
  useEffect(() => {
    if (status !== "authenticated") return;

    const refreshFirstPage = () => {
      if (document.visibilityState !== "visible") return;
      if (!shouldPollFirstPage(page)) return;
      fetchItems(selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, 1, false, sort, bookmarkedOnly);
    };

    const intervalId = setInterval(refreshFirstPage, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshFirstPage();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleVisibilityChange);
    };
  }, [status, fetchItems, selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, sort, bookmarkedOnly, page]);

  const handleItemClick = useCallback((itemId: string) => {
    // Clean up old item cache (keep last 10)
    const itemKeys = Object.keys(sessionStorage)
      .filter(key => key.startsWith('feedwise_item_'))
      .sort();

    if (itemKeys.length > 10) {
      itemKeys.slice(0, itemKeys.length - 10).forEach(key => {
        sessionStorage.removeItem(key);
      });
    }

    // Save current state. Only the rows and the scroll offset: the filters
    // live in the list context saved below, and the home page re-queries the
    // server on the way back, so this is a first-paint snapshot, not truth.
    const stateToSave: HomeSnapshot = {
      scrollPosition: window.scrollY,
      items,
    };
    sessionStorage.setItem(HOME_STATE_KEY, JSON.stringify(stateToSave));

    // Cache item data for reader page
    const item = items.find(i => i.id === itemId);
    if (item) {
      sessionStorage.setItem(`feedwise_item_${itemId}`, JSON.stringify(item));
    }

    // The reader resolves its prev/next against this list, so it needs the
    // same filters and sort the user is looking at right now.
    saveListContext({
      source: "items",
      feedId: selectedFeedId,
      tag: selectedTag,
      readStatus: readStatusFilter,
      bookmarkedOnly,
      searchQuery,
      searchScope,
      sort,
    });
  }, [selectedFeedId, selectedTag, readStatusFilter, bookmarkedOnly, items, searchQuery, searchScope, sort]);

  /**
   * Marks one item read on the server and in the list. Returns whether the
   * write landed, so callers that optimistically changed `read` (rating) can
   * roll it back. `source` is omitted for a read that is a side effect of
   * another action: only an explicit dismiss should record a DISMISS event.
   */
  const markItemAsRead = useCallback(async (
    itemId: string,
    source?: "open" | "dismiss"
  ): Promise<boolean> => {
    try {
      setMarkReadError(null);
      const res = await fetch(`/api/items/${itemId}/read`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(source ? { read: true, source } : { read: true }),
        // The row is an anchor: clicking it starts a document navigation
        // right away. keepalive lets this request outlive the unmount so the
        // read still lands.
        keepalive: true,
      });

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: "Unknown error" }));
        const errorMessage = errorData.error || res.statusText;

        if (res.status === 404) {
          setItems(prevItems => prevItems.filter(item => item.id !== itemId));
          setMarkReadError(tHome('items.errorNotFound') || "Article not found - removed from list");
          setTimeout(() => setMarkReadError(null), 3000);
        } else {
          setMarkReadError(`${tHome('items.markAsReadError') || "Failed to mark as read"}: ${errorMessage}`);
          setTimeout(() => setMarkReadError(null), 3000);
        }
        console.error("Failed to mark item as read:", errorMessage);
        return false;
      }

      setItems(prevItems =>
        prevItems.map(item =>
          item.id === itemId ? { ...item, read: true } : item
        )
      );
      signalUnreadRefresh();
      return true;
    } catch (error) {
      console.error("Failed to mark item as read:", error);
      setMarkReadError(tHome('items.networkError') || "Network error. Please try again.");
      setTimeout(() => setMarkReadError(null), 3000);
      return false;
    }
  }, [tHome, signalUnreadRefresh]);

  /**
   * Rating a still-unread item also reads it (see `useRateItem`). The read
   * side effect goes through the same `markItemAsRead` path as an explicit
   * dismiss, but without a source: only a dismiss records a DISMISS event.
   */
  const handleRateError = useCallback((reason: "rejected" | "network") => {
    setMarkReadError(
      reason === "rejected"
        ? tHome('items.ratingError') || "Failed to rate item"
        : tHome('items.networkError') || "Network error. Please try again."
    );
    setTimeout(() => setMarkReadError(null), 3000);
  }, [tHome]);
  const handleRateItem = useRateItem(items, setItems, {
    markRead: markItemAsRead,
    onRateError: handleRateError,
  });

  const bookmarkError = useCallback(() => {
    setMarkReadError(tHome('items.bookmarkError') || "Failed to update bookmark");
    setTimeout(() => setMarkReadError(null), 3000);
  }, [tHome]);
  const toggleBookmark = useBookmarkToggle(items, setItems, bookmarkError);

  const handleBookmarkItem = useCallback(async (itemId: string, bookmarked: boolean) => {
    const ok = await toggleBookmark(itemId, bookmarked);
    // In the saved view an un-saved row no longer belongs to the list. Removing
    // it only after the server confirmed keeps the rollback path intact.
    if (ok && bookmarkedOnly && !bookmarked) {
      setItems(prev => prev.filter(item => item.id !== itemId));
    }
  }, [toggleBookmark, bookmarkedOnly]);

  // The header and the end-of-list button share one handler and one
  // `markingAllRead` flag, so clicking either disables both and the two
  // disappear together once the list has no unread row left.
  const handleMarkAllRead = useCallback(() => {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    const body: { feedId?: string; tag?: string } = {};
    if (selectedFeedId) body.feedId = selectedFeedId;
    if (selectedTag) body.tag = selectedTag;

    fetch("/api/items/mark-all-read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
      .then(res => {
        if (res.ok) {
          setItems(prevItems =>
            prevItems.map(item => {
              if (selectedFeedId && item.feed.id !== selectedFeedId) {
                return item;
              }
              if (selectedTag && !item.feed.tags?.includes(selectedTag)) {
                return item;
              }
              return item.read ? item : { ...item, read: true };
            })
          );
          // The sidebar owns the per-feed/tag totals.
          signalUnreadRefresh();
        } else {
          return res.json();
        }
      })
      .then(data => {
        if (data && data.error) {
          setMarkReadError(data.error || "批量标记已读失败");
          setTimeout(() => setMarkReadError(null), 5000);
        }
      })
      .catch(() => {
        setMarkReadError("批量标记已读失败");
        setTimeout(() => setMarkReadError(null), 5000);
      })
      .finally(() => {
        setMarkingAllRead(false);
      });
  }, [markingAllRead, selectedFeedId, selectedTag, signalUnreadRefresh]);

  /**
   * Clears the unread rows **above** one row without touching the rest of the
   * list. The three bulk read actions have deliberately different scopes:
   * - `markItemAsRead` — one row;
   * - `handleMarkAllRead` — the whole feed/tag scope, wherever it sits;
   * - `handleMarkReadAbove` — the cursor and everything before it in the
   *   sequence the user is currently looking at (filters + sort included).
   * They must not be merged: the first two ignore reading position, this one
   * is defined by it.
   *
   * Optimistic update touches only the rows before the cursor in the rendered
   * list — the same predicate the API applies server-side. A failure rolls
   * back exactly those rows, so nothing below the cursor flashes read/unread.
   * On success the sidebar re-reads its totals; the list itself is not
   * refetched and the scroll position is left alone.
   */
  const handleMarkReadAbove = useCallback(async (beforeItemId: string) => {
    if (markingReadAboveId) return;

    // Snapshot the rows the request may flip, so rollback cannot over-reach.
    const cursorIndex = items.findIndex((item) => item.id === beforeItemId);
    if (cursorIndex < 0) return;
    const affected = items
      .slice(0, cursorIndex)
      .filter((item) => !item.read)
      .map((item) => item.id);
    if (affected.length === 0) return;
    const affectedIds = new Set(affected);

    const body: Record<string, string> = { beforeItemId };
    if (selectedFeedId) body.feedId = selectedFeedId;
    if (selectedTag) body.tag = selectedTag;
    if (bookmarkedOnly) body.bookmarked = "true";
    if (searchQuery) body.q = searchQuery;
    if (searchScope !== "all") body.scope = searchScope;
    body.sort = sort;
    if (readStatusFilter !== "all") body.read = readStatusFilter === "read" ? "true" : "false";

    setMarkingReadAboveId(beforeItemId);
    setMarkReadError(null);
    setItems((prev) =>
      prev.map((item) => (affectedIds.has(item.id) ? { ...item, read: true } : item)),
    );

    try {
      const res = await fetch("/api/items/mark-read-above", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({} as { error?: string }));
        setItems((prev) =>
          prev.map((item) => (affectedIds.has(item.id) ? { ...item, read: false } : item)),
        );
        setMarkReadError(
          data.error || tHome('items.markReadAboveError') || "Failed to mark items above as read",
        );
        setTimeout(() => setMarkReadError(null), 5000);
        return;
      }

      signalUnreadRefresh();
    } catch {
      setItems((prev) =>
        prev.map((item) => (affectedIds.has(item.id) ? { ...item, read: false } : item)),
      );
      setMarkReadError(tHome('items.networkError') || "Network error. Please try again.");
      setTimeout(() => setMarkReadError(null), 5000);
    } finally {
      setMarkingReadAboveId(null);
    }
  }, [
    markingReadAboveId,
    items,
    selectedFeedId,
    selectedTag,
    bookmarkedOnly,
    searchQuery,
    searchScope,
    sort,
    readStatusFilter,
    signalUnreadRefresh,
    tHome,
  ]);

  const generateSummary = useCallback(async (force: boolean = false) => {
    setSummaryLoading(true);
    setSummaryError(null);
    setStreamingContent('');
    setIsStreaming(true);

    // Keep the previous summary visible while regenerating: `streamingContent`
    // takes over the body as soon as the first delta arrives, so there is no
    // moment where the card looks like today has no summary.

    try {
      const response = await fetch("/api/summaries/stream", {
        method: "POST"
      });

      if (!response.ok) {
        // The route now returns a readable `{ error }` body for 400/502/504;
        // show it instead of a generic "network error".
        const message = await readSummaryError(response, t('summary.networkError') || "网络错误，请稍后重试");
        setSummaryError(message);
        setIsStreaming(false);
        setStreamingContent('');
        setSummaryLoading(false);
        return;
      }

      // Get metadata from headers
      const articleMapHeader = response.headers.get('X-Article-Map');
      const itemCountHeader = response.headers.get('X-Item-Count');
      const articleMap = articleMapHeader ? JSON.parse(articleMapHeader) : {};
      const itemCount = itemCountHeader ? parseInt(itemCountHeader) : 0;

      // Read the SSE stream, folding each named event into the stream state.
      // The parser buffers partial frames, so an event split across network
      // chunks is never misread.
      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      const parser = createSSEParser();
      let streamState = createStreamState();

      if (!reader) {
        throw new Error('No reader available');
      }

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        for (const event of parser.push(decoder.decode(value, { stream: true }))) {
          streamState = reduceStreamEvent(streamState, event);
          setStreamingContent(streamState.content);
        }
      }
      // Flush any multi-byte UTF-8 sequence left in the decoder.
      for (const event of parser.push(decoder.decode())) {
        streamState = reduceStreamEvent(streamState, event);
      }

      // A stream that never sent `done` or `error` was cut off mid-flight:
      // finalizeStream reports it as interrupted, so it is not saved.
      const finalized = finalizeStream(streamState);
      setStreamingContent(finalized.content);

      if (!finalized.shouldSave) {
        setSummaryError(
          finalized.empty
            ? t('summary.generationError') || "上游没有返回任何内容"
            : finalized.error || t('summary.streamInterrupted') || "生成中断，摘要可能不完整"
        );
        setIsStreaming(false);
        setSummaryLoading(false);
        return;
      }

      // Save to database after streaming is complete
      const saveRes = await fetch("/api/summaries/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force, content: finalized.content, itemCount, articleMap })
      });
      if (!saveRes.ok) {
        const saveData = await saveRes.json().catch(() => ({} as { error?: string }));
        setSummaryError(
          saveData.error || t('summary.saveFailed') || "摘要已生成但保存失败，请重试"
        );
      } else {
        const saveData = await saveRes.json();
        if (saveData.summary) {
          setSummary(saveData.summary);
          setSummaryError(null);
        }
      }
      setIsStreaming(false);
      setStreamingContent('');
      setSummaryLoading(false);

    } catch (error) {
      console.error("Failed to stream summary:", error);
      setSummaryError(t('summary.networkError') || "网络错误，请稍后重试");
      setIsStreaming(false);
      setStreamingContent('');
      setSummaryLoading(false);
    }
  }, [t]);

  // Initialization
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/auth/signin");
    } else if (status === "authenticated") {
      // Clean up expired item cache (older than 1 hour)
      const oneHourAgo = Date.now() - 60 * 60 * 1000;
      Object.keys(sessionStorage)
        .filter(key => key.startsWith('feedwise_item_'))
        .forEach(key => {
          try {
            const item = JSON.parse(sessionStorage.getItem(key) || '');
            if (item.pubDate && new Date(item.pubDate).getTime() < oneHourAgo) {
              sessionStorage.removeItem(key);
            }
          } catch {
            sessionStorage.removeItem(key);
          }
        });

      // Check/generate today's summary
      fetch("/api/summaries/generate", { method: "POST" })
        .then(res => res.json())
        .then(data => {
          if (data.summary) {
            setSummary(data.summary);
            setSummaryError(null);
          } else if (data.error) {
            setSummaryError(data.error);
          }
        })
        .catch(error => {
          console.error("Failed to check summary:", error);
        })
        .finally(() => {
          setSummaryChecked(true);
        });

      // Restore the list as the user left it. The rows are painted from the
      // snapshot first (instant, and it survives a failed request below), but
      // the filters come from the shared list context and page 1 is always
      // re-queried: the article just read has `read: true` on the server, and
      // the snapshot still has the pre-read copy from click time.
      const snapshot = takeHomeSnapshot();
      const storedContext = loadListContext();
      // A snapshot only exists after a list→reader→back round trip, so it is
      // also the signal that this mount is a restore. Without one, open on the
      // defaults rather than whatever a previous reader visit left behind.
      const context =
        snapshot && storedContext?.source === "items"
          ? storedContext
          : DEFAULT_LIST_CONTEXT;

      setSelectedFeedId(context.feedId);
      setSelectedTag(context.tag);
      setReadStatusFilter(context.readStatus);
      setBookmarkedOnly(context.bookmarkedOnly);
      setSort(context.sort);
      setSearchQuery(context.searchQuery);
      setSearchScope(context.searchScope);

      if (snapshot) {
        setItems(snapshot.items);
        setPage(1);
        setHasMore(true);
        setTimeout(() => {
          window.scrollTo(0, snapshot.scrollPosition);
        }, 100);
      }

      fetchItems(
        context.feedId,
        context.tag,
        context.readStatus,
        context.searchQuery,
        context.searchScope,
        1,
        false,
        context.sort,
        context.bookmarkedOnly
      );
    }
  }, [status, router, fetchItems]);

  if (status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center" role="status" aria-live="polite">
        <div className="text-theme-secondary">{t('common.loading')}</div>
      </div>
    );
  }

  if (!session) {
    return null;
  }

  const itemsTitle = selectedFeedId
    ? "Feed"
    : bookmarkedOnly
      ? tHome('items.bookmarkedTitle')
      : tHome('items.title');

  // The header mirrors the sidebar's totals for whatever is currently
  // filtered. The saved view is not a read-state view, and the read tab has
  // nothing unread by definition, so neither shows a total.
  const headerUnread =
    bookmarkedOnly || readStatusFilter === "read"
      ? 0
      : selectedFeedId
        ? unreadCounts?.byFeed[selectedFeedId] ?? 0
        : selectedTag
          ? unreadCounts?.byTag[selectedTag] ?? 0
          : unreadCounts?.total ?? 0;

  return (
    <div className="min-h-screen flex flex-col bg-theme-background">
      {/* Skip link for accessibility */}
      <a href="#main-content" className="skip-link focus-ring">
        跳转到主内容
      </a>

      {/* Navigation */}
      <nav
        className="sticky top-0 z-50 bg-theme-surface-transparent backdrop-blur-sm border-b border-theme px-4 sm:px-6 pb-4"
        // Matches the reader bar: in a standalone (home-screen) launch the bar
        // sits under the status bar, so it reserves the notch itself.
        style={{ paddingTop: "calc(1rem + env(safe-area-inset-top))" }}
        role="navigation"
        aria-label="Main navigation"
      >
        <div className="max-w-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden tap-target rounded-md hover:bg-theme-surface/50 text-theme-primary transition-colors focus-ring shrink-0"
              aria-label={sidebarOpen ? "关闭侧边栏" : "打开侧边栏"}
              aria-expanded={sidebarOpen}
              aria-controls="sidebar"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <h1 className="text-xl sm:text-2xl font-bold text-theme-primary text-wrap-balance truncate">
              {t('nav.title')}
              {/* Terminal block cursor: drawn with a box, not the `▌` glyph —
                  Block Elements render at different weights per platform and
                  cannot be sized against the font. */}
              <span
                aria-hidden="true"
                data-block-cursor
                className="ml-0.5 inline-block h-[0.9em] w-[0.45em] translate-y-[0.08em] bg-accent"
              />
            </h1>
            <Link
              href="/recommended"
              className="tap-target inline-flex items-center text-sm font-medium text-accent hover:bg-accent/10 rounded-md px-2 sm:px-3 transition-colors focus-ring whitespace-nowrap"
            >
              {tHome('recommended')}
            </Link>
          </div>
          <UserMenu />
        </div>
      </nav>

      <WorkerStatusBanner />

      {/* Mobile sidebar overlay. Escape is handled by the document-level
          listener above: this node is `aria-hidden`, so it never sees keys. */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main layout */}
      <div className="flex flex-1 relative">
        {/* Sidebar */}
        <aside
          id="sidebar"
          className={`fixed lg:fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] transform transition-transform duration-300 ease-in-out ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
          role="complementary"
          aria-label="Sidebar"
        >
          <div className="h-full overflow-y-auto bg-theme-surface lg:bg-transparent p-4 pt-[calc(73px+env(safe-area-inset-top)+16px)] lg:p-0 lg:pt-4">
            <div className="lg:sticky lg:top-[73px] lg:h-[calc(100vh-73px)] lg:overflow-y-auto lg:p-6 lg:border-r lg:border-theme lg:bg-theme-surface/50">
              <Sidebar
                onFeedSelect={handleFeedSelect}
                onTagSelect={handleTagSelect}
                onBookmarksSelect={handleBookmarksSelect}
                bookmarksSelected={bookmarkedOnly}
                allFeedsSelected={!bookmarkedOnly && !selectedFeedId && !selectedTag}
                refreshSignal={unreadRefreshSignal}
                onUnreadCountsChange={setUnreadCounts}
                onItemsNeedRefresh={() => fetchItems(selectedFeedId, selectedTag, readStatusFilter, searchQuery, searchScope, 1, false, sort, bookmarkedOnly)}
              />
            </div>
          </div>
        </aside>

        {/* Main content */}
        <main
          id="main-content"
          className="flex-1 lg:ml-80 min-w-0"
        >
          <div className="max-w-5xl mx-auto px-3 sm:px-6 py-6 sm:py-8">
            <DailySummary
              summary={summary}
              loading={summaryLoading}
              error={summaryError}
              onRefresh={() => generateSummary(false)}
              onRegenerate={() => generateSummary(true)}
              streamingContent={streamingContent}
              isStreaming={isStreaming}
              historyHref="/summaries"
              checked={summaryChecked}
            />

            <div className="bg-theme-surface rounded-lg shadow-theme border border-theme">
              <div className="px-4 py-3 border-b border-theme-subtle">
                <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-semibold text-theme-primary text-wrap-balance">
                    {itemsTitle}
                    {selectedTag && ` — ${selectedTag}`}
                    {headerUnread > 0 && (
                      <span
                        data-unread-total
                        className="ml-2 align-middle text-sm font-normal text-theme-muted"
                      >
                        {tHome('items.unreadTotal', { count: headerUnread })}
                      </span>
                    )}
                  </h2>
                  {items.some(item => !item.read) && (
                    <button
                      onClick={handleMarkAllRead}
                      disabled={markingAllRead}
                      className="control px-3 text-sm font-medium text-accent hover:bg-accent/10 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-ring"
                      aria-busy={markingAllRead}
                    >
                      {markingAllRead
                        ? tHome('items.markingAllRead')
                        : tHome('items.markAllRead')}
                    </button>
                  )}
                </div>
                <div className="mb-3">
                  <SearchBox
                    onSearch={handleSearch}
                    value={searchQuery}
                    initialScope={searchScope}
                    placeholder={tHome('search.placeholder') || "搜索标题和摘要..."}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <FilterTabs
                    currentFilter={readStatusFilter}
                    onFilterChange={handleReadStatusFilterChange}
                  />
                  <SortToggle value={sort} onChange={handleSortChange} />
                </div>
              </div>

              {markReadError && (
                <div
                  className="fixed bottom-4 right-4 left-4 sm:left-auto z-50 sm:max-w-md"
                  role="alert"
                  aria-live="assertive"
                >
                  <div className="px-4 py-3 bg-danger-bg border border-danger rounded-md flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <svg className="w-5 h-5 text-danger flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span className="text-sm text-danger truncate">
                        {markReadError}
                      </span>
                    </div>
                    <button
                      onClick={() => setMarkReadError(null)}
                      className="text-danger hover:text-theme-primary flex-shrink-0 focus-ring p-1"
                      aria-label="关闭错误提示"
                    >
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>
              )}

              <ItemList
                items={items}
                selectedFeedId={selectedFeedId}
                feeds={[]}
                onItemClick={handleItemClick}
                onRateItem={handleRateItem}
                onBookmarkItem={handleBookmarkItem}
                onMarkAsRead={markItemAsRead}
                markingAllRead={markingAllRead}
                onMarkAllRead={handleMarkAllRead}
                onMarkReadAbove={handleMarkReadAbove}
                markingReadAboveId={markingReadAboveId}
                loadingMore={loadingMore}
                hasMore={hasMore}
              />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
