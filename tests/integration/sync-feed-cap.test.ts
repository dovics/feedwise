import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { syncFeed } from "@/lib/sync/sync-feed";
import {
  createTestFeed,
  createTestUser,
  resetDatabase,
} from "../helpers/db";
import { rssXml } from "../helpers/xml";

function rssResponse(xml: string) {
  return new Response(xml, { status: 200 });
}

function stubFetch(handler: () => Promise<Response>) {
  const mock = vi.fn(handler);
  vi.stubGlobal("fetch", mock);
  return mock;
}

/** Seeds `count` backlog items with ascending `pubDate` on `feedId`. */
async function seedBacklog(feedId: string, count: number) {
  const rows = Array.from({ length: count }, (_, index) => ({
    feedId,
    title: `Backlog ${index}`,
    link: `https://example.com/backlog/${index}`,
    guid: `backlog-${index}`,
    // Oldest first, one hour apart.
    pubDate: new Date(Date.UTC(2025, 0, 1, index)),
    contentHash: `hash-${index}`,
  }));
  await prisma.item.createMany({ data: rows });
}

describe("per-feed item cap", () => {
  it("defaults to 300 items per feed", () => {
    expect(DEFAULT_SYNC_CONFIG.maxItemsPerFeed).toBe(300);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("syncFeed item cap", () => {
  let userId: string;
  let feedId: string;

  beforeEach(async () => {
    await resetDatabase();
    const user = await createTestUser();
    userId = user.id;
    feedId = (await createTestFeed(userId, { url: "https://example.com/feed.xml" })).id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function feedWithOneNewItem() {
    return rssXml([
      {
        title: "Brand new",
        link: "https://example.com/new",
        guid: "new-item",
        pubDate: "Mon, 12 Jan 2026 00:00:00 GMT",
      },
    ]);
  }

  it("keeps exactly 300 rows when the 301st is inserted (the default cap)", async () => {
    await seedBacklog(feedId, 300);
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    const result = await syncFeed(feedId, {
      now: new Date("2026-01-13T00:00:00Z"),
      config: DEFAULT_SYNC_CONFIG,
    });

    expect(result.newItems).toBe(1);
    const items = await prisma.item.findMany({
      where: { feedId },
      orderBy: { pubDate: "asc" },
      select: { title: true },
    });
    expect(items).toHaveLength(300);
    // Backlog 0 (the oldest) is gone; the new item is kept.
    expect(items[0].title).toBe("Backlog 1");
    expect(items[items.length - 1].title).toBe("Brand new");
  });

  it("deletes the oldest item when inserting past the cap", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 3 };
    await seedBacklog(feedId, 3);
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    const result = await syncFeed(feedId, {
      now: new Date("2026-01-13T00:00:00Z"),
      config,
    });

    expect(result.newItems).toBe(1);
    const titles = (
      await prisma.item.findMany({ where: { feedId }, orderBy: { pubDate: "asc" } })
    ).map((item) => item.title);
    // Cap 3 with one insert: the oldest (Backlog 0) is evicted.
    expect(titles).toEqual(["Backlog 1", "Backlog 2", "Brand new"]);
  });

  it("falls back to createdAt for items without a pubDate", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 2 };
    await prisma.item.createMany({
      data: [
        {
          feedId,
          title: "No date, oldest insert",
          link: "https://example.com/undated-old",
          guid: "undated-old",
          createdAt: new Date("2025-06-01T00:00:00Z"),
        },
        {
          feedId,
          title: "Dated later",
          link: "https://example.com/dated",
          guid: "dated",
          pubDate: new Date("2025-06-02T00:00:00Z"),
        },
      ],
    });
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    const titles = (await prisma.item.findMany({ where: { feedId } })).map(
      (item) => item.title,
    );
    expect(titles).not.toContain("No date, oldest insert");
    expect(titles).toContain("Dated later");
    expect(titles).toContain("Brand new");
  });

  it("does not trim when the feed stays at or under the cap", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 5 };
    await seedBacklog(feedId, 2);
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    expect(await prisma.item.count({ where: { feedId } })).toBe(3);
  });

  it("keeps a bookmarked item even when it is the oldest row over the cap", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 2 };
    await seedBacklog(feedId, 3);
    // The oldest row is saved for later; the cap would otherwise evict it.
    await prisma.item.updateMany({
      where: { feedId, title: "Backlog 0" },
      data: { bookmarked: true, bookmarkedAt: new Date() },
    });
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    const titles = (
      await prisma.item.findMany({ where: { feedId }, orderBy: { pubDate: "asc" } })
    ).map((item) => item.title);
    // The cap counts only the two non-bookmarked survivors; the oldest of
    // those (Backlog 1) is evicted, while the bookmarked Backlog 0 stays even
    // though it is the oldest row overall.
    expect(titles).toEqual(["Backlog 0", "Backlog 2", "Brand new"]);
  });

  it("prunes an over-cap feed down to the cap even while inserting", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 2 };
    await seedBacklog(feedId, 4);
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    const items = await prisma.item.findMany({ where: { feedId }, orderBy: { pubDate: "asc" } });
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.title)).toEqual(["Backlog 3", "Brand new"]);
  });

  it("clears cache rows orphaned by the eviction", async () => {
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 1 };
    await prisma.item.create({
      data: {
        feedId,
        title: "About to be evicted",
        link: "https://example.com/evicted",
        guid: "evicted",
        pubDate: new Date("2025-01-01T00:00:00Z"),
        contentHash: "evicted-hash",
      },
    });
    await prisma.contentEmbedding.create({
      data: { hash: "evicted-hash", model: "m", embedding: [0.1, 0.2] },
    });
    await prisma.contentScore.create({
      data: { hash: "evicted-hash", model: "m", importance: 0.5 },
    });
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    expect(
      await prisma.contentEmbedding.findUnique({ where: { hash: "evicted-hash" } }),
    ).toBeNull();
    expect(
      await prisma.contentScore.findUnique({ where: { hash: "evicted-hash" } }),
    ).toBeNull();
  });

  it("keeps a cache row that another surviving item still references", async () => {
    // Cap 2: the incoming item and the newer duplicate survive; only the older
    // duplicate is evicted, so the shared cache row must stay.
    const config: SyncConfig = { ...DEFAULT_SYNC_CONFIG, maxItemsPerFeed: 2 };
    await prisma.item.createMany({
      data: [
        {
          feedId,
          title: "Evicted duplicate",
          link: "https://example.com/dup-a",
          guid: "dup-a",
          pubDate: new Date("2025-01-01T00:00:00Z"),
          contentHash: "shared-hash",
        },
        {
          feedId,
          title: "Surviving duplicate",
          link: "https://example.com/dup-b",
          guid: "dup-b",
          pubDate: new Date("2025-06-01T00:00:00Z"),
          contentHash: "shared-hash",
        },
      ],
    });
    await prisma.contentEmbedding.create({
      data: { hash: "shared-hash", model: "m", embedding: [0.1] },
    });
    stubFetch(async () => rssResponse(feedWithOneNewItem()));

    await syncFeed(feedId, { now: new Date("2026-01-13T00:00:00Z"), config });

    expect(
      await prisma.contentEmbedding.findUnique({ where: { hash: "shared-hash" } }),
    ).not.toBeNull();
  });
});
