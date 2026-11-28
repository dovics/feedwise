import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { getSummaryCandidates } from "@/lib/summary-generator";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

const HOUR_MS = 60 * 60 * 1000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("summary candidate selection", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("excludes disliked items and prefers high priority", async () => {
    const { user, feed } = await createTestUserWithFeed({
      title: "Tech Feed",
      tags: ["tech"],
    });
    const now = new Date();
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);

    const disliked = await prisma.item.create({
      data: {
        title: "Disliked",
        feedId: feed.id,
        priorityScore: 0.99,
        pubDate: hoursAgo(1),
      },
    });
    await prisma.item.create({
      data: {
        title: "Important",
        feedId: feed.id,
        priorityScore: 0.8,
        pubDate: hoursAgo(2),
      },
    });
    await prisma.item.create({
      data: {
        title: "Ordinary",
        feedId: feed.id,
        priorityScore: 0.2,
        pubDate: hoursAgo(3),
      },
    });
    await prisma.itemRating.create({
      data: { userId: user.id, itemId: disliked.id, value: -1 },
    });

    const candidates = await getSummaryCandidates(user.id, now);

    expect(candidates.map((candidate) => candidate.title)).toEqual([
      "Important",
      "Ordinary",
    ]);
    expect(candidates[0]).toMatchObject({
      title: "Important",
      feedTitle: "Tech Feed",
      tags: ["tech"],
    });
  });
});
