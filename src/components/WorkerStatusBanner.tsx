"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

/**
 * Remembers which heartbeat the user dismissed. Keying the dismissal by the
 * heartbeat value means a worker that recovers and later stops again (a new
 * heartbeat, then a stale one) triggers a fresh banner instead of staying
 * hidden for the rest of the session.
 */
const DISMISSED_HEARTBEAT_KEY = "feedwise_worker_alert_dismissed";

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const NEVER_RAN_SIGNATURE = "none";
/** How often an open tab re-checks the worker, so recovery clears the banner. */
const PROBE_INTERVAL_MS = 60_000;

interface WorkerHealthResponse {
  enabled?: boolean;
  stale?: boolean;
  heartbeat?: string | null;
  staleForMs?: number | null;
}

/**
 * Home-page banner shown under the navigation when the background worker has
 * stopped syncing. Dismissal is per session and per heartbeat.
 */
export function WorkerStatusBanner() {
  const t = useTranslations("home.workerAlert");
  const [health, setHealth] = useState<WorkerHealthResponse | null>(null);
  // Read lazily: the banner renders nothing until the probe resolves, so this
  // never differs between the server render and hydration.
  const [dismissedHeartbeat, setDismissedHeartbeat] = useState<string | null>(
    () =>
      typeof window === "undefined"
        ? null
        : sessionStorage.getItem(DISMISSED_HEARTBEAT_KEY),
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    // A stale probe result must never arrive after unmount, and a recovery
    // (or a new stall) has to replace the previous verdict rather than be
    // ignored by an early `if (data)` guard.
    const probe = async () => {
      if (document.visibilityState !== "visible") {
        return;
      }
      try {
        const response = await fetch("/api/worker-health", {
          signal: controller.signal,
        });
        if (!response.ok || !active) {
          return;
        }
        setHealth((await response.json()) as WorkerHealthResponse);
      } catch {
        // A failed probe must never break the page; keep the last verdict.
      }
    };

    void probe();
    const intervalId = setInterval(probe, PROBE_INTERVAL_MS);
    document.addEventListener("visibilitychange", probe);

    return () => {
      active = false;
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", probe);
      controller.abort();
    };
  }, []);

  if (!health?.stale) {
    return null;
  }

  const signature = health.heartbeat ?? NEVER_RAN_SIGNATURE;
  if (dismissedHeartbeat === signature) {
    return null;
  }

  const ageMs = health.staleForMs;
  const message =
    ageMs === null || ageMs === undefined
      ? t("neverRan")
      : ageMs < MS_PER_HOUR
        ? t("stoppedMinutes", {
            count: Math.max(1, Math.round(ageMs / MS_PER_MINUTE)),
          })
        : t("stoppedHours", { count: Math.floor(ageMs / MS_PER_HOUR) });

  const dismiss = () => {
    sessionStorage.setItem(DISMISSED_HEARTBEAT_KEY, signature);
    setDismissedHeartbeat(signature);
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-warning-bg border-b border-warning px-6 py-3"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2">
          <svg
            className="h-5 w-5 flex-shrink-0 text-warning"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M12 9v2m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"
            />
          </svg>
          <p className="text-sm text-theme-primary">
            {message}
            <Link
              href="/admin"
              className="ml-2 font-medium text-accent underline underline-offset-2 hover:text-accent-hover focus-ring"
            >
              {t("openAdmin")}
            </Link>
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("dismiss")}
          className="flex-shrink-0 rounded-md p-1 text-theme-secondary hover:bg-theme-surface/60 hover:text-theme-primary focus-ring"
        >
          <svg
            className="h-5 w-5"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
