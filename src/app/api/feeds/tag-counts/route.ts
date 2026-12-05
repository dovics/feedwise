import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";

/**
 * Unread item counts per tag.
 *
 * `Feed.tags` is a `String[]`, which Prisma's `groupBy` cannot aggregate over,
 * so one `unnest(tags)` pass produces every tag's count regardless of how many
 * feeds the user has. A feed with several tags contributes its unread items to
 * each of them, matching the per-tag filter used by the item list.
 */
export async function GET() {
  const startTime = Date.now();
  let userId: string | undefined;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError('GET', '/api/feeds/tag-counts', new Error('Unauthorized'), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;
    logger.logApiRequestStart('GET', '/api/feeds/tag-counts', userId);

    const rows = await prisma.$queryRaw<Array<{ tag: string; unread_count: bigint }>>`
      SELECT tag, COUNT(*)::bigint AS unread_count
        FROM (
          SELECT unnest("feed"."tags") AS tag
            FROM "item"
            JOIN "feed" ON "feed"."id" = "item"."feed_id"
           WHERE "item"."read" = false
             AND "feed"."user_id" = ${userId}
        ) AS tagged
       GROUP BY tag
    `;

    const counts = Object.fromEntries(
      rows.map((row) => [row.tag, Number(row.unread_count)]),
    );

    logger.logApiRequestSuccess('GET', '/api/feeds/tag-counts', userId, Date.now() - startTime, { tagCount: rows.length });
    return NextResponse.json(counts);
  } catch (error) {
    logger.logApiRequestError('GET', '/api/feeds/tag-counts', error as Error, userId, Date.now() - startTime);
    return NextResponse.json(
      { error: "Failed to fetch tag counts" },
      { status: 500 }
    );
  }
}
