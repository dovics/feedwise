import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getItems } from "@/app/api/items/route";
import { GET as getItem } from "@/app/api/items/[id]/route";
import {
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

function itemsRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items${query}`);
}

function itemParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

interface SeedItem {
  title: string;
  priorityScore: number;
  pubDate: Date;
}

/** Seeds three items on `feedId` with distinct scores and dates. */
async function seedItems(feedId: string): Promise<Map<string, string>> {
  const rows: SeedItem[] = [
    { title: "High priority", priorityScore: 0.9, pubDate: new Date("2026-01-01") },
    { title: "Low priority", priorityScore: 0.2, pubDate: new Date("2026-01-02") },
    { title: "Mid priority", priorityScore: 0.5, pubDate: new Date("2026-01-03") },
  ];

  const ids = new Map<string, string>();
  for (const row of rows) {
    const item = await prisma.item.create({
      data: { title: row.title, feedId, priorityScore: row.priorityScore, pubDate: row.pubDate },
    });
    ids.set(row.title, item.id);
  }
  return ids;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("items API", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({ where: { key: "SCORING_ENABLED" } });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
  });

  afterEach(() => {
    resetSyncConfigCache();
  });

  it("orders by priority by default and includes the current user's rating", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const ids = await seedItems(feed.id);
    const other = await createTestUser();

    await prisma.itemRating.create({
      data: { userId: user.id, itemId: ids.get("High priority")!, value: 1 },
    });
    await prisma.itemRating.create({
      data: { userId: other.id, itemId: ids.get("Low priority")!, value: -1 },
    });
    signInAs(user.id);

    const response = await getItems(itemsRequest());
    expect(response.status).toBe(200);

    const body = (await response.json()) as { items: Record<string, unknown>[] };
    expect(body.items.map((item) => item.title)).toEqual([
      "High priority",
      "Mid priority",
      "Low priority",
    ]);

    const [high, mid, low] = body.items;
    expect(high.rating).toBe(1);
    expect(high.priorityScore).toBe(0.9);
    expect(mid.rating).toBeNull();
    // Only the current user's rating is exposed, so another user's -1 is hidden.
    expect(low.rating).toBeNull();
    for (const item of body.items) {
      expect(item).not.toHaveProperty("ratings");
    }
  });

  it("honors sort=time", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await seedItems(feed.id);
    signInAs(user.id);

    const response = await getItems(itemsRequest("?sort=time"));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { items: { title: string }[] };
    expect(body.items.map((item) => item.title)).toEqual([
      "Mid priority",
      "Low priority",
      "High priority",
    ]);
  });

  it("falls back to time order when SCORING_ENABLED=false", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await seedItems(feed.id);
    await prisma.systemConfig.create({
      data: { key: "SCORING_ENABLED", value: "false" },
    });
    resetSyncConfigCache();
    signInAs(user.id);

    const response = await getItems(itemsRequest("?sort=priority"));
    expect(response.status).toBe(200);

    const body = (await response.json()) as { items: { title: string }[] };
    expect(body.items.map((item) => item.title)).toEqual([
      "Mid priority",
      "Low priority",
      "High priority",
    ]);
  });

  it("returns the current user's rating from GET /api/items/[id]", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const ids = await seedItems(feed.id);
    const itemId = ids.get("High priority")!;
    await prisma.itemRating.create({
      data: { userId: user.id, itemId, value: -1 },
    });
    signInAs(user.id);

    const response = await getItem(itemsRequest(`/${itemId}`), itemParams(itemId));
    expect(response.status).toBe(200);

    const body = (await response.json()) as {
      item: Record<string, unknown>;
    };
    expect(body.item.rating).toBe(-1);
    expect(body.item).not.toHaveProperty("ratings");
    expect(body.item.feed).toEqual({ title: "Test Feed" });
  });
});
