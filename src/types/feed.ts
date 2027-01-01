/** One entry of `Feed.lastErrorDetail`: an untruncated per-candidate failure. */
export interface FeedErrorDetailEntry {
  url: string;
  error: string;
  status?: number;
}

/** Health / diagnostics fields returned by `GET /api/feeds` and admin APIs. */
export interface FeedHealthFields {
  url?: string;
  fallbackUrls?: string[];
  /** Consecutive sync failures; absent on responses from older servers. */
  consecutiveFailures?: number;
  /** Last sync error message; absent on responses from older servers. */
  lastError?: string | null;
  /** When the most recent failure happened; kept after a later success. */
  lastErrorAt?: string | null;
  /** Per-candidate failure detail; cleared on success. */
  lastErrorDetail?: FeedErrorDetailEntry[] | null;
  /** When the most recent fetch attempt happened (200, 304 or failure). */
  lastAttemptAt?: string | null;
  /** Last successful fetch (200 or 304). */
  lastFetchedAt?: string | null;
  /** Last successful fetch (200 or 304). */
  lastSuccessAt?: string | null;
  /** URL (primary or a fallback) that produced the last success. */
  lastSuccessUrl?: string | null;
  /** When the worker will retry this feed, ISO-8601; absent on older servers. */
  nextFetchAt?: string | null;
}

export interface Feed extends FeedHealthFields {
  id: string;
  title: string;
  url: string;
  /** Ordered fallback addresses tried when the primary URL fails. */
  fallbackUrls?: string[];
  tags: string[];
  titleFilter?: string | null;
  /** Items with `read = false`; absent on responses from older servers. */
  unreadCount?: number;
  _count: {
    items: number;
  };
}
