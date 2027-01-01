"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  DEFAULT_WORKER_INTERVAL_MINUTES,
  evaluateWorkerHealth,
} from "@/lib/worker-health";
import { formatHealthTime, resolveSuccessAddress } from "@/lib/feed-health";
import type { FeedHealthFields } from "@/types/feed";

export interface WorkerStatusFeed extends FeedHealthFields {
  id: string;
  title: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  lastFetchedAt: string | null;
}

export interface WorkerStatusUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface WorkerStatusData {
  heartbeat: string | null;
  intervalMinutes?: number;
  now?: Date;
  stats: unknown;
  embedding: Record<string, number>;
  aiScores: Record<string, number>;
  failingFeeds: WorkerStatusFeed[];
  /** Daily LLM token accounting; absent on older responses. */
  aiUsage?: {
    today: WorkerStatusUsage;
    last7Days: WorkerStatusUsage;
  };
}

interface WorkerStatusCardProps {
  data: WorkerStatusData;
  intervalMinutes?: number;
}

function isWorkerRunning(
  heartbeat: string | null,
  now: Date,
  intervalMinutes: number,
): boolean {
  // The admin card always reports liveness; `WORKER_ENABLED` only governs
  // whether the home-page banner warns, so pass `workerEnabled: true` here.
  return !evaluateWorkerHealth({
    heartbeat,
    intervalMinutes,
    workerEnabled: true,
    now,
  }).stale;
}

function formatStats(stats: unknown): string {
  if (stats === null || stats === undefined) {
    return "";
  }

  const serialized = JSON.stringify(stats, null, 2);
  return serialized === undefined ? String(stats) : serialized;
}

function formatTokens(count: number): string {
  return count.toLocaleString("en-US");
}

function QueueCounts({
  counts,
  emptyLabel,
}: {
  counts: Record<string, number>;
  emptyLabel: string;
}) {
  const entries = Object.entries(counts);

  if (entries.length === 0) {
    return <span className="text-sm text-theme-muted">{emptyLabel}</span>;
  }

  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([status, count]) => (
        <span
          key={status}
          className="inline-flex items-center gap-1 rounded-full bg-theme-subtle px-3 py-1 text-xs font-medium text-theme-primary"
        >
          <span>{status}</span>
          <span className="text-accent">{count}</span>
        </span>
      ))}
    </div>
  );
}

/**
 * Admin overview of the background worker: heartbeat freshness, last cycle
 * statistics, embedding/AI queue counts and the feeds failing to sync.
 */
