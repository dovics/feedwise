"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { AddFeedForm } from "@/components/AddFeedForm";
import { TagFilter } from "@/components/TagFilter";
import { FeedList } from "@/components/FeedList";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Star } from "@/components/icons";
import { parseFallbackUrlsText } from "@/lib/feed-urls";
import { Feed } from "@/types/feed";

type ReadStatusFilter = "all" | "read" | "unread";

/** Unread totals the sidebar owns, handed up so the list header can show them. */
export interface UnreadCounts {
  total: number;
  byFeed: Record<string, number>;
  byTag: Record<string, number>;
}

interface SidebarProps {
  onFeedSelect: (feedId: string | null) => void;
  onTagSelect: (tag: string | null) => void;
  onItemsNeedRefresh: () => void;
  /** Opens the saved-for-later list. */
  onBookmarksSelect?: () => void;
  /** Whether the list currently shows only bookmarked items. */
  bookmarksSelected?: boolean;
  /** Whether no feed or tag is selected (the "all feeds" view is active). */
  allFeedsSelected?: boolean;
  currentFilter?: ReadStatusFilter;
  /**
   * Bump to re-read feeds and tag counts after something outside the sidebar
   * changed read state (marking an item read, marking a list read-all, ...).
   */
  refreshSignal?: number;
  /** Reports the loaded unread totals; called on every refresh. */
  onUnreadCountsChange?: (counts: UnreadCounts) => void;
}

