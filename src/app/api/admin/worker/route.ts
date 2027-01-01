import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import { getAiUsageSummary } from "@/lib/usage/summary";
import { WORKER_HEARTBEAT_KEY } from "@/lib/worker-health";

const HEARTBEAT_KEY = WORKER_HEARTBEAT_KEY;
const STATS_KEY = "WORKER_STATS";
/** Maximum number of failing feeds returned to the admin card. */
const MAX_FAILING_FEEDS = 20;

/**
 * Parses the worker statistics JSON. Malformed or absent values degrade to
 * `null` so a bad row never breaks the status endpoint.
 */
function parseStats(raw: string | undefined): unknown {
  if (raw === undefined || raw.trim() === "") {
    return null;
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

/**
 * `GET /api/admin/worker`
 *
 * Admin-only worker status: heartbeat timestamp, last cycle statistics,
 * embedding/AI queue counts by status, and the feeds with consecutive fetch
 * failures.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!["ADMIN", "SUPER_ADMIN"].includes(session.user.role || "")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const [
      heartbeatRow,
      statsRow,
      embeddingGroups,
      aiScoreGroups,
      failingFeeds,
      config,
      aiUsage,
    ] = await Promise.all([
      prisma.systemConfig.findUnique({
        where: { key: HEARTBEAT_KEY },
        select: { value: true },
      }),
      prisma.systemConfig.findUnique({
        where: { key: STATS_KEY },
        select: { value: true },
      }),
      prisma.item.groupBy({
        by: ["embeddingStatus"],
        _count: { _all: true },
      }),
      prisma.item.groupBy({
        by: ["aiScoreStatus"],
        _count: { _all: true },
      }),
      prisma.feed.findMany({
        where: { consecutiveFailures: { gt: 0 } },
        orderBy: [
          { consecutiveFailures: "desc" },
          { lastFetchedAt: "asc" },
        ],
        take: MAX_FAILING_FEEDS,
        select: {
          id: true,
          title: true,
          url: true,
          fallbackUrls: true,
          lastError: true,
          lastErrorAt: true,
          consecutiveFailures: true,
          lastAttemptAt: true,
          lastFetchedAt: true,
          lastSuccessAt: true,
          lastSuccessUrl: true,
          nextFetchAt: true,
        },
      }),
      getSyncConfig(),
      getAiUsageSummary(),
    ]);

    const embedding: Record<string, number> = {};
    for (const group of embeddingGroups) {
      embedding[group.embeddingStatus] = group._count._all;
    }

    const aiScores: Record<string, number> = {};
    for (const group of aiScoreGroups) {
      aiScores[group.aiScoreStatus] = group._count._all;
    }

    return NextResponse.json({
      heartbeat: heartbeatRow?.value ?? null,
      stats: parseStats(statsRow?.value),
      embedding,
      aiScores,
      failingFeeds,
      intervalMinutes: config.intervalMinutes,
      aiUsage,
    });
  } catch (error) {
    console.error("Failed to fetch worker status:", error);
    return NextResponse.json(
      { error: "Failed to fetch worker status" },
      { status: 500 },
    );
  }
}
