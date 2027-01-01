"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Close, XCircle } from "@/components/icons";
import {
  formatDurationMs,
  formatHealthTime,
  getFeedHealth,
  parseErrorDetail,
  resolveSuccessAddress,
} from "@/lib/feed-health";
import type { FeedHealthFields } from "@/types/feed";

/** Per-candidate row returned by `POST /api/feeds/[id]/check`. */
export interface CandidateCheckResult {
  url: string;
  ok: boolean;
  status?: number;
  error?: string;
  durationMs: number;
  itemCount?: number;
}

export interface FeedHealthPanelProps {
  feed: FeedHealthFields & { id: string };
  /** Test seam; defaults to the real diagnostics endpoint. */
  checkFeed?: (
    feedId: string,
  ) => Promise<{ results: CandidateCheckResult[] }>;
}

async function defaultCheckFeed(
  feedId: string,
): Promise<{ results: CandidateCheckResult[] }> {
  const res = await fetch(`/api/feeds/${feedId}/check`, { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || "Unknown error");
  }
  return data as { results: CandidateCheckResult[] };
}

const BADGE_CLASS: Record<string, string> = {
  ok: "bg-success-fill text-on-success",
  warning: "bg-warning-bg text-warning border border-warning-border",
  error: "bg-danger-fill text-on-danger",
  never: "bg-theme-hover text-theme-secondary",
};

/**
 * Non-editing health summary for one feed on the settings page: status badge,
 * timestamps, fallback addresses, last error (expandable to the full text and
 * per-candidate detail), and the read-only "check" diagnostics.
 */
