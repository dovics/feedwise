import { describe, expect, it } from "vitest";
import {
  DEFAULT_WORKER_INTERVAL_MINUTES,
  evaluateWorkerHealth,
  isWorkerEnabled,
} from "@/lib/worker-health";

const NOW = new Date("2026-12-04T12:00:00Z");
const INTERVAL_MINUTES = 10;

function health(overrides: {
  heartbeat?: string | null;
  intervalMinutes?: number;
  workerEnabled?: boolean;
}) {
  return evaluateWorkerHealth({
    heartbeat: overrides.heartbeat ?? null,
    intervalMinutes: overrides.intervalMinutes ?? INTERVAL_MINUTES,
    workerEnabled: overrides.workerEnabled ?? true,
    now: NOW,
  });
}

describe("evaluateWorkerHealth", () => {
  it("treats a missing heartbeat row as stale when the worker is enabled", () => {
    const result = health({ heartbeat: null });

    expect(result.enabled).toBe(true);
    expect(result.stale).toBe(true);
    expect(result.heartbeat).toBeNull();
    expect(result.staleForMs).toBeNull();
    expect(result.thresholdMs).toBe(2 * INTERVAL_MINUTES * 60_000);
  });

  it("treats a heartbeat older than two intervals as stale", () => {
    // 45 minutes old against a 2 × 10 = 20 minute threshold.
    const result = health({ heartbeat: "2026-12-04T11:15:00Z" });

    expect(result.stale).toBe(true);
    expect(result.staleForMs).toBe(45 * 60_000);
  });

  it("treats a fresh heartbeat as healthy", () => {
    const result = health({ heartbeat: "2026-12-04T11:55:00Z" });

    expect(result.stale).toBe(false);
    expect(result.staleForMs).toBeNull();
  });

  it("never reports stale when the worker is disabled", () => {
    const missing = health({ heartbeat: null, workerEnabled: false });
    const ancient = health({
      heartbeat: "2026-01-01T00:00:00Z",
      workerEnabled: false,
    });

    expect(missing.enabled).toBe(false);
    expect(missing.stale).toBe(false);
    expect(ancient.enabled).toBe(false);
    expect(ancient.stale).toBe(false);
    expect(ancient.staleForMs).toBeNull();
  });

  it("uses the configured interval for the threshold", () => {
    const heartbeat = "2026-12-04T11:00:00Z"; // 60 minutes old.

    expect(health({ heartbeat, intervalMinutes: 10 }).stale).toBe(true);
    expect(health({ heartbeat, intervalMinutes: 45 }).stale).toBe(false);
  });

  it("counts exactly two intervals as still alive and one millisecond more as stale", () => {
    const threshold = 2 * INTERVAL_MINUTES * 60_000;

    const atBoundary = evaluateWorkerHealth({
      heartbeat: new Date(NOW.getTime() - threshold).toISOString(),
      intervalMinutes: INTERVAL_MINUTES,
      workerEnabled: true,
      now: NOW,
    });
    const pastBoundary = evaluateWorkerHealth({
      heartbeat: new Date(NOW.getTime() - threshold - 1).toISOString(),
      intervalMinutes: INTERVAL_MINUTES,
      workerEnabled: true,
      now: NOW,
    });

    expect(atBoundary.stale).toBe(false);
    expect(pastBoundary.stale).toBe(true);
  });

  it("treats an unparsable heartbeat as stale when the worker is enabled", () => {
    expect(health({ heartbeat: "not-a-date" }).stale).toBe(true);
  });

  it("falls back to the default interval for invalid values", () => {
    const result = health({ heartbeat: null, intervalMinutes: 0 });

    expect(result.thresholdMs).toBe(
      2 * DEFAULT_WORKER_INTERVAL_MINUTES * 60_000,
    );
  });
});

describe("isWorkerEnabled", () => {
  it("is enabled unless WORKER_ENABLED is exactly 'false'", () => {
    expect(isWorkerEnabled({})).toBe(true);
    expect(isWorkerEnabled({ WORKER_ENABLED: "true" })).toBe(true);
    expect(isWorkerEnabled({ WORKER_ENABLED: "false" })).toBe(false);
  });
});
