const DEFAULT_TIMEOUT_MS = 15_000;

const USER_AGENT = "Feedwise/1.0 (+https://github.com/feedwise)";

export interface FetchFeedOptions {
  /** Last stored `ETag`, sent as `If-None-Match`. */
  etag?: string | null;
  /** Last stored `Last-Modified`, sent as `If-Modified-Since`. */
  lastModified?: string | null;
  /** Request timeout in milliseconds. Defaults to 15 seconds. */
  timeoutMs?: number;
  userAgent?: string;
  signal?: AbortSignal;
}

export interface FetchFeedResult {
  status: 200 | 304;
  xml?: string;
  etag?: string;
  lastModified?: string;
}

/** A non-success HTTP response; carries the status so callers can record it. */
export class FeedHttpError extends Error {
  readonly status: number;

  constructor(status: number, message = `Feed request failed with status ${status}`) {
    super(message);
    this.name = "FeedHttpError";
    this.status = status;
  }
}

/**
 * Fetches a feed document, following redirects and sending conditional request
 * headers so an unchanged feed answers with a cheap `304`.
 *
 * A `200` resolves with the raw body and any validators returned by the server.
 * A `304` resolves with `{ status: 304 }` and no body. Any other status (or a
 * network failure) rejects.
 */
export async function fetchFeed(
  url: string,
  options: FetchFeedOptions = {},
): Promise<FetchFeedResult> {
  const headers: Record<string, string> = {
    "User-Agent": options.userAgent ?? USER_AGENT,
    Accept:
      "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
  };

  if (options.etag) {
    headers["If-None-Match"] = options.etag;
  }
  if (options.lastModified) {
    headers["If-Modified-Since"] = options.lastModified;
  }

  const response = await fetch(url, {
    headers,
    redirect: "follow",
    signal: options.signal ?? AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });

  if (response.status === 304) {
    return { status: 304 };
  }

  if (!response.ok) {
    throw new FeedHttpError(response.status);
  }

  return {
    status: 200,
    xml: await response.text(),
    etag: response.headers.get("etag") ?? undefined,
    lastModified: response.headers.get("last-modified") ?? undefined,
  };
}
