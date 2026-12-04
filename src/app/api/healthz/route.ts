import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import {
  evaluateWorkerHealth,
  isWorkerEnabled,
  WORKER_HEARTBEAT_KEY,
} from "@/lib/worker-health";

/**
 * `GET /api/healthz`
 *
 * Unauthenticated liveness probe for compose, reverse proxies and monitoring.
 *
 * - 200: the database answered. A stale heartbeat is reported as
 *   `status: "degraded"` / `worker: "stale"`, never as an HTTP failure: the app
 *   is still serving, only background syncing has stopped.
 * - 503: the database did not answer, so the app cannot serve anything useful.
 *
 * The body carries status strings and the heartbeat timestamp only. Config
 * values and raw error messages are deliberately omitted; on failure the body
 * names the error type alone.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type DbStatus = "ok" | "error";
type WorkerStatus = "ok" | "stale" | "disabled" | "unknown";

/** Error class name only: messages may embed hosts, ports or credentials. */
function errorType(error: unknown): string {
  if (error instanceof Error && error.name !== "") {
    return error.name;
  }
  return "UnknownError";
}

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    return NextResponse.json(
      {
        status: "error",
        db: "error" satisfies DbStatus,
        worker: (isWorkerEnabled() ? "unknown" : "disabled") satisfies WorkerStatus,
        heartbeatAt: null,
        error: errorType(error),
      },
      { status: 503 },
    );
  }

  try {
    if (!isWorkerEnabled()) {
      return NextResponse.json({
        status: "ok",
        db: "ok" satisfies DbStatus,
        worker: "disabled" satisfies WorkerStatus,
        heartbeatAt: null,
      });
    }

    const [heartbeatRow, config] = await Promise.all([
      prisma.systemConfig.findUnique({
        where: { key: WORKER_HEARTBEAT_KEY },
        select: { value: true },
      }),
      getSyncConfig(),
    ]);

    const health = evaluateWorkerHealth({
      heartbeat: heartbeatRow?.value,
      intervalMinutes: config.intervalMinutes,
      workerEnabled: true,
    });

    return NextResponse.json({
      status: health.stale ? "degraded" : "ok",
      db: "ok" satisfies DbStatus,
      worker: (health.stale ? "stale" : "ok") satisfies WorkerStatus,
      heartbeatAt: health.heartbeat,
    });
  } catch (error) {
    // The database answered the probe but the follow-up read failed (pool
    // exhaustion, schema drift, dropped connection).
    return NextResponse.json(
      {
        status: "error",
        db: "error" satisfies DbStatus,
        worker: "unknown" satisfies WorkerStatus,
        heartbeatAt: null,
        error: errorType(error),
      },
      { status: 503 },
    );
  }
}
