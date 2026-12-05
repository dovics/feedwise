import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { DEFAULT_SYNC_CONFIG, getSyncConfig, resetSyncConfigCache, type SyncConfig } from "@/lib/sync/config";
import { processContentQueue } from "@/lib/sync/content-queue";
import {
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  contentFetchEnabled: true,
  contentFetchMaxItemsPerCycle: 100,
};

/** A page Readability will accept as an article. */
function articlePage(title = "Fetched article") {
  return `<!doctype html><html><head><title>${title}</title></head><body>
    <nav><a href="/">home</a></nav>
    <article><h1>${title}</h1>
      <p>${"This paragraph carries enough text for Readability to treat the page as an article. ".repeat(6)}</p>
      <p><img src="/img/a.png" alt="a"></p>
      <ul><li>one</li><li>two</li></ul>
    </article>
  </body></html>`;
}

function htmlResponse(body: string, url = "https://example.com/post") {
  const response = new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

async function createItem(
  feedId: string,
  overrides: Partial<{
    title: string;
    link: string | null;
    description: string | null;
    contentStatus: "PENDING" | "DONE" | "SKIPPED" | "FAILED";
    contentAttempts: number;
    createdAt: Date;
  }> = {},
) {
  const title = overrides.title ?? `Item ${Math.random()}`;
  const description = overrides.description ?? "feed description";
  return prisma.item.create({
    data: {
      feedId,
      title,
      link: "link" in overrides ? overrides.link : "https://example.com/post",
      description,
      // The cross-user cache key: must survive content fetching untouched.
      contentHash: hashContent(title, description),
      contentStatus: overrides.contentStatus ?? "PENDING",
      contentAttempts: overrides.contentAttempts ?? 0,
      ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
    },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("processContentQueue", () => {
  let feedId: string;
  let userId: string;

  beforeEach(async () => {
    await resetDatabase();
    const { user, feed } = await createTestUserWithFeed();
    userId = user.id;
    feedId = feed.id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stores the sanitized article body and marks the item DONE", async () => {
    const item = await createItem(feedId);
    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    const result = await processContentQueue(config, { fetchImpl });

    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentStatus).toBe("DONE");
    // Readability strips the page's own <h1> (it becomes the reader header),
    // so assert on the body text and structure instead.
    expect(after.content).toContain("This paragraph carries enough text");
    expect(after.content).toContain("<ul>");
    expect(after.content).toContain('src="https://example.com/img/a.png"');
    // Description and hash are untouched: they back embeddings and AI scores.
    expect(after.description).toBe(item.description);
    expect(after.contentHash).toBe(item.contentHash);
    expect(after.contentFetchedAt).not.toBeNull();
  });

  it("keeps the description column intact even though the body is stored separately", async () => {
    const item = await createItem(feedId, { description: "<p>short feed teaser</p>" });

    await processContentQueue(config, {
      fetchImpl: vi.fn(async () => htmlResponse(articlePage())),
    });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.description).toBe("<p>short feed teaser</p>");
  });

  it("skips items without a link without making a request", async () => {
    const item = await createItem(feedId, { link: null });
    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    const result = await processContentQueue(config, { fetchImpl });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    // No link means nothing to fetch; it stays out of the queue entirely.
    expect(after.contentStatus).toBe("PENDING");
  });

  it("skips blocklisted hosts without making a request", async () => {
    const telegram = await createItem(feedId, {
      link: "https://t.me/somechannel/12",
      title: "Telegram post",
    });
    const hn = await createItem(feedId, {
      link: "https://news.ycombinator.com/item?id=1",
      title: "HN thread",
    });
    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    const result = await processContentQueue(config, { fetchImpl });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.skipped).toBe(2);
    for (const id of [telegram.id, hn.id]) {
      const item = await prisma.item.findUniqueOrThrow({ where: { id } });
      expect(item.contentStatus).toBe("SKIPPED");
      expect(item.contentFetchedAt).toBeNull();
    }
  });

  it("uses the SystemConfig blocklist row via getSyncConfig", async () => {
    await prisma.systemConfig.upsert({
      where: { key: "CONTENT_FETCH_HOST_BLOCKLIST" },
      create: { key: "CONTENT_FETCH_HOST_BLOCKLIST", value: "example.org" },
      update: { value: "example.org" },
    });
    const blocked = await createItem(feedId, {
      link: "https://example.org/post/1",
      title: "blocked",
    });
    const allowed = await createItem(feedId, {
      link: "https://example.com/post/2",
      title: "allowed",
    });
    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    // The admin row must reach the queue through the real config loader, not
    // only when a caller injects the value.
    resetSyncConfigCache();
    const merged = await getSyncConfig({ force: true });
    const result = await processContentQueue(merged, { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.skipped).toBe(1);
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: blocked.id } })).contentStatus,
    ).toBe("SKIPPED");
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: allowed.id } })).contentStatus,
    ).toBe("DONE");
  });

  it("retries a failed fetch up to three attempts and then gives up", async () => {
    const item = await createItem(feedId);
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }));

    let result = await processContentQueue(config, { fetchImpl });
    expect(result).toEqual({ processed: 0, failed: 1, skipped: 0 });
    let after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentStatus).toBe("PENDING");
    expect(after.contentAttempts).toBe(1);
    expect(after.contentFetchedAt).toBeNull();

    await processContentQueue(config, { fetchImpl });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentAttempts).toBe(2);
    expect(after.contentStatus).toBe("PENDING");

    result = await processContentQueue(config, { fetchImpl });
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 1 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentAttempts).toBe(3);
    expect(after.contentStatus).toBe("SKIPPED");
  });

  it("treats a page with no usable article as a failure", async () => {
    const item = await createItem(feedId);

    const result = await processContentQueue(config, {
      fetchImpl: vi.fn(async () => htmlResponse("<html><body><p>hi</p></body></html>")),
    });

    expect(result.failed).toBe(1);
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentStatus).toBe("PENDING");
    expect(after.contentAttempts).toBe(1);
  });

  it("only pulls PENDING items with a link, oldest first, capped by the run limit", async () => {
    const oldest = await createItem(feedId, {
      link: "https://example.com/oldest",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const middle = await createItem(feedId, {
      link: "https://example.com/middle",
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });
    const newest = await createItem(feedId, {
      link: "https://example.com/newest",
      createdAt: new Date("2026-01-03T00:00:00Z"),
    });
    await createItem(feedId, { contentStatus: "DONE", link: "https://example.com/done" });

    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    await processContentQueue({ ...config, contentFetchMaxItemsPerCycle: 2 }, { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const statuses = await prisma.item.findMany({
      where: { id: { in: [oldest.id, middle.id, newest.id] } },
      select: { id: true, contentStatus: true },
    });
    const byId = new Map(statuses.map((row) => [row.id, row.contentStatus]));
    expect(byId.get(oldest.id)).toBe("DONE");
    expect(byId.get(middle.id)).toBe("DONE");
    expect(byId.get(newest.id)).toBe("PENDING");
  });

  it("fans out across a feed's items at the configured concurrency", async () => {
    for (let index = 0; index < 6; index += 1) {
      await createItem(feedId, { link: `https://example.com/post/${index}` });
    }

    let active = 0;
    let maxActive = 0;
    const fetchImpl = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return htmlResponse(articlePage());
    });

    const result = await processContentQueue(config, { fetchImpl });

    expect(result.processed).toBe(6);
    expect(maxActive).toBeLessThanOrEqual(3);
  });

  it("returns early without touching the queue when content fetching is disabled", async () => {
    const item = await createItem(feedId);
    const fetchImpl = vi.fn(async () => htmlResponse(articlePage()));

    const result = await processContentQueue(
      { ...config, contentFetchEnabled: false },
      { fetchImpl },
    );

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: item.id } })).contentStatus,
    ).toBe("PENDING");
  });

  it("does not rewrite contentFetchedAt on retry", async () => {
    const fetchedAt = new Date("2026-01-01T00:00:00Z");
    const item = await createItem(feedId, { contentStatus: "DONE" });
    await prisma.item.update({
      where: { id: item.id },
      data: { contentFetchedAt: fetchedAt },
    });

    await processContentQueue(config, {
      fetchImpl: vi.fn(async () => htmlResponse(articlePage())),
    });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.contentFetchedAt).toEqual(fetchedAt);
  });

  it("leaves other users' items alone unless they are pending", async () => {
    const other = await createTestUserWithFeed();
    const otherItem = await prisma.item.create({
      data: {
        feedId: other.feed.id,
        title: "other",
        link: "https://example.com/other",
        contentStatus: "SKIPPED",
      },
    });

    const result = await processContentQueue(config, {
      fetchImpl: vi.fn(async () => htmlResponse(articlePage())),
    });

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: otherItem.id } })).contentStatus,
    ).toBe("SKIPPED");
  });

  it("keeps a successful item DONE when a later fetch in the same run fails", async () => {
    const ok = await createItem(feedId, {
      link: "https://example.com/ok",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const bad = await createItem(feedId, {
      link: "https://example.com/bad",
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });

    const result = await processContentQueue(config, {
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/bad")) {
          return new Response("boom", { status: 500 });
        }
        return htmlResponse(articlePage());
      }),
    });

    expect(result).toEqual({ processed: 1, failed: 1, skipped: 0 });
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: ok.id } })).contentStatus,
    ).toBe("DONE");
    expect(
      (await prisma.item.findUniqueOrThrow({ where: { id: bad.id } })).contentStatus,
    ).toBe("PENDING");
  });

  it("does not refetch an item that another run already finished", async () => {
    const item = await createItem(feedId);
    // Simulate a concurrent run finishing between the queue's select and its
    // write: the guard must not stamp a second `contentFetchedAt` nor count it
    // as processed twice.
    const fetchImpl = vi.fn(async () => {
      await prisma.item.update({
        where: { id: item.id },
        data: { contentStatus: "DONE", content: "<p>other run</p>" },
      });
      return htmlResponse(articlePage());
    });

    await processContentQueue(config, { fetchImpl });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.content).toBe("<p>other run</p>");
  });
});
