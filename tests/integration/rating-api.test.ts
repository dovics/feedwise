import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { PUT as putItemRating } from "@/app/api/items/[id]/rating/route";
import { PUT as putFeedRating } from "@/app/api/feeds/[id]/rating/route";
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

/** Builds a PUT request with a JSON body for a route handler. */
function putRequest(path: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function itemParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("rating APIs", () => {
  beforeEach(async () => {
    await resetDatabase();
    mockedGetServerSession.mockReset();
  });

  describe("PUT /api/items/[id]/rating", () => {
    it("upserts and clears an item rating", async () => {
      const { user, feed } = await createTestUserWithFeed();
      const item = await prisma.item.create({
        data: { title: "Rated item", feedId: feed.id },
      });
      signInAs(user.id);

      const upsert = await putItemRating(
        putRequest(`/api/items/${item.id}/rating`, { value: 1 }),
        itemParams(item.id),
      );
      expect(upsert.status).toBe(200);
      expect(await upsert.json()).toEqual({ rating: 1 });

      const row = await prisma.itemRating.findUnique({
        where: { userId_itemId: { userId: user.id, itemId: item.id } },
      });
      expect(row?.value).toBe(1);

      const clear = await putItemRating(
        putRequest(`/api/items/${item.id}/rating`, { value: null }),
        itemParams(item.id),
      );
      expect(clear.status).toBe(200);
      expect(await clear.json()).toEqual({ rating: null });

      const gone = await prisma.itemRating.findUnique({
        where: { userId_itemId: { userId: user.id, itemId: item.id } },
      });
      expect(gone).toBeNull();
    });

    it("re-enqueues an old SKIPPED item for embedding", async () => {
      const { user, feed } = await createTestUserWithFeed();
      const item = await prisma.item.create({
        data: {
          title: "Skipped item",
          feedId: feed.id,
          embeddingStatus: "SKIPPED",
          embeddingAttempts: 3,
        },
      });
      signInAs(user.id);

      const response = await putItemRating(
        putRequest(`/api/items/${item.id}/rating`, { value: 1 }),
        itemParams(item.id),
      );
      expect(response.status).toBe(200);

      const after = await prisma.item.findUniqueOrThrow({
        where: { id: item.id },
      });
      expect(after.embeddingStatus).toBe("PENDING");
      expect(after.embeddingAttempts).toBe(0);
    });

    it("rejects another user's item with 403", async () => {
      const owner = await createTestUser();
      const feed = await createTestFeed(owner.id);
      const item = await prisma.item.create({
        data: { title: "Someone else's item", feedId: feed.id },
      });
      const intruder = await createTestUser();
      signInAs(intruder.id);

      const response = await putItemRating(
        putRequest(`/api/items/${item.id}/rating`, { value: 1 }),
        itemParams(item.id),
      );
      expect(response.status).toBe(403);
      expect(
        await prisma.itemRating.findUnique({
          where: { userId_itemId: { userId: intruder.id, itemId: item.id } },
        }),
      ).toBeNull();
    });

    it("returns 404 for an unknown item", async () => {
      const user = await createTestUser();
      signInAs(user.id);

      const response = await putItemRating(
        putRequest("/api/items/missing/rating", { value: 1 }),
        itemParams("missing"),
      );
      expect(response.status).toBe(404);
    });

    it("returns 401 without a session", async () => {
      mockedGetServerSession.mockResolvedValue(null);

      const response = await putItemRating(
        putRequest("/api/items/whatever/rating", { value: 1 }),
        itemParams("whatever"),
      );
      expect(response.status).toBe(401);
    });

    it("sets needsRescore", async () => {
      const { user, feed } = await createTestUserWithFeed();
      const item = await prisma.item.create({
        data: { title: "Rescore item", feedId: feed.id },
      });
      signInAs(user.id);

      const response = await putItemRating(
        putRequest(`/api/items/${item.id}/rating`, { value: -1 }),
        itemParams(item.id),
      );
      expect(response.status).toBe(200);

      const preference = await prisma.userPreference.findUnique({
        where: { userId: user.id },
      });
      expect(preference?.needsRescore).toBe(true);
    });
  });

  describe("PUT /api/feeds/[id]/rating", () => {
    it("upserts and clears a feed rating", async () => {
      const { user, feed } = await createTestUserWithFeed();
      signInAs(user.id);

      const upsert = await putFeedRating(
        putRequest(`/api/feeds/${feed.id}/rating`, { rating: 1 }),
        itemParams(feed.id),
      );
      expect(upsert.status).toBe(200);
      expect(await upsert.json()).toEqual({ rating: 1 });

      const rated = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(rated.rating).toBe(1);
      expect(rated.ratingUpdatedAt).not.toBeNull();

      const clear = await putFeedRating(
        putRequest(`/api/feeds/${feed.id}/rating`, { rating: null }),
        itemParams(feed.id),
      );
      expect(clear.status).toBe(200);
      expect(await clear.json()).toEqual({ rating: null });

      const cleared = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(cleared.rating).toBeNull();
      expect(cleared.ratingUpdatedAt).not.toBeNull();
    });

    it("rejects another user's feed with 403", async () => {
      const owner = await createTestUser();
      const feed = await createTestFeed(owner.id);
      const intruder = await createTestUser();
      signInAs(intruder.id);

      const response = await putFeedRating(
        putRequest(`/api/feeds/${feed.id}/rating`, { rating: 1 }),
        itemParams(feed.id),
      );
      expect(response.status).toBe(403);

      const after = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(after.rating).toBeNull();
    });

    it("returns 404 for an unknown feed", async () => {
      const user = await createTestUser();
      signInAs(user.id);

      const response = await putFeedRating(
        putRequest("/api/feeds/missing/rating", { rating: 1 }),
        itemParams("missing"),
      );
      expect(response.status).toBe(404);
    });

    it("returns 401 without a session", async () => {
      mockedGetServerSession.mockResolvedValue(null);

      const response = await putFeedRating(
        putRequest("/api/feeds/whatever/rating", { rating: 1 }),
        itemParams("whatever"),
      );
      expect(response.status).toBe(401);
    });

    it("sets needsRescore", async () => {
      const { user, feed } = await createTestUserWithFeed();
      signInAs(user.id);

      const response = await putFeedRating(
        putRequest(`/api/feeds/${feed.id}/rating`, { rating: -1 }),
        itemParams(feed.id),
      );
      expect(response.status).toBe(200);

      const preference = await prisma.userPreference.findUnique({
        where: { userId: user.id },
      });
      expect(preference?.needsRescore).toBe(true);
    });
  });
});
