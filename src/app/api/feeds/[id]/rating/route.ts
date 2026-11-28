import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { markNeedsRescore } from "@/lib/scoring/dirty";

const ratingSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1), z.null()]),
});

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id: feedId } = await params;

    const feed = await prisma.feed.findUnique({
      where: { id: feedId },
    });

    if (!feed) {
      return NextResponse.json({ error: "Feed not found" }, { status: 404 });
    }

    if (feed.userId !== session.user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const parsed = ratingSchema.safeParse(await req.json());

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid rating" }, { status: 400 });
    }

    const { rating } = parsed.data;

    await prisma.feed.update({
      where: { id: feedId },
      data: { rating, ratingUpdatedAt: new Date() },
    });

    await markNeedsRescore(feed.userId);

    return NextResponse.json({ rating });
  } catch (error) {
    console.error("Feed rating update error:", error);
    return NextResponse.json(
      { error: "Failed to update rating" },
      { status: 500 }
    );
  }
}
