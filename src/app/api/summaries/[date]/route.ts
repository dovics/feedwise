import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { formatSummaryDate, parseSummaryDate } from "@/lib/summary-date";
import type { SummaryRecord } from "@/types/summary";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ date: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { date: rawDate } = await params;
    const date = parseSummaryDate(rawDate);
    if (!date) {
      return NextResponse.json({ error: "Invalid date" }, { status: 400 });
    }

    // Looked up by the composite key, so a summary belonging to another user
    // is indistinguishable from a missing one — no 403 to probe with.
    const summary = await prisma.dailySummary.findUnique({
      where: { userId_date: { userId: session.user.id, date } },
    });

    if (!summary) {
      return NextResponse.json({ error: "Summary not found" }, { status: 404 });
    }

    // `articleMap` is stored as untyped JSON; keep only string values so a
    // hand-edited row cannot hand the renderer a non-string href.
    const articleMap =
      summary.articleMap && typeof summary.articleMap === "object"
        ? Object.fromEntries(
            Object.entries(summary.articleMap as Record<string, unknown>).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : null;

    const body: SummaryRecord = {
      id: summary.id,
      date: formatSummaryDate(summary.date),
      content: summary.content,
      language: summary.language,
      itemCount: summary.itemCount,
      articleMap,
    };

    return NextResponse.json({ summary: body });
  } catch (error) {
    logger.error(
      "Failed to fetch summary",
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json({ error: "Failed to fetch summary" }, { status: 500 });
  }
}
