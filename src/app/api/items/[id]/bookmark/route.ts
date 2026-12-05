import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";

const bookmarkSchema = z.object({
  bookmarked: z.boolean(),
});

/**
 * `PUT /api/items/[id]/bookmark`
 *
 * Toggles "save for later". This is deliberately separate from the rating
 * API: a bookmark is a to-do and must not touch `priorityScore`,
 * `ItemRating` or the rescore flag, otherwise temporary reading intent would
 * leak into the preference vector.
 */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const startTime = Date.now();
  let userId: string | undefined;
  const { id: itemId } = await params;

  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      logger.logApiRequestError("PUT", `/api/items/${itemId}/bookmark`, new Error("Unauthorized"), undefined, Date.now() - startTime);
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    userId = session.user.id;

    const item = await prisma.item.findUnique({
      where: { id: itemId },
      include: { feed: true },
    });

    if (!item) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }

    if (item.feed.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const parsed = bookmarkSchema.safeParse(await req.json());

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid bookmark value" }, { status: 400 });
    }

    const { bookmarked } = parsed.data;

    // Re-bookmarking an already-bookmarked item keeps the original timestamp:
    // it records when the user first saved it, not the last toggle.
    const keepTimestamp = bookmarked && item.bookmarked && item.bookmarkedAt !== null;

    const updated = await prisma.item.update({
      where: { id: itemId },
      data: {
        bookmarked,
        bookmarkedAt: bookmarked
          ? keepTimestamp
            ? item.bookmarkedAt
            : new Date()
          : null,
      },
    });

    logger.logApiRequestSuccess("PUT", `/api/items/${itemId}/bookmark`, userId, Date.now() - startTime, {
      bookmarked,
      itemTitle: updated.title,
    });

    return NextResponse.json({
      bookmarked: updated.bookmarked,
      bookmarkedAt: updated.bookmarkedAt,
    });
  } catch (error) {
    logger.logApiRequestError("PUT", `/api/items/${itemId}/bookmark`, error as Error, userId, Date.now() - startTime);
    return NextResponse.json(
      { error: "Failed to update bookmark" },
      { status: 500 }
    );
  }
}