export function Sidebar({
  onFeedSelect,
  onTagSelect,
  onItemsNeedRefresh,
  onBookmarksSelect,
  bookmarksSelected = false,
  allFeedsSelected = true,
  currentFilter = "unread",
  refreshSignal = 0,
  onUnreadCountsChange,
}: SidebarProps) {
  const tHome = useTranslations('home');

  // Sidebar internal state
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [tagUnread, setTagUnread] = useState<Record<string, number>>({});
  const [newFeedUrl, setNewFeedUrl] = useState("");
  const [newFeedFallbackUrls, setNewFeedFallbackUrls] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [deletingFeed, setDeletingFeed] = useState<string | null>(null);
  const [feedsExpanded, setFeedsExpanded] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ feedId: string; feedTitle: string } | null>(null);

  // Memoized tag list
  const allTags = useMemo(() => {
    const tags = new Set<string>();
    feeds.forEach(feed => {
      if (feed.tags) {
        feed.tags.forEach(tag => tags.add(tag));
      }
    });
    return Array.from(tags).sort();
  }, [feeds]);

  // Fetch feeds data
  const fetchFeeds = useCallback(async () => {
    try {
      const res = await fetch("/api/feeds");
      const data = await res.json();
      if (res.ok) {
        setFeeds(data.feeds);

        // Collapse feeds list if more than 10
        if (data.feeds.length > 10) {
          setFeedsExpanded(false);
        }
      }
    } catch (error) {
      console.error("Failed to fetch feeds:", error);
    }
  }, []);

  // Tag totals are a separate aggregate; a failure just leaves badges out.
  const fetchTagCounts = useCallback(async () => {
    try {
      const res = await fetch("/api/feeds/tag-counts");
      if (res.ok) {
        setTagUnread(await res.json());
      }
    } catch (error) {
      console.error("Failed to fetch tag counts:", error);
    }
  }, []);

  // Initial fetch, plus a refetch whenever the page signals read-state change.
  // The very first load is also the first signal value (0), so it is folded in.
  useEffect(() => {
    fetchFeeds();
    fetchTagCounts();
  }, [fetchFeeds, fetchTagCounts, refreshSignal]);

  // The page derives the header total from these; report whenever they land.
  useEffect(() => {
    if (!onUnreadCountsChange) return;

    const byFeed: Record<string, number> = {};
    let total = 0;
    for (const feed of feeds) {
      const count = feed.unreadCount ?? 0;
      byFeed[feed.id] = count;
      total += count;
    }
    onUnreadCountsChange({ total, byFeed, byTag: tagUnread });
  }, [feeds, tagUnread, onUnreadCountsChange]);

  // Add feed handler
  const handleAddFeed = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    if (!newFeedUrl.trim()) {
      setError(tHome('addFeed.error.required'));
      setLoading(false);
      return;
    }

    if (!newFeedUrl.startsWith('http://') && !newFeedUrl.startsWith('https://')) {
      setError(tHome('addFeed.error.invalidUrl'));
      setLoading(false);
      return;
    }

    try {
      const res = await fetch("/api/feeds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: newFeedUrl,
          fallbackUrls: parseFallbackUrlsText(newFeedFallbackUrls),
        })
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to add feed");
        return;
      }

      setNewFeedUrl("");
      setNewFeedFallbackUrls("");
      await Promise.all([fetchFeeds(), fetchTagCounts()]);
      onItemsNeedRefresh();
    } catch (error) {
      setError(tHome('addFeed.error.networkError'));
    } finally {
      setLoading(false);
    }
  }, [newFeedUrl, newFeedFallbackUrls, fetchFeeds, fetchTagCounts, onItemsNeedRefresh, tHome]);

  // Feed click handler
  const handleFeedClick = useCallback((feedId: string) => {
    setSelectedFeedId(feedId);
    setSelectedTag(null);
    onFeedSelect(feedId);
  }, [onFeedSelect]);

  // All feeds click handler
  const handleAllFeedsClick = useCallback(() => {
    setSelectedFeedId(null);
    setSelectedTag(null);
    onFeedSelect(null);
  }, [onFeedSelect]);

  // Saved-for-later entry: the same list, filtered to bookmarked items. It
  // clears the feed/tag selection because those are different views.
  const handleBookmarksClick = useCallback(() => {
    setSelectedFeedId(null);
    setSelectedTag(null);
    onBookmarksSelect?.();
  }, [onBookmarksSelect]);

  // Tag click handler
  const handleTagClick = useCallback((tag: string | null) => {
    setSelectedFeedId(null);
    setSelectedTag(tag);
    onTagSelect(tag);
  }, [onTagSelect]);

  // Refresh feed handler
  const handleRefreshFeed = useCallback(async (feedId: string) => {
    setRefreshing(feedId);
    try {
      const res = await fetch(`/api/feeds/${feedId}/refresh`, {
        method: "POST"
      });

      if (res.ok) {
        await Promise.all([fetchFeeds(), fetchTagCounts()]);
        onItemsNeedRefresh();
      } else {
        const data = await res.json();
        setError(`${tHome('feeds.refreshing')}: ${data.error || tHome('errors.unknown')}`);
        setTimeout(() => setError(""), 5000);
      }
    } catch (error) {
      console.error("Failed to refresh feed:", error);
      setError(`${tHome('feeds.refresh')}: ${tHome('errors.network')}`);
      setTimeout(() => setError(""), 5000);
    } finally {
      setRefreshing(null);
    }
  }, [fetchFeeds, fetchTagCounts, onItemsNeedRefresh, tHome]);

  // Delete feed handler - opens confirmation dialog
  const handleDeleteFeed = useCallback(async (feedId: string) => {
    const feedToDelete = feeds.find(f => f.id === feedId);
    setDeleteConfirm({ feedId, feedTitle: feedToDelete?.title || 'this feed' });
  }, [feeds]);

  // Confirm delete handler - executes the actual deletion
  const handleConfirmDelete = useCallback(async () => {
    if (!deleteConfirm) return;

    try {
      setDeletingFeed(deleteConfirm.feedId);
      const res = await fetch(`/api/feeds/${deleteConfirm.feedId}`, {
        method: "DELETE"
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || tHome('errors.unknown'));
        return;
      }

      if (selectedFeedId === deleteConfirm.feedId) {
        setSelectedFeedId(null);
        onFeedSelect(null);
      }

      await Promise.all([fetchFeeds(), fetchTagCounts()]);
      setError("");
    } catch (error) {
      setError(tHome('errors.network'));
    } finally {
      setDeletingFeed(null);
      setDeleteConfirm(null);
    }
  }, [deleteConfirm, selectedFeedId, fetchFeeds, fetchTagCounts, onFeedSelect, tHome]);

  // Refresh all feeds handler. The response carries per-feed outcomes so the
  // error banner names the subscriptions that failed, not just "failed".
  const handleRefreshAllFeeds = useCallback(async () => {
    setRefreshingAll(true);
    try {
      const res = await fetch("/api/feeds/refresh-all", {
        method: "POST"
      });

      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          results?: Array<{
            feedId: string;
            title?: string | null;
            ok: boolean;
            error?: string;
          }>;
        } | null;
        await Promise.all([fetchFeeds(), fetchTagCounts()]);
        onItemsNeedRefresh();

        const failed = (data?.results ?? []).filter((result) => !result.ok);
        if (failed.length > 0) {
          const names = failed
            .map((result) => result.title || result.feedId)
            .join(", ");
          setError(tHome("feeds.refreshAllFailed", { feeds: names }));
          setTimeout(() => setError(""), 5000);
        }
      } else {
        setError(tHome("feeds.refreshAllFailed", { feeds: tHome("errors.unknown") }));
        setTimeout(() => setError(""), 5000);
      }
    } catch (error) {
      console.error("Failed to refresh all feeds:", error);
      setError(tHome("feeds.refreshAllFailed", { feeds: tHome("errors.network") }));
      setTimeout(() => setError(""), 5000);
    } finally {
      setRefreshingAll(false);
    }
  }, [fetchFeeds, fetchTagCounts, onItemsNeedRefresh, tHome]);

  return (
    <div className="h-full overflow-y-auto lg:overflow-visible p-0">
      <AddFeedForm
        newFeedUrl={newFeedUrl}
        fallbackUrls={newFeedFallbackUrls}
        loading={loading}
        error={error}
        onAddFeed={handleAddFeed}
        onUrlChange={setNewFeedUrl}
        onFallbackUrlsChange={setNewFeedFallbackUrls}
      />

      <TagFilter
        tags={allTags}
        selectedTag={selectedTag}
        onTagClick={handleTagClick}
        unreadCounts={tagUnread}
      />

      {onBookmarksSelect && (
        <button
          onClick={handleBookmarksClick}
          aria-pressed={bookmarksSelected}
          className={`w-full text-left px-3 py-2 mb-2 rounded-md transition-colors focus-ring ${
            bookmarksSelected
              ? "bg-[var(--theme-selection)] text-accent font-medium"
              : "bg-theme-surface border border-theme hover:bg-theme-surface/50 text-theme-primary"
          }`}
        >
          <Star className="mr-1.5 h-4 w-4 shrink-0" filled />
          {tHome('feeds.bookmarks')}
        </button>
      )}

      <div className="bg-theme-surface rounded-lg shadow-theme border border-theme p-3">
        <div className="flex items-center justify-between">
          <button
            onClick={() => setFeedsExpanded(!feedsExpanded)}
            className="flex items-center gap-2 text-lg font-semibold text-theme-primary hover:bg-theme-surface/50 rounded-md px-2 py-1 transition-colors focus-ring"
            aria-expanded={feedsExpanded}
            aria-controls="feeds-list"
          >
            <span>{tHome('feeds.title')}</span>
            <svg
              className={`w-5 h-5 transition-transform ${feedsExpanded ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          <button
            onClick={handleRefreshAllFeeds}
            disabled={refreshingAll}
            className="px-3 py-1.5 text-sm text-accent hover:bg-accent/10 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5 focus-ring"
            title="全部刷新"
            aria-busy={refreshingAll}
          >
            {refreshingAll ? (
              <>
                <svg
                  className="animate-spin w-4 h-4"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  />
                </svg>
                刷新中…
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                全部刷新
              </>
            )}
          </button>
        </div>

        {feedsExpanded && (
          <div className="mt-4 space-y-2" id="feeds-list">
            <button
              onClick={handleAllFeedsClick}
              className={`w-full text-left px-3 py-2 rounded-md transition-colors focus-ring ${
                allFeedsSelected
                  ? "bg-[var(--theme-selection)] text-accent font-medium"
                  : "hover:bg-theme-surface text-theme-primary"
              }`}
              aria-pressed={allFeedsSelected}
            >
              {tHome('feeds.allFeeds')}
            </button>
            <FeedList
              feeds={feeds}
              selectedFeedId={selectedFeedId}
              refreshing={refreshing}
              deletingFeed={deletingFeed}
              onFeedClick={handleFeedClick}
              onRefreshFeed={handleRefreshFeed}
              onDeleteFeed={handleDeleteFeed}
            />
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={deleteConfirm !== null}
        title="取消订阅确认"
        message={`确定要取消订阅 "${deleteConfirm?.feedTitle}" 吗？此操作无法撤销。`}
        confirmLabel="取消订阅"
        cancelLabel="取消"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteConfirm(null)}
        isDangerous={true}
      />
    </div>
  );
}
