import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { markNeedsRescore } from "@/lib/scoring/dirty";

// OPEN_READER is recorded by the reader page itself when an item is displayed;
// OPEN_EXTERNAL is recorded when the user leaves for the original article.
// DISMISS is intentionally excluded: it is only produced by the read route's
// `source: "dismiss"` path so it cannot be forged from the client.
const eventSchema = z.object({
  type: z.enum(["OPEN_READER", "OPEN_EXTERNAL"]),
});

export async function POST(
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

    const parsed = eventSchema.safeParse(await req.json());

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid event type" },
        { status: 400 }
      );
    }

    await prisma.itemEvent.create({
      data: {
        userId: session.user.id,
        itemId,
        type: parsed.data.type,
      },
    });

    await markNeedsRescore(item.feed.userId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Item event creation error:", error);
    return NextResponse.json(
      { error: "Failed to record event" },
      { status: 500 }
    );
  }
}
