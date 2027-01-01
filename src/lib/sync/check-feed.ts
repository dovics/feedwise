import {
  fetchFeedWithFallbacks,
  type CandidateAttempt,
} from "./feed-candidates";

/** Per-candidate outcome returned by the read-only diagnostics endpoint. */
export interface FeedCheckCandidate {
  url: string;
  ok: boolean;
  status?: number;
  error?: string;
  durationMs: number;
  itemCount?: number;
}

export interface FeedCheckResult {
  results: FeedCheckCandidate[];
}

/**
 * Read-only feed diagnostics: tries the primary address and then every
 * fallback in order using the exact same fetch/parse pipeline as `syncFeed`,
 * but sends no stored validators and never touches the database.
 *
 * Every candidate is attempted (unlike sync, which stops at the first
 * success) so the user can see the full picture of which mirrors work.
 */
export async function checkFeed(
  primaryUrl: string,
  fallbackUrls: readonly string[],
): Promise<FeedCheckResult> {
  const outcome = await fetchFeedWithFallbacks(primaryUrl, fallbackUrls, {
    etag: null,
    lastModified: null,
    probeAll: true,
  });

  return { results: outcome.attempts.map(toCandidate) };
}

function toCandidate(attempt: CandidateAttempt): FeedCheckCandidate {
  return {
    url: attempt.url,
    ok: attempt.ok,
    ...(attempt.status !== undefined ? { status: attempt.status } : {}),
    ...(attempt.error !== undefined ? { error: attempt.error } : {}),
    durationMs: attempt.durationMs,
    ...(attempt.itemCount !== undefined ? { itemCount: attempt.itemCount } : {}),
  };
}
