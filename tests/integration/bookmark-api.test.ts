import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { GET as getItems } from "@/app/api/items/route";
import { PUT as putBookmark } from "@/app/api/items/[id]/bookmark/route";
import { POST as runCleanup, GET as getCleanup } from "@/app/api/items/cleanup/route";
import {
  createTestFeed,
  createTestUser,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

const mockedGetServerSession = vi.mocked(getServerSession);

/** Signs the following requests in as `userId`. */
function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "Test User" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function putRequest(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function itemsRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items${query}`);
}

function itemParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("PUT /api/items/[id]/bookmark", () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedGetServerSession.mockReset();
  });

  it("sets and clears the bookmark flag with its timestamp", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: { title: "Read me later", feedId: feed.id },
    });
    signInAs(user.id);

    const on = await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: true }),
      itemParams(item.id),
    );
    expect(on.status).toBe(200);
    const onBody = (await on.json()) as { bookmarked: boolean; bookmarkedAt: string | null };
    expect(onBody.bookmarked).toBe(true);
    expect(onBody.bookmarkedAt).not.toBeNull();

    const stored = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(stored.bookmarked).toBe(true);
    expect(stored.bookmarkedAt).not.toBeNull();

    const off = await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: false }),
      itemParams(item.id),
    );
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ bookmarked: false, bookmarkedAt: null });

    const cleared = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(cleared.bookmarked).toBe(false);
    expect(cleared.bookmarkedAt).toBeNull();
  });

  it("keeps the original saved time when re-bookmarking", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const firstSavedAt = new Date("2026-01-02T03:04:05Z");
    const item = await prisma.item.create({
      data: { title: "Already saved", feedId: feed.id, bookmarked: true, bookmarkedAt: firstSavedAt },
    });
    signInAs(user.id);

    const response = await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: true }),
      itemParams(item.id),
    );

    expect(response.status).toBe(200);
    const stored = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(stored.bookmarkedAt).toEqual(firstSavedAt);
  });

  it("does not touch priority, ratings or the rescore flag", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: { title: "Plain item", feedId: feed.id, priorityScore: 0.42 },
    });
    signInAs(user.id);

    await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: true }),
      itemParams(item.id),
    );

    const stored = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(stored.priorityScore).toBe(0.42);
    expect(await prisma.itemRating.count()).toBe(0);
    // Bookmarking is not a taste signal, so no preference row may be created
    // (which is exactly what `markNeedsRescore` would do).
    expect(await prisma.userPreference.count()).toBe(0);
  });

  it("rejects anonymous requests, foreign items and invalid bodies", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: { title: "Guarded item", feedId: feed.id },
    });

    mockedGetServerSession.mockResolvedValue(null);
    const anonymous = await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: true }),
      itemParams(item.id),
    );
    expect(anonymous.status).toBe(401);

    const stranger = await createTestUser();
    const otherFeed = await createTestFeed(stranger.id);
    const foreignItem = await prisma.item.create({
      data: { title: "Someone else's", feedId: otherFeed.id },
    });
    signInAs(user.id);
    const forbidden = await putBookmark(
      putRequest(`/api/items/${foreignItem.id}/bookmark`, { bookmarked: true }),
      itemParams(foreignItem.id),
    );
    expect(forbidden.status).toBe(403);

    const missing = await putBookmark(
      putRequest("/api/items/does-not-exist/bookmark", { bookmarked: true }),
      itemParams("does-not-exist"),
    );
    expect(missing.status).toBe(404);

    const invalid = await putBookmark(
      putRequest(`/api/items/${item.id}/bookmark`, { bookmarked: "yes" }),
      itemParams(item.id),
    );
    expect(invalid.status).toBe(400);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/items?bookmarked=true", () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedGetServerSession.mockReset();
  });

  it("returns only the current user's bookmarked items", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const saved = await prisma.item.create({
      data: { title: "Saved", feedId: feed.id, bookmarked: true, bookmarkedAt: new Date() },
    });
    await prisma.item.create({ data: { title: "Not saved", feedId: feed.id } });

    const stranger = await createTestUser();
    const otherFeed = await createTestFeed(stranger.id);
    await prisma.item.create({
      data: { title: "Saved by someone else", feedId: otherFeed.id, bookmarked: true },
    });

    signInAs(user.id);
    const response = await getItems(itemsRequest("?bookmarked=true"));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { items: { id: string; title: string; bookmarked: boolean }[] };
    expect(body.items.map((item) => item.id)).toEqual([saved.id]);
    expect(body.items[0].bookmarked).toBe(true);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("retention cleanup and bookmarks", () => {
  const DAY_MS = 86_400_000;

  beforeEach(async () => {
    await resetDatabase();
    mockedGetServerSession.mockReset();
  });

  async function seedOldItems() {
    const user = await createTestUser({
      itemRetentionDays: 1,
      itemRetentionOnlyRead: true,
    });
    const feed = await createTestFeed(user.id);
    const old = new Date(Date.now() - 10 * DAY_MS);
    const saved = await prisma.item.create({
      data: { title: "Saved long ago", feedId: feed.id, read: true, createdAt: old, bookmarked: true, bookmarkedAt: old },
    });
    const stale = await prisma.item.create({
      data: { title: "Plain old item", feedId: feed.id, read: true, createdAt: old },
    });
    signInAs(user.id);
    return { user, saved, stale };
  }

  it("never deletes a bookmarked item", async () => {
    const { saved, stale } = await seedOldItems();

    const preview = await getCleanup(itemsRequest());
    const previewBody = (await preview.json()) as { eligibleCount: number };
    expect(previewBody.eligibleCount).toBe(1);

    const response = await runCleanup(new NextRequest("http://localhost/api/items/cleanup", { method: "POST" }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { deletedCount: number };
    expect(body.deletedCount).toBe(1);

    expect(await prisma.item.findUnique({ where: { id: saved.id } })).not.toBeNull();
    expect(await prisma.item.findUnique({ where: { id: stale.id } })).toBeNull();
  });
});
