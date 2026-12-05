import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { buildReaderHtml } from "@/lib/reader-html";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const item = await prisma.item.findFirst({
      where: {
        id,
        feed: {
          userId: session.user.id,
        },
      },
      include: {
        feed: {
          select: {
            title: true,
          },
        },
        ratings: {
          where: { userId: session.user.id },
          select: { value: true },
        },
      },
    });

    if (!item) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }

    const { ratings, ...itemWithoutRatings } = item;
    return NextResponse.json({
      item: {
        ...itemWithoutRatings,
        // Sanitization happens here, on the server: the reader is a client
        // component and must not carry an HTML parser in its bundle. The
        // stored `content` is normally already clean (the queue sanitizes on
        // write); passing it through again covers rows written before R7.
        contentHtml: buildReaderHtml(item),
        rating: ratings[0]?.value ?? null,
      },
    });
  } catch (error) {
    logger.error("Error fetching item", error instanceof Error ? error : new Error(String(error)));
    return NextResponse.json(
      { error: "Failed to fetch item" },
      { status: 500 }
    );
  }
}