export function WorkerStatusCard({
  data,
  intervalMinutes = data.intervalMinutes ?? DEFAULT_WORKER_INTERVAL_MINUTES,
}: WorkerStatusCardProps) {
  const t = useTranslations("admin");
  const now = data.now ?? new Date();
  const running = isWorkerRunning(data.heartbeat, now, intervalMinutes);
  const stats = formatStats(data.stats);
  const [retrying, setRetrying] = useState(false);
  const [retryMessage, setRetryMessage] = useState<string | null>(null);

  const retrySkipped = async () => {
    setRetrying(true);
    setRetryMessage(null);
    try {
      const res = await fetch("/api/admin/worker/embeddings/retry-skipped", {
        method: "POST",
      });
      if (!res.ok) {
        return;
      }
      const body = (await res.json()) as { reset: number };
      setRetryMessage(t("worker.retried", { count: body.reset }));
    } catch {
      // Leave the message blank; the button simply stays available.
    } finally {
      setRetrying(false);
    }
  };

  return (
    <section className="bg-theme-surface rounded-lg shadow-sm border border-theme">
      <div className="flex items-center justify-between px-6 py-4 border-b border-theme">
        <h3 className="text-lg font-semibold text-theme-primary">
          {t("worker.title")}
        </h3>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
            running
              ? "bg-success-fill text-on-success"
              : "bg-danger-fill text-on-danger"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              running ? "bg-on-success" : "bg-on-danger"
            }`}
            aria-hidden="true"
          />
          {running ? t("worker.running") : t("worker.stopped")}
        </span>
      </div>

      <div className="px-6 py-4 border-b border-theme">
        <h4 className="text-sm font-medium text-theme-secondary mb-1">
          {t("worker.heartbeat")}
        </h4>
        <p className="text-theme-primary">
          {data.heartbeat ?? t("worker.none")}
        </p>
      </div>

      <div className="px-6 py-4 border-b border-theme">
        <h4 className="text-sm font-medium text-theme-secondary mb-2">
          {t("worker.stats")}
        </h4>
        {stats === "" ? (
          <span className="text-sm text-theme-muted">{t("worker.none")}</span>
        ) : (
          <pre className="overflow-x-auto rounded-md bg-theme-subtle p-3 text-xs text-theme-primary">
            {stats}
          </pre>
        )}
      </div>

      {data.aiUsage && (
        <div className="px-6 py-4 border-b border-theme">
          <h4 className="text-sm font-medium text-theme-secondary mb-2">
            {t("worker.aiUsage")}
          </h4>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-theme-muted">
                <th className="pb-1 font-medium">{t("worker.aiUsagePeriod")}</th>
                <th className="pb-1 text-right font-medium">
                  {t("worker.aiUsageCalls")}
                </th>
                <th className="pb-1 text-right font-medium">
                  {t("worker.aiUsageInput")}
                </th>
                <th className="pb-1 text-right font-medium">
                  {t("worker.aiUsageOutput")}
                </th>
              </tr>
            </thead>
            <tbody className="text-theme-primary">
              <tr>
                <td className="py-0.5">{t("worker.aiUsageToday")}</td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.today.calls)}
                </td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.today.inputTokens)}
                </td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.today.outputTokens)}
                </td>
              </tr>
              <tr>
                <td className="py-0.5">{t("worker.aiUsageLast7Days")}</td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.last7Days.calls)}
                </td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.last7Days.inputTokens)}
                </td>
                <td className="py-0.5 text-right">
                  {formatTokens(data.aiUsage.last7Days.outputTokens)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-4 px-6 py-4 border-b border-theme sm:grid-cols-2">
        <div>
          <h4 className="text-sm font-medium text-theme-secondary mb-2">
            {t("worker.embeddingQueue")}
          </h4>
          <QueueCounts counts={data.embedding} emptyLabel={t("worker.none")} />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={retrySkipped}
              disabled={retrying || (data.embedding.SKIPPED ?? 0) === 0}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-theme-hover text-theme-primary hover:bg-theme-subtle disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title={t("worker.retrySkippedHint")}
            >
              {retrying
                ? t("worker.retrying")
                : t("worker.retrySkipped")}
            </button>
            {retryMessage && (
              <span className="text-xs text-theme-secondary">
                {retryMessage}
              </span>
            )}
          </div>
        </div>
        <div>
          <h4 className="text-sm font-medium text-theme-secondary mb-2">
            {t("worker.aiQueue")}
          </h4>
          <QueueCounts counts={data.aiScores} emptyLabel={t("worker.none")} />
        </div>
      </div>

      <div className="px-6 py-4">
        <h4 className="text-sm font-medium text-theme-secondary mb-2">
          {t("worker.failingFeeds")}
        </h4>
        {data.failingFeeds.length === 0 ? (
          <span className="text-sm text-theme-muted">{t("worker.none")}</span>
        ) : (
          <ul className="space-y-2">
            {data.failingFeeds.map((feed) => {
              const successAddress = resolveSuccessAddress({
                url: feed.url ?? "",
                fallbackUrls: feed.fallbackUrls ?? [],
                lastSuccessUrl: feed.lastSuccessUrl,
              });
              const successLabel =
                successAddress?.kind === "fallback"
                  ? t("worker.usingFallback", { index: successAddress.index + 1 })
                  : successAddress?.kind === "primary"
                    ? t("worker.usingPrimary")
                    : null;
              return (
                <li
                  key={feed.id}
                  className="rounded-md bg-theme-subtle px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-theme-primary truncate">
                      {feed.title ?? feed.id}
                    </span>
                    <span className="shrink-0 text-xs font-medium text-danger">
                      {t("worker.failureCount", { count: feed.consecutiveFailures })}
                    </span>
                  </div>
                  {feed.url && (
                    <p className="mt-0.5 text-xs text-theme-muted break-all">
                      {feed.url}
                      {feed.fallbackUrls && feed.fallbackUrls.length > 0 && (
                        <span className="ml-1 text-theme-muted">
                          {t("worker.fallbackCount", { count: feed.fallbackUrls.length })}
                        </span>
                      )}
                      {successLabel && (
                        <span
                          data-worker-feed-success-address
                          className="ml-1 inline-flex rounded bg-warning-bg px-1.5 py-0.5 font-medium text-warning"
                        >
                          {successLabel}
                        </span>
                      )}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-theme-secondary break-words">
                    {feed.lastError ?? t("worker.none")}
                  </p>
                  <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-theme-muted">
                    <div className="flex gap-1">
                      <dt>{t("worker.lastFetchedAt")}</dt>
                      <dd>
                        {feed.lastFetchedAt
                          ? formatHealthTime(feed.lastFetchedAt)
                          : t("worker.none")}
                      </dd>
                    </div>
                    {feed.lastAttemptAt && (
                      <div className="flex gap-1">
                        <dt>{t("worker.lastAttemptAt")}</dt>
                        <dd>{formatHealthTime(feed.lastAttemptAt)}</dd>
                      </div>
                    )}
                    {feed.lastErrorAt && (
                      <div className="flex gap-1">
                        <dt>{t("worker.lastErrorAt")}</dt>
                        <dd>{formatHealthTime(feed.lastErrorAt)}</dd>
                      </div>
                    )}
                    {feed.nextFetchAt && (
                      <div className="flex gap-1">
                        <dt>{t("worker.nextFetchAt")}</dt>
                        <dd>{formatHealthTime(feed.nextFetchAt)}</dd>
                      </div>
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
