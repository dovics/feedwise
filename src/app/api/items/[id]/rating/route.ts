import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { markNeedsRescore } from "@/lib/scoring/dirty";

const ratingSchema = z.object({
  value: z.union([z.literal(1), z.literal(-1), z.null()]),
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

    const { id: itemId } = await params;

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

    const parsed = ratingSchema.safeParse(await req.json());

    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid rating" }, { status: 400 });
    }

    const { value } = parsed.data;
    const userId = session.user.id;

    if (value === null) {
      await prisma.itemRating.deleteMany({ where: { userId, itemId } });
    } else {
      await prisma.itemRating.upsert({
        where: { userId_itemId: { userId, itemId } },
        create: { userId, itemId, value },
        update: { value },
      });

      if (item.embeddingStatus === "SKIPPED") {
        await prisma.item.update({
          where: { id: itemId },
          data: { embeddingStatus: "PENDING", embeddingAttempts: 0 },
        });
      }
    }

    await markNeedsRescore(item.feed.userId);

    return NextResponse.json({ rating: value });
  } catch (error) {
    console.error("Item rating update error:", error);
    return NextResponse.json(
      { error: "Failed to update rating" },
      { status: 500 }
    );
  }
}
