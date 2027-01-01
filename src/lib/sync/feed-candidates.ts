import Parser from "rss-parser";
import { fetchFeed, FeedHttpError } from "./fetch-feed";

const parser = new Parser();

/** A single parsed item from an RSS/Atom document (loose shape). */
export interface ParsedItem {
  guid?: string;
  id?: string;
  link?: string;
  title?: string;
  pubDate?: string;
  isoDate?: string;
  content?: string;
  contentSnippet?: string;
  description?: string;
}

/** One candidate URL in the primary-then-fallbacks chain. */
export interface FetchCandidate {
  url: string;
  isPrimary: boolean;
}

/** Outcome of trying one candidate URL. */
export interface CandidateAttempt {
  url: string;
  isPrimary: boolean;
  ok: boolean;
  /** HTTP status when a response was received and rejected (or 200 / 304). */
  status?: number;
  /** Failure reason; absent when `ok` is true. */
  error?: string;
  /** Wall-clock duration of the attempt in milliseconds. */
  durationMs: number;
  /** Number of parsed items; only set on a 200 success. */
  itemCount?: number;
}

export interface FeedFetchSuccess {
  status: 200 | 304;
  parsedItems: ParsedItem[];
  etag?: string;
  lastModified?: string;
  /** URL (primary or a fallback) that produced this success. */
  usedUrl: string;
  /** Validators are only sent to and stored from the primary address. */
  usedPrimary: boolean;
}

export type FeedFetchOutcome =
  | {
      success: FeedFetchSuccess;
      error?: undefined;
      /** Every candidate attempted, in order, ending with the winner. */
      attempts: CandidateAttempt[];
    }
  | {
      success?: undefined;
      error: string;
      /** Every candidate attempted, all failed. */
      attempts: CandidateAttempt[];
    };

function formatFailures(attempts: readonly CandidateAttempt[]): string {
  return attempts
    .map((attempt) => `${attempt.url}: ${attempt.error ?? "unknown error"}`)
    .join("; ");
}

/**
 * Enriches an error with its `cause` chain. Node's `fetch` reports only
 * "fetch failed" and hides the real socket error (`ENOTFOUND`, `ECONNREFUSED`)
 * in `cause`; surfacing it makes the stored error diagnosable.
 */
export function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message && !error.message.includes(cause.message)) {
    const code = (cause as { code?: string }).code;
    const suffix = code && !cause.message.includes(code) ? ` (${code})` : "";
    return `${error.message}: ${cause.message}${suffix}`;
  }
  return error.message;
}

/** Returns the HTTP status carried by a fetch failure, when there is one. */
export function httpStatusOf(error: unknown): number | undefined {
  return error instanceof FeedHttpError ? error.status : undefined;
}

export interface FetchCandidatesOptions {
  /** Last stored `ETag` / `Last-Modified`; only sent to the primary. */
  etag: string | null;
  lastModified: string | null;
  /**
   * When true, keep going after a success so every candidate is probed (used
   * by read-only diagnostics). The first success is still the outcome.
   */
  probeAll?: boolean;
}

/**
 * Fetches and parses a feed, trying the primary address first and then each
 * fallback in order. The first candidate that returns a usable document wins;
 * every attempt (ok or not) is recorded in `attempts` so callers can persist
 * per-candidate failure detail or show diagnostics.
 *
 * Conditional request headers are only sent to the primary address: an ETag
 * from one mirror means nothing to another and could trigger a false 304.
 * A fallback answering 304 without being sent validators is treated as a
 * failure so the next candidate is still tried.
 */
export async function fetchFeedWithFallbacks(
  primaryUrl: string,
  fallbackUrls: readonly string[],
  options: FetchCandidatesOptions,
): Promise<FeedFetchOutcome> {
  const { etag, lastModified, probeAll = false } = options;
  const candidates: FetchCandidate[] = [
    { url: primaryUrl, isPrimary: true },
    ...fallbackUrls.map((url) => ({ url, isPrimary: false })),
  ];
  const attempts: CandidateAttempt[] = [];
  let firstSuccess: FeedFetchSuccess | null = null;

  for (const candidate of candidates) {
    const startedAt = Date.now();
    const base = { url: candidate.url, isPrimary: candidate.isPrimary };
    try {
      const fetched = await fetchFeed(
        candidate.url,
        candidate.isPrimary ? { etag, lastModified } : {},
      );

      if (fetched.status === 304) {
        if (!candidate.isPrimary) {
          throw new FeedHttpError(304, "Feed request failed with status 304");
        }
        attempts.push({
          ...base,
          ok: true,
          status: 304,
          durationMs: Date.now() - startedAt,
          itemCount: 0,
        });
        if (!firstSuccess) {
          firstSuccess = {
            status: 304,
            parsedItems: [],
            usedUrl: candidate.url,
            usedPrimary: true,
          };
        }
        if (!probeAll) {
          return { success: firstSuccess, attempts };
        }
        continue;
      }

      // Parse inside the loop so a mirror serving an HTML error page falls
      // through to the next candidate instead of failing the whole sync.
      const parsed = await parser.parseString(fetched.xml ?? "");
      const parsedItems = Array.isArray(parsed.items)
        ? (parsed.items as unknown as ParsedItem[])
        : [];
      attempts.push({
        ...base,
        ok: true,
        status: 200,
        durationMs: Date.now() - startedAt,
        itemCount: parsedItems.length,
      });
      if (!firstSuccess) {
        firstSuccess = {
          status: 200,
          parsedItems,
          etag: fetched.etag,
          lastModified: fetched.lastModified,
          usedUrl: candidate.url,
          usedPrimary: candidate.isPrimary,
        };
      }
      if (!probeAll) {
        return { success: firstSuccess, attempts };
      }
    } catch (error) {
      attempts.push({
        ...base,
        ok: false,
        status: httpStatusOf(error),
        error: describeFetchError(error),
        durationMs: Date.now() - startedAt,
      });
    }
  }

  if (firstSuccess) {
    return { success: firstSuccess, attempts };
  }
  return { error: formatFailures(attempts), attempts };
}
