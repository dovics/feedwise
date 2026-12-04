import { prisma } from "@/lib/prisma";
import type { CycleStats } from "../src/lib/sync/cycle";
import { WORKER_HEARTBEAT_KEY } from "../src/lib/worker-health";

const HEARTBEAT_KEY = WORKER_HEARTBEAT_KEY;
const STATS_KEY = "WORKER_STATS";

/**
 * Writes the worker liveness row and the last cycle's statistics in one
 * transaction.
 *
 * A failed write is logged with its own context and then rethrown, so
 * `docker compose logs` shows the reason rather than only the generic "cycle
 * failed" line. The stale heartbeat left behind is what the home-page banner
 * and `/api/worker-health` surface.
 */
export async function writeHeartbeat(stats: CycleStats): Promise<void> {
  const heartbeatAt = new Date().toISOString();
  const serializedStats = JSON.stringify(stats);

  try {
    await prisma.$transaction([
      prisma.systemConfig.upsert({
        where: { key: HEARTBEAT_KEY },
        create: {
          key: HEARTBEAT_KEY,
          value: heartbeatAt,
          description: "worker 心跳时间（ISO 时间戳）",
        },
        update: { value: heartbeatAt },
      }),
      prisma.systemConfig.upsert({
        where: { key: STATS_KEY },
        create: {
          key: STATS_KEY,
          value: serializedStats,
          description: "worker 上轮同步统计（JSON）",
        },
        update: { value: serializedStats },
      }),
    ]);
  } catch (error) {
    console.error(
      `[worker] failed to write heartbeat at ${heartbeatAt}; ` +
        "the built-in worker health check will report it as stale",
      error,
    );
    throw error;
  }
}
