/**
 * Shared feed-health helpers. Pure and dependency-free so the settings page,
 * the sidebar list, and the admin panel agree on the same severity rules,
 * URL resolution, and JSON-detail parsing.
 */

import type { FeedErrorDetailEntry, FeedHealthFields } from "@/types/feed";

/** Consecutive failures at which the indicator escalates from warning to error. */
export const FEED_FAILURE_ERROR_THRESHOLD = 3;

export type FeedHealthLevel = "ok" | "warning" | "error" | "never";

export interface FeedHealthSummary {
  /** Consecutive failed syncs. */
  failures: number;
  /** `ok` (healthy), `warning` (1–2 failures), `error` (≥3 failures), `never` (no success yet). */
  level: FeedHealthLevel;
  /** True when there is at least one failure to report (1–2 warning, ≥3 error). */
  failing: boolean;
  /** True when the feed has never completed a successful fetch (200/304). */
  neverSucceeded: boolean;
  /** True once the feed has ever been attempted. */
  attempted: boolean;
  /** True when a failure happened at some point, even if later recovered. */
  hasErrorHistory: boolean;
}

/**
 * Classifies a feed's health. Failure count drives the severity; a feed that
 * has never succeeded but has not failed yet is `never` (a fresh subscription
 * still waiting for its first sync).
 */
export function getFeedHealth(feed: FeedHealthFields): FeedHealthSummary {
  const failures = feed.consecutiveFailures ?? 0;
  const neverSucceeded = !feed.lastSuccessAt;
  const attempted = failures > 0 || Boolean(feed.lastAttemptAt);
  const hasErrorHistory = Boolean(feed.lastErrorAt || feed.lastError);

  let level: FeedHealthLevel;
  if (failures >= FEED_FAILURE_ERROR_THRESHOLD) {
    level = "error";
  } else if (failures >= 1) {
    level = "warning";
  } else if (neverSucceeded) {
    level = "never";
  } else {
    level = "ok";
  }

  return {
    failures,
    level,
    failing: failures >= 1,
    neverSucceeded,
    attempted,
    hasErrorHistory,
  };
}

export type SuccessAddress =
  | { kind: "primary"; url: string }
  | { kind: "fallback"; url: string; index: number }
  | { kind: "other"; url: string };

/**
 * Resolves `lastSuccessUrl` against the feed's configured addresses so the UI
 * can say "primary" or "fallback #2" rather than only showing a raw URL.
 */
export function resolveSuccessAddress(
  feed: Pick<FeedHealthFields, "url" | "fallbackUrls" | "lastSuccessUrl">,
): SuccessAddress | null {
  const url = feed.lastSuccessUrl;
  if (!url) {
    return null;
  }
  if (url === feed.url) {
    return { kind: "primary", url };
  }
  const fallbacks = feed.fallbackUrls ?? [];
  const index = fallbacks.indexOf(url);
  if (index >= 0) {
    return { kind: "fallback", url, index };
  }
  return { kind: "other", url };
}

/**
 * Validates the JSON `lastErrorDetail` column into typed entries, dropping
 * malformed rows instead of throwing on old or hand-edited data.
 */
export function parseErrorDetail(value: unknown): FeedErrorDetailEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const entries: FeedErrorDetailEntry[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) {
      continue;
    }
    const record = raw as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url : "";
    const error = typeof record.error === "string" ? record.error : "";
    if (url === "" && error === "") {
      continue;
    }
    const status = typeof record.status === "number" ? record.status : undefined;
    entries.push({ url, error, ...(status !== undefined ? { status } : {}) });
  }
  return entries;
}

/** Formats an ISO timestamp for display; returns the raw input if unparsable. */
export function formatHealthTime(value: string | null | undefined): string {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString();
}

/** Formats a duration in milliseconds as a compact human string. */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) {
    return "";
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  return `${(ms / 1000).toFixed(2)} s`;
}
