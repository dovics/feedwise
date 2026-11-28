import { prisma } from "@/lib/prisma";
import type { CycleStats } from "../src/lib/sync/cycle";

const HEARTBEAT_KEY = "WORKER_HEARTBEAT";
const STATS_KEY = "WORKER_STATS";

/**
 * Persists the worker liveness timestamp and the last cycle's statistics.
 * The admin worker endpoint reads both keys, so an absent/stale heartbeat is
 * what marks the worker as stopped (standby processes never write it).
 */
export async function writeHeartbeat(stats: CycleStats): Promise<void> {
  const heartbeatAt = new Date().toISOString();
  const serializedStats = JSON.stringify(stats);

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
}
