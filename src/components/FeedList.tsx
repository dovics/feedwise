"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Feed } from "@/types/feed";
import { useTranslations } from "next-intl";
import { ChevronRight, Close, Refresh, Trash } from "@/components/icons";

/** Consecutive sync failures before a feed is flagged in the list. */
export const FEED_FAILURE_WARNING_THRESHOLD = 3;

/** How much of `lastError` the tooltip shows before truncating. */
export const FEED_ERROR_PREVIEW_LENGTH = 200;

const TOOLTIP_WIDTH = 288;
const TOOLTIP_GAP = 6;
const VIEWPORT_MARGIN = 8;

interface FeedListProps {
  feeds: Feed[];
  selectedFeedId: string | null;
  refreshing: string | null;
  deletingFeed: string | null;
  onFeedClick: (feedId: string) => void;
  onRefreshFeed: (feedId: string) => void;
  onDeleteFeed: (feedId: string) => void;
}

interface ActiveFailure {
  feed: Feed;
  failures: number;
  /** The row the tooltip belongs to; the single source of its geometry. */
  row: HTMLElement;
}

function truncateError(error: string): string {
  return error.length > FEED_ERROR_PREVIEW_LENGTH
    ? `${error.slice(0, FEED_ERROR_PREVIEW_LENGTH)}…`
    : error;
}

function formatNextRetry(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString();
}

/**
 * Rendered into `document.body` and positioned against the viewport: the
 * sidebar scrolls, so a tooltip anchored inside the list would be clipped at
 * the bottom of the scroll container.
 */
function FeedFailureTooltip({ active }: { active: ActiveFailure }) {
  const tHome = useTranslations("home");
  const ref = useRef<HTMLDivElement>(null);
  const { feed, failures, row } = active;

  // Position is written straight to the DOM instead of held in state: it
  // depends on the rendered height, so it can only be measured after paint,
  // and a state write here would schedule a second render on every scroll.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const place = () => {
      const box = row.getBoundingClientRect();
      const height = element.offsetHeight;
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;

      // Prefer below the row; flip above when it would run off the bottom.
      let top = box.bottom + TOOLTIP_GAP;
      if (top + height > viewportHeight - VIEWPORT_MARGIN) {
        top = Math.max(VIEWPORT_MARGIN, box.top - height - TOOLTIP_GAP);
      }
      const left = Math.min(
        Math.max(VIEWPORT_MARGIN, box.left),
        Math.max(VIEWPORT_MARGIN, viewportWidth - TOOLTIP_WIDTH - VIEWPORT_MARGIN),
      );

      element.style.top = `${top}px`;
      element.style.left = `${left}px`;
    };

    place();
    // Keep the tooltip on its row if the sidebar scrolls or the window resizes.
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [row]);

  const errorText = feed.lastError
    ? truncateError(feed.lastError)
    : tHome("feeds.unknownError");

  return createPortal(
    <div
      ref={ref}
      id={`feed-failure-${feed.id}`}
      role="tooltip"
      style={{
        position: "fixed",
        // First paint before the measurement above; immediately overwritten.
        top: 0,
        left: 0,
        width: TOOLTIP_WIDTH,
        maxWidth: "calc(100vw - 16px)",
      }}
      className="pointer-events-none z-50 whitespace-pre-wrap break-words rounded-md border border-warning-border bg-theme-surface px-2 py-1.5 text-left text-xs font-normal text-theme-secondary shadow-theme"
    >
      <span className="block font-medium text-warning">
        {tHome("feeds.failures", { count: failures })}
      </span>
      <span className="mt-0.5 block">{tHome("feeds.lastError", { error: errorText })}</span>
      {feed.nextFetchAt && (
        <span className="mt-0.5 block">
          {tHome("feeds.nextRetry", { time: formatNextRetry(feed.nextFetchAt) })}
        </span>
      )}
    </div>,
    document.body,
  );
}

