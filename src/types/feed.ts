export interface Feed {
  id: string;
  title: string;
  url: string;
  /** Ordered fallback addresses tried when the primary URL fails. */
  fallbackUrls?: string[];
  tags: string[];
  titleFilter?: string | null;
  /** Consecutive sync failures; absent on responses from older servers. */
  consecutiveFailures?: number;
  /** Last sync error message; absent on responses from older servers. */
  lastError?: string | null;
  /** When the worker will retry this feed, ISO-8601; absent on older servers. */
  nextFetchAt?: string | null;
  /** Items with `read = false`; absent on responses from older servers. */
  unreadCount?: number;
  _count: {
    items: number;
  };
}
