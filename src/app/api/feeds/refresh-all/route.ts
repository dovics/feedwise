import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import { mapWithConcurrency } from "@/lib/sync/map-concurrency";
import { syncFeed } from "@/lib/sync/sync-feed";

export async function POST() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 获取用户的所有订阅源
    const feeds = await prisma.feed.findMany({
      where: { userId: session.user.id }
    });

    if (feeds.length === 0) {
      return NextResponse.json({ message: "No feeds to refresh", feeds: [] });
    }

    const config = await getSyncConfig();
    // Per-feed outcomes so the UI can name the subscriptions that failed
    // instead of only reporting a total count.
    const results = await mapWithConcurrency(
      feeds,
      config.concurrency,
      async (feed) => {
        const result = await syncFeed(feed.id, { config });
        if (result.status === "error") {
          console.error(`Failed to refresh feed ${feed.id}:`, result.error);
          return {
            feedId: feed.id,
            title: feed.title,
            ok: false,
            status: result.status,
            error: result.error,
          };
        }
        return {
          feedId: feed.id,
          title: feed.title,
          ok: true,
          status: result.status,
          newItems: result.newItems,
        };
      }
    );

    const refreshedCount = results.filter((result) => result.ok).length;

    return NextResponse.json({
      message: `Refreshed ${refreshedCount}/${feeds.length} feeds`,
      feeds,
      refreshedCount,
      results
    });

  } catch (error) {
    console.error("Batch refresh error:", error);
    return NextResponse.json(
      { error: "Failed to refresh feeds" },
      { status: 500 }
    );
  }
}
