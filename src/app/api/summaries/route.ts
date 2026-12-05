import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { formatSummaryDate } from "@/lib/summary-date";
import type { SummaryListResponse } from "@/types/summary";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/** Parse a positive integer query param, falling back instead of returning NaN. */
function parsePageParam(raw: string | null, fallback: number, max: number): number {
  const value = parseInt(raw ?? "", 10);
  return Number.isFinite(value) && value > 0 ? Math.min(value, max) : fallback;
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const searchParams = req.nextUrl.searchParams;
    const page = parsePageParam(searchParams.get("page"), 1, Number.MAX_SAFE_INTEGER);
    const limit = parsePageParam(searchParams.get("limit"), DEFAULT_LIMIT, MAX_LIMIT);
    const skip = (page - 1) * limit;

    // Fetch one extra row so `hasMore` needs no COUNT.
    const rows = await prisma.dailySummary.findMany({
      where: { userId: session.user.id },
      orderBy: { date: "desc" },
      // `content` is deliberately excluded: a year of summaries is megabytes,
      // and the list only needs the header.
      select: { id: true, date: true, itemCount: true, language: true },
      take: limit + 1,
      skip,
    });

    const hasMore = rows.length > limit;
    const body: SummaryListResponse = {
      summaries: rows.slice(0, limit).map((row) => ({
        id: row.id,
        date: formatSummaryDate(row.date),
        itemCount: row.itemCount,
        language: row.language,
      })),
      hasMore,
    };

    return NextResponse.json(body);
  } catch (error) {
    logger.error(
      "Failed to list summaries",
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: "Failed to list summaries" }, { status: 500 });
  }
}
