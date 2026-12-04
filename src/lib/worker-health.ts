/**
 * Shared liveness rules for the background worker.
 *
 * The worker upserts a heartbeat row (`WORKER_HEARTBEAT`) at the end of every
 * cycle. A heartbeat older than two sync intervals means the worker stopped
 * before it could run its next cycle, so articles are no longer updating.
 *
 * This module is intentionally dependency-free: the admin card, the public
 * health endpoint and the home-page banner all evaluate the same rule, and the
 * client bundle must not pull in Prisma.
 */

export const WORKER_HEARTBEAT_KEY = "WORKER_HEARTBEAT";

/** Used when `SYNC_INTERVAL_MINUTES` is missing or invalid. */
export const DEFAULT_WORKER_INTERVAL_MINUTES = 10;

/** A heartbeat is stale once this many intervals pass without an update. */
export const STALE_INTERVAL_MULTIPLIER = 2;

const MS_PER_MINUTE = 60_000;

export interface WorkerHealthInput {
  /** Raw `WORKER_HEARTBEAT` value, or null when the row does not exist. */
  heartbeat: string | null | undefined;
  intervalMinutes: number;
  /** `WORKER_ENABLED` is false on deployments without a worker (e.g. Vercel). */
  workerEnabled: boolean;
  now?: Date;
}

export interface WorkerHealth {
  /** False when this deployment has no background worker. */
  enabled: boolean;
  /** True only when the worker is enabled and its heartbeat is missing/old. */
  stale: boolean;
  /** Last heartbeat as an ISO string; null when absent or unparsable. */
  heartbeat: string | null;
  /** How long the heartbeat has been stale, or null when there is none. */
  staleForMs: number | null;
  /** Age after which a heartbeat counts as stale (2 × interval). */
  thresholdMs: number;
}

/**
 * The worker is enabled unless explicitly disabled. `WORKER_ENABLED=false`
 * marks serverless/manual-only deployments, which must never warn.
 */
export function isWorkerEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.WORKER_ENABLED !== "false";
}

function normalizeIntervalMinutes(value: number): number {
  return Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_WORKER_INTERVAL_MINUTES;
}

/** Parses the heartbeat timestamp, returning null for missing/invalid values. */
function parseHeartbeat(heartbeat: string | null | undefined): number | null {
  if (typeof heartbeat !== "string" || heartbeat.trim() === "") {
    return null;
  }

  const timestamp = Date.parse(heartbeat);
  return Number.isNaN(timestamp) ? null : timestamp;
}

/**
 * Decides whether the worker behind the heartbeat is alive. A missing or
 * unparsable heartbeat counts as stale only when the worker is enabled: an
 * absent row on a worker-enabled deployment means every write has failed or
 * the worker never started.
 */
export function evaluateWorkerHealth({
  heartbeat,
  intervalMinutes,
  workerEnabled,
  now = new Date(),
}: WorkerHealthInput): WorkerHealth {
  const interval = normalizeIntervalMinutes(intervalMinutes);
  const thresholdMs = STALE_INTERVAL_MULTIPLIER * interval * MS_PER_MINUTE;
  const heartbeatAt = parseHeartbeat(heartbeat);

  if (!workerEnabled) {
    return {
      enabled: false,
      stale: false,
      heartbeat: heartbeatAt === null ? null : (heartbeat as string),
      staleForMs: null,
      thresholdMs,
    };
  }

  if (heartbeatAt === null) {
    return {
      enabled: true,
      stale: true,
      heartbeat: null,
      staleForMs: null,
      thresholdMs,
    };
  }

  const ageMs = Math.max(0, now.getTime() - heartbeatAt);
  const stale = ageMs > thresholdMs;

  return {
    enabled: true,
    stale,
    heartbeat: heartbeat as string,
    staleForMs: stale ? ageMs : null,
    thresholdMs,
  };
}
