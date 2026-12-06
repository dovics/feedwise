"use client";

import { Item } from "@/types/item";
import { useTranslations } from "next-intl";
import { RatingButtons } from "@/components/RatingButtons";
import { BookmarkButton } from "@/components/BookmarkButton";
import { ItemRowMenu } from "@/components/ItemRowMenu";
import { reportItemEvent } from "@/lib/client/item-events";

interface ItemListProps {
  items: Item[];
  selectedFeedId: string | null;
  feeds: Array<{ id: string; title: string }>;
  onItemClick: (itemId: string) => void;
  onMarkAsRead: (itemId: string, source: "open" | "dismiss") => void;
  onRateItem?: (itemId: string, value: 1 | -1 | null) => void;
  onBookmarkItem?: (itemId: string, bookmarked: boolean) => void;
  /**
   * Marks every item in the current list scope read. Only the home list can
   * offer this: it owns the feed/tag scope the bulk endpoint needs.
   */
  onMarkAllRead?: () => void;
  markingAllRead?: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
}

export function ItemList({
  items,
  selectedFeedId,
  feeds,
  onItemClick,
  onMarkAsRead,
  onRateItem,
  onBookmarkItem,
  onMarkAllRead,
  markingAllRead = false,
  loadingMore = false,
  hasMore = true,
}: ItemListProps) {
  const tHome = useTranslations('home');

  if (items.length === 0) {
    return (
      <div
        className="px-6 py-12 text-center text-theme-secondary"
        role="status"
        aria-live="polite"
      >
        {tHome('items.noItems')}
      </div>
    );
  }

  return (
    <div className="divide-y divide-theme-subtle" id="items-list" role="list">
      {items.map((item, index) => (
        <article
          key={item.id}
          className={`px-4 py-2.5 hover:bg-theme-surface/80 transition-colors ${
            item.rating === -1
              ? "opacity-50"
              : item.read
                ? "opacity-60"
                : ""
          }`}
          role="listitem"
          aria-posinset={index + 1}
          aria-setsize={items.length}
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-3">
              <a
                href={`/reader/${item.id}`}
                onClick={() => {
                  onItemClick(item.id);
                  if (!item.read) {
                    onMarkAsRead(item.id, "open");
                  }
                }}
                className={`flex items-baseline gap-1.5 text-lg font-semibold hover:underline cursor-pointer focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 rounded ${
                  item.read
                    ? "text-theme-primary"
                    : "text-accent"
                }`}
                aria-label={`Read ${item.title}${item.read ? " (already read)" : ""}`}
              >
                {!item.read && (
                  <span data-unread-marker aria-hidden="true" className="text-accent shrink-0">
                    ›
                  </span>
                )}
                <span className="line-clamp-2 min-w-0 flex-1">{item.title}</span>
              </a>
              <div className="flex items-center gap-1 flex-shrink-0">
                {/* Primary actions: open the article and dismiss it. They sit
                    first, always visible, with an icon and a hover fill so the
                    row has one obvious target each instead of a 1-character
                    tick. Below `sm` the global 44px rule sizes them; on a
                    desktop pointer `.row-action` keeps a 30px square. */}
                <a
                  href={item.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => reportItemEvent(item.id, "OPEN_EXTERNAL")}
                  data-row-action="open"
                  className="tap-target row-action inline-flex items-center justify-center rounded-md text-theme-secondary hover:bg-accent/10 hover:text-accent transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                  title={tHome('items.openOriginal')}
                  aria-label={`Open original article: ${item.title} (opens in new tab)`}
                >
                  <svg
                    className="w-4 h-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                    />
                  </svg>
                </a>
                {!item.read && (
                  <button
                    onClick={() => onMarkAsRead(item.id, "dismiss")}
                    data-row-action="read"
                    className="tap-target row-action inline-flex items-center justify-center rounded-md text-accent hover:bg-accent/20 transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
                    title={tHome('items.markAsRead')}
                    aria-label={`Mark ${item.title} as read`}
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  </button>
                )}
                {/* Secondary actions: bookmark, taste signal and the mobile
                    overflow menu. A hairline separates them from the primary
                    pair so they read as a group that comes second. */}
                <span
                  aria-hidden="true"
                  data-row-actions-divider
                  className="self-center mx-0.5 hidden sm:block h-4 w-px bg-theme-subtle shrink-0"
                />
                {/* Rating and bookmark are the two actions that do not fit a
                    375px row; below `sm` they live in ItemRowMenu instead. */}
                <div
                  data-row-actions-desktop
                  className="hidden sm:flex items-center gap-1 shrink-0"
                >
                  {onBookmarkItem && (
                    <BookmarkButton
                      bookmarked={item.bookmarked}
                      onToggle={(bookmarked) => onBookmarkItem(item.id, bookmarked)}
                      size="sm"
                    />
                  )}
                  {onRateItem && (
                    <RatingButtons
                      rating={item.rating}
                      onRate={(value) => onRateItem(item.id, value)}
                      size="sm"
                    />
                  )}
                </div>
                {(onRateItem || onBookmarkItem) && (
                  <ItemRowMenu
                    rating={item.rating}
                    bookmarked={item.bookmarked}
                    onRate={onRateItem ? (value) => onRateItem(item.id, value) : undefined}
                    onBookmark={
                      onBookmarkItem
                        ? (bookmarked) => onBookmarkItem(item.id, bookmarked)
                        : undefined
                    }
                  />
                )}
              </div>
            </div>
            <div className="mt-1 text-[11px] text-theme-secondary">
              <span className="truncate inline-block max-w-[200px]" title={item.feed.title}>
                {item.feed.title}
              </span>
              {" • "}
              <time dateTime={item.pubDate}>
                {new Date(item.pubDate).toLocaleDateString()}
              </time>
              {item.read && (
                <span className="ml-2 text-xs text-theme-muted" aria-label="Already read">
                  {tHome('items.read')}
                </span>
              )}
              {item.bookmarked && (
                <span
                  data-bookmark-marker
                  className="ml-2 text-xs text-accent"
                  aria-label={tHome('items.bookmarked')}
                  title={tHome('items.bookmarked')}
                >
                  ★
                </span>
              )}
            </div>
            {item.description && (
              <p className="mt-2 text-theme-primary line-clamp-3" aria-hidden="true">
                {item.description.replace(/<[^>]*>/g, "")}
              </p>
            )}
          </div>
        </article>
      ))}

      {loadingMore && (
        <div
          className="px-6 py-8 text-center text-theme-secondary"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center justify-center gap-2">
            <svg
              className="animate-spin h-5 w-5 text-accent"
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
            <span>Loading…</span>
          </div>
        </div>
      )}

      {!hasMore && items.length > 0 && (
        <div
          className="px-6 py-4 text-center text-sm text-theme-muted"
          role="status"
          aria-live="polite"
        >
          <div>{tHome('items.noMoreItems') || "没有更多内容了"}</div>
          {/* End of the list is where "I've read this screen, clear the rest"
              happens; without this the user has to scroll back to the header.
              Hidden once the visible list has no unread row left. */}
          {onMarkAllRead && items.some((item) => !item.read) && (
            <button
              type="button"
              onClick={onMarkAllRead}
              disabled={markingAllRead}
              aria-busy={markingAllRead}
              data-mark-all-read
              className="tap-target mt-2 inline-flex items-center justify-center px-4 py-1.5 text-sm font-medium text-accent hover:bg-accent/10 rounded-md transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              {markingAllRead
                ? tHome('items.markingAllRead')
                : tHome('items.markAllRead')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
