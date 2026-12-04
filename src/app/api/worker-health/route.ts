import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import {
  DEFAULT_WORKER_INTERVAL_MINUTES,
  evaluateWorkerHealth,
  isWorkerEnabled,
  WORKER_HEARTBEAT_KEY,
} from "@/lib/worker-health";

/**
 * `GET /api/worker-health`
 *
 * Session-only liveness summary used by the home-page banner. Evaluated on the
 * server so the client never has to compare timestamps against its own clock,
 * and so `WORKER_ENABLED` is honoured: disabled deployments always report
 * `stale: false`.
 */
export async function GET() {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const enabled = isWorkerEnabled();

  if (!enabled) {
    return NextResponse.json({
      ...evaluateWorkerHealth({
        heartbeat: null,
        intervalMinutes: DEFAULT_WORKER_INTERVAL_MINUTES,
        workerEnabled: false,
      }),
      intervalMinutes: DEFAULT_WORKER_INTERVAL_MINUTES,
    });
  }

  try {
    const [heartbeatRow, config] = await Promise.all([
      prisma.systemConfig.findUnique({
        where: { key: WORKER_HEARTBEAT_KEY },
        select: { value: true },
      }),
      getSyncConfig(),
    ]);

    return NextResponse.json({
      ...evaluateWorkerHealth({
        heartbeat: heartbeatRow?.value,
        intervalMinutes: config.intervalMinutes,
        workerEnabled: true,
      }),
      intervalMinutes: config.intervalMinutes,
    });
  } catch (error) {
    console.error("Failed to evaluate worker health:", error);
    return NextResponse.json(
      { error: "Failed to evaluate worker health" },
      { status: 500 },
    );
  }
}