export function FeedList({
  feeds,
  selectedFeedId,
  refreshing,
  deletingFeed,
  onFeedClick,
  onRefreshFeed,
  onDeleteFeed,
}: FeedListProps) {
  const tHome = useTranslations("home");
  const [active, setActive] = useState<ActiveFailure | null>(null);

  const showFailure = useCallback((feed: Feed, failures: number, row: HTMLElement) => {
    setActive({ feed, failures, row });
  }, []);

  const hideFailure = useCallback(() => setActive(null), []);

  const isShowing = active !== null;
  useEffect(() => {
    if (!isShowing) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") hideFailure();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isShowing, hideFailure]);

  return (
    <div className="space-y-1" role="list" aria-label="Feeds">
      {feeds.map((feed) => {
        const failures = feed.consecutiveFailures ?? 0;
        const failing = failures >= FEED_FAILURE_WARNING_THRESHOLD;
        const tooltipId = `feed-failure-${feed.id}`;
        const unread = feed.unreadCount ?? 0;
        const baseLabel = `View items from ${feed.title}`;
        const described = failing && active?.feed.id === feed.id;

        return (
          <div key={feed.id} className="space-y-1" role="listitem">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                onClick={() => onFeedClick(feed.id)}
                onMouseEnter={(event) => {
                  if (failing) showFailure(feed, failures, event.currentTarget);
                }}
                onMouseLeave={hideFailure}
                onFocus={(event) => {
                  if (failing) showFailure(feed, failures, event.currentTarget);
                }}
                onBlur={hideFailure}
                className={`control flex-1 min-w-0 flex items-center text-left px-3 rounded-md transition-colors text-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 ${
                  selectedFeedId === feed.id
                    ? "bg-[var(--theme-selection)] text-accent font-medium"
                    : "hover:bg-theme-surface text-theme-primary"
                }`}
                aria-current={selectedFeedId === feed.id ? "true" : undefined}
                aria-label={
                  unread > 0
                    ? `${baseLabel}${failing ? `, ${tHome("feeds.failing")}` : ""}, ${tHome("feeds.unreadCount", { count: unread })}`
                    : failing
                      ? `${baseLabel}, ${tHome("feeds.failing")}`
                      : baseLabel
                }
                aria-describedby={described ? tooltipId : undefined}
              >
                <span
                  data-feed-marker
                  aria-hidden="true"
                  className={`mr-1.5 shrink-0 inline-flex ${selectedFeedId === feed.id ? "text-accent" : "text-theme-muted"}`}
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </span>
                <span
                  className="truncate flex-1 min-w-0"
                  title={feed.title}
                >
                  {feed.title}
                </span>
                {failing && (
                  <svg
                    data-feed-failure-icon
                    aria-hidden="true"
                    className="ml-1 shrink-0 h-3.5 w-3.5 text-warning"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 9v2m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
                    />
                  </svg>
                )}
                {unread > 0 && (
                  <span
                    data-feed-unread
                    aria-hidden="true"
                    className={`ml-auto shrink-0 pl-1.5 text-xs tabular-nums ${
                      selectedFeedId === feed.id ? "text-accent" : "text-theme-muted"
                    }`}
                  >
                    {unread}
                  </span>
                )}
              </button>
              <div className="flex items-center gap-0.5 flex-shrink-0">
                <button
                  onClick={() => onRefreshFeed(feed.id)}
                  disabled={refreshing === feed.id}
                  className={`control-sm inline-flex items-center justify-center rounded text-xs transition-colors focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 flex-shrink-0 ${
                    refreshing === feed.id
                      ? "text-accent/60 cursor-not-allowed"
                      : "text-accent hover:bg-accent/10"
                  }`}
                  title={refreshing === feed.id ? tHome("feeds.refreshing") : tHome("feeds.refresh")}
                  aria-label={refreshing === feed.id ? `Refreshing ${feed.title}` : `Refresh ${feed.title}`}
                  aria-busy={refreshing === feed.id}
                >
                  <Refresh
                    className={`h-3.5 w-3.5 ${
                      refreshing === feed.id ? "animate-spin motion-reduce:animate-none" : ""
                    }`}
                  />
                </button>
                <button
                  onClick={() => onDeleteFeed(feed.id)}
                  disabled={deletingFeed === feed.id}
                  className="control-sm inline-flex items-center justify-center rounded text-xs transition-colors text-danger hover:bg-danger-bg disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-danger focus-visible:ring-offset-2 flex-shrink-0"
                  title={tHome("feeds.unsubscribe")}
                  aria-label={`Unsubscribe from ${feed.title}`}
                  aria-busy={deletingFeed === feed.id}
                >
                  {deletingFeed === feed.id ? (
                    <Trash className="h-3.5 w-3.5" />
                  ) : (
                    <Close className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {feed.tags && feed.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 px-1" aria-label={`Tags for ${feed.title}`}>
                {feed.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 text-xs font-medium bg-accent/20 text-accent rounded"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {active && <FeedFailureTooltip active={active} />}
    </div>
  );
}