export function FeedHealthPanel({ feed, checkFeed }: FeedHealthPanelProps) {
  const t = useTranslations("settings.feeds.health");
  const [showErrorDetail, setShowErrorDetail] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResults, setCheckResults] = useState<CandidateCheckResult[] | null>(
    null,
  );
  const [checkError, setCheckError] = useState<string | null>(null);

  const health = getFeedHealth(feed);
  const fallbacks = feed.fallbackUrls ?? [];
  const errorDetail = parseErrorDetail(feed.lastErrorDetail);
  const successAddress = resolveSuccessAddress({
    url: feed.url,
    fallbackUrls: fallbacks,
    lastSuccessUrl: feed.lastSuccessUrl,
  });

  const badgeLabel =
    health.level === "ok"
      ? t("badgeOk")
      : health.level === "warning" || health.level === "error"
        ? t("badgeWarning", { count: health.failures })
        : health.attempted
          ? t("badgeNever")
          : t("badgeWaiting");

  const runCheck = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const result = await (checkFeed ?? defaultCheckFeed)(feed.id);
      setCheckResults(result.results);
    } catch (error) {
      setCheckError(
        t("checkNetworkError", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    } finally {
      setChecking(false);
    }
  };

  const successAddressLabel = successAddress
    ? successAddress.kind === "primary"
      ? t("lastSuccessUrlPrimary")
      : successAddress.kind === "fallback"
        ? t("lastSuccessUrlFallback", { index: successAddress.index + 1 })
        : t("lastSuccessUrlOther", { url: successAddress.url })
    : null;

  return (
    <div
      data-feed-health={health.level}
      className="mt-2 space-y-1.5 rounded-md border border-theme bg-theme-subtle/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-feed-health-badge
          className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${BADGE_CLASS[health.level]}`}
        >
          {badgeLabel}
        </span>
        {feed.nextFetchAt && (
          <span className="text-xs text-theme-secondary" data-feed-next-fetch>
            {health.failing
              ? t("nextRetry", { time: formatHealthTime(feed.nextFetchAt) })
              : t("nextFetch", { time: formatHealthTime(feed.nextFetchAt) })}
          </span>
        )}
        <button
          type="button"
          onClick={runCheck}
          disabled={checking}
          aria-busy={checking}
          className="control-sm ml-auto inline-flex items-center gap-1 rounded-md border border-theme px-2 text-xs font-medium text-accent hover:bg-accent/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <Check className="h-3.5 w-3.5" />
          {checking ? t("checking") : t("check")}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-theme-secondary">
        <span data-feed-last-success>
          {t("lastSuccess", {
            time: feed.lastSuccessAt
              ? formatHealthTime(feed.lastSuccessAt)
              : t("never"),
          })}
        </span>
        <span data-feed-last-attempt>
          {t("lastAttempt", {
            time: feed.lastAttemptAt
              ? formatHealthTime(feed.lastAttemptAt)
              : t("never"),
          })}
        </span>
        {feed.lastErrorAt && (
          <span data-feed-last-failure className="text-warning">
            {t("lastFailure", { time: formatHealthTime(feed.lastErrorAt) })}
          </span>
        )}
      </div>

      {successAddressLabel && (
        <p data-feed-success-address className="text-xs text-theme-secondary break-all">
          {successAddressLabel}
          {successAddress && successAddress.kind !== "primary" && (
            <span className="text-theme-muted"> {successAddress.url}</span>
          )}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1 text-xs" data-feed-fallbacks>
        {fallbacks.length > 0 ? (
          <>
            <span className="text-theme-secondary">
              {t("fallbacksLabel", { count: fallbacks.length })}
            </span>
            {fallbacks.map((url, index) => (
              <span
                key={url}
                title={url}
                className="inline-flex max-w-full items-center rounded bg-accent/15 px-1.5 py-0.5 font-medium text-accent"
              >
                <span className="truncate">
                  {index + 1}. {url}
                </span>
              </span>
            ))}
          </>
        ) : (
          <span className="text-theme-muted">{t("noFallbacks")}</span>
        )}
      </div>

      {feed.lastError && (
        <div data-feed-last-error className="text-xs text-danger">
          <div className="flex items-start gap-2">
            <p className="flex-1 min-w-0 break-words">
              {t("lastError", { error: feed.lastError })}
            </p>
            <button
              type="button"
              onClick={() => setShowErrorDetail((value) => !value)}
              aria-expanded={showErrorDetail}
              className="shrink-0 rounded px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/10"
            >
              {showErrorDetail ? t("collapseError") : t("expandError")}
            </button>
          </div>
          {showErrorDetail && (
            <div
              data-feed-error-detail
              className="mt-1 space-y-1 rounded-md border border-danger-border bg-danger-bg/40 p-2"
            >
              <p className="whitespace-pre-wrap break-words text-danger">
                {feed.lastError}
              </p>
              {errorDetail.length > 0 && (
                <>
                  <p className="font-medium text-theme-secondary">
                    {t("errorDetailTitle")}
                  </p>
                  <ul className="space-y-1">
                    {errorDetail.map((entry, index) => (
                      <li key={`${entry.url}-${index}`} className="break-all">
                        <span className="font-medium text-theme-primary">
                          {entry.url}
                        </span>
                        <span className="block text-danger">
                          {entry.status !== undefined
                            ? `${t("checkStatus", { status: entry.status })} `
                            : ""}
                          {entry.error}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {(checkResults || checkError) && (
        <div
          data-feed-check-results
          className="space-y-1 rounded-md border border-theme bg-theme-surface p-2 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-theme-secondary">{t("checkTitle")}</p>
            <button
              type="button"
              onClick={() => {
                setCheckResults(null);
                setCheckError(null);
              }}
              className="inline-flex items-center justify-center rounded text-theme-secondary hover:text-theme-primary"
              aria-label={t("closeCheck")}
            >
              <Close className="h-3.5 w-3.5" />
            </button>
          </div>
          {checkError && <p className="text-danger break-words">{checkError}</p>}
          {checkResults && (
            <ul className="space-y-1.5">
              {checkResults.map((result, index) => (
                <li
                  key={`${result.url}-${index}`}
                  data-check-candidate
                  data-check-ok={result.ok ? "true" : "false"}
                  className="break-all"
                >
                  <span className="flex items-center gap-1 font-medium">
                    {result.ok ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-success" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
                    )}
                    <span className={result.ok ? "text-success" : "text-danger"}>
                      {result.ok ? t("checkSuccess") : t("checkFailed")}
                    </span>
                    <span className="text-theme-secondary">{result.url}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-3 text-theme-muted">
                    {result.status !== undefined && (
                      <span>{t("checkStatus", { status: result.status })}</span>
                    )}
                    <span>
                      {t("checkDuration", {
                        duration: formatDurationMs(result.durationMs),
                      })}
                    </span>
                    {result.ok && result.itemCount !== undefined && (
                      <span>{t("checkItems", { count: result.itemCount })}</span>
                    )}
                  </span>
                  {result.error && (
                    <span className="block text-danger">{result.error}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
