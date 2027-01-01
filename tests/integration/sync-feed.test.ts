import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { fetchFeed } from "@/lib/sync/fetch-feed";
import { mapWithConcurrency } from "@/lib/sync/map-concurrency";
import { syncFeed } from "@/lib/sync/sync-feed";
import {
  markNeedsRescore,
  markNeedsRescoreMany,
} from "@/lib/scoring/dirty";
import { hashContent } from "@/lib/scoring/content";
import {
  createTestFeed,
  createTestUser,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";
import { SAMPLE_RSS_XML, rssXml } from "../helpers/xml";

const intervalMs = 10 * 60 * 1000;

function stubFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  const mock = vi.fn(handler);
  vi.stubGlobal("fetch", mock);
  return mock;
}

function rssResponse(xml: string, headers: Record<string, string> = {}) {
  return new Response(xml, { status: 200, headers });
}

describe("fetchFeed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the body and validators for a 200 response", async () => {
    const mock = stubFetch(
      async () =>
        new Response("<rss></rss>", {
          status: 200,
          headers: {
            etag: '"v1"',
            "last-modified": "Wed, 01 Jan 2026 00:00:00 GMT",
          },
        }),
    );

    const result = await fetchFeed("https://example.com/feed.xml", {
      etag: '"v0"',
      lastModified: "Tue, 31 Dec 2025 00:00:00 GMT",
    });

    expect(result).toEqual({
      status: 200,
      xml: "<rss></rss>",
      etag: '"v1"',
      lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
    });

    const init = mock.mock.calls[0][1];
    const headers = init?.headers as Record<string, string>;
    expect(headers["If-None-Match"]).toBe('"v0"');
    expect(headers["If-Modified-Since"]).toBe("Tue, 31 Dec 2025 00:00:00 GMT");
    expect(init?.redirect).toBe("follow");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns only the status for a 304 response", async () => {
    stubFetch(async () => new Response(null, { status: 304 }));

    await expect(
      fetchFeed("https://example.com/feed.xml", { etag: '"v1"' }),
    ).resolves.toEqual({ status: 304 });
  });

  it("throws for non-success responses", async () => {
    stubFetch(async () => new Response("nope", { status: 500 }));

    await expect(fetchFeed("https://example.com/feed.xml", {})).rejects.toThrow(
      /500/,
    );
  });
});

describe("mapWithConcurrency", () => {
  it("maps in order without exceeding the limit", async () => {
    let active = 0;
    let maxActive = 0;

    const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return n * 2;
    });

    expect(results).toEqual([2, 4, 6, 8, 10]);
    expect(maxActive).toBe(2);
  });

  it("handles empty input and clamps non-positive limits", async () => {
    const fn = vi.fn(async (n: number) => n);
    await expect(mapWithConcurrency([], 3, fn)).resolves.toEqual([]);
    expect(fn).not.toHaveBeenCalled();

    await expect(mapWithConcurrency([1, 2], 0, fn)).resolves.toEqual([1, 2]);
  });

  it("propagates the first rejection", async () => {
    await expect(
      mapWithConcurrency([1, 2, 3], 2, async (n) => {
        if (n === 2) {
          throw new Error("boom");
        }
        return n;
      }),
    ).rejects.toThrow("boom");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("syncFeed", () => {
  let userId: string;
  let feed: Awaited<ReturnType<typeof createTestFeed>>;

  beforeEach(async () => {
    await resetDatabase();
    const user = await createTestUser();
    userId = user.id;
    feed = await createTestFeed(userId, {
      url: "https://example.com/feed.xml",
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("inserts new items and updates etag", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    stubFetch(async () =>
      rssResponse(SAMPLE_RSS_XML, {
        etag: '"v1"',
        "last-modified": "Wed, 01 Jan 2026 00:00:00 GMT",
      }),
    );

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("new");
    expect(result.newItems).toBe(1);
    expect(result.userIds).toEqual([userId]);

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.etag).toBe('"v1"');
    expect(feedAfter.lastModified).toBe("Wed, 01 Jan 2026 00:00:00 GMT");
    expect(feedAfter.lastFetchedAt).toEqual(now);
    expect(feedAfter.lastSuccessAt).toEqual(now);
    expect(feedAfter.nextFetchAt).not.toBeNull();
    expect(feedAfter.nextFetchAt).toEqual(new Date(now.getTime() + intervalMs));
    expect(feedAfter.consecutiveFailures).toBe(0);
    expect(feedAfter.lastError).toBeNull();

    const items = await prisma.item.findMany({ where: { feedId: feed.id } });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: "Hello Feedwise",
      link: "https://example.com/articles/1",
      guid: "guid-1",
      description: "First article body",
      contentHash: hashContent("Hello Feedwise", "First article body"),
      embeddingStatus: "PENDING",
      aiScoreStatus: "PENDING",
      priorityScore: 0.575,
      read: false,
    });
    expect(items[0].pubDate).toEqual(new Date("Wed, 01 Jan 2026 00:00:00 GMT"));

    // No preference row should be created just because the user never rated.
    expect(
      await prisma.userPreference.findUnique({ where: { userId } }),
    ).toBeNull();
  });

  it("sends stored validators on the next fetch", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        etag: '"v1"',
        lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
      },
    });
    const mock = stubFetch(async () => rssResponse(SAMPLE_RSS_XML));

    await syncFeed(feed.id, { now: new Date("2026-01-02T00:00:00Z") });

    const headers = mock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["If-None-Match"]).toBe('"v1"');
    expect(headers["If-Modified-Since"]).toBe(
      "Wed, 01 Jan 2026 00:00:00 GMT",
    );
  });

  it("treats 304 as a successful fetch: updates success timestamps and recovery", async () => {
    const previousErrorAt = new Date("2025-12-31T23:00:00Z");
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        etag: '"v1"',
        consecutiveFailures: 2,
        lastError: "previous failure",
        lastErrorAt: previousErrorAt,
        lastErrorDetail: [
          { url: feed.url, error: "previous failure", status: 503 },
        ],
      },
    });
    stubFetch(async () => new Response(null, { status: 304 }));
    const now = new Date("2026-01-02T00:00:00Z");

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("not_modified");
    expect(result.newItems).toBe(0);
    expect(result.userIds).toEqual([]);

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.lastFetchedAt).toEqual(now);
    expect(feedAfter.lastAttemptAt).toEqual(now);
    expect(feedAfter.lastSuccessAt).toEqual(now);
    expect(feedAfter.lastSuccessUrl).toBe(feed.url);
    expect(feedAfter.nextFetchAt).toEqual(new Date(now.getTime() + intervalMs));
    expect(feedAfter.consecutiveFailures).toBe(0);
    expect(feedAfter.lastError).toBeNull();
    expect(feedAfter.lastErrorDetail).toBeNull();
    // The last failure time is kept after recovery.
    expect(feedAfter.lastErrorAt).toEqual(previousErrorAt);
    expect(
      await prisma.item.count({ where: { feedId: feed.id } }),
    ).toBe(0);
  });

  it("records the attempt/success/error timestamps and success url on a 200", async () => {
    const previousErrorAt = new Date("2025-12-31T23:00:00Z");
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        consecutiveFailures: 1,
        lastError: "timeout",
        lastErrorAt: previousErrorAt,
        lastErrorDetail: [{ url: feed.url, error: "timeout" }],
      },
    });
    stubFetch(async () => rssResponse(SAMPLE_RSS_XML));
    const now = new Date("2026-01-02T00:00:00Z");

    await syncFeed(feed.id, { now });

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.lastAttemptAt).toEqual(now);
    expect(feedAfter.lastSuccessAt).toEqual(now);
    expect(feedAfter.lastFetchedAt).toEqual(now);
    expect(feedAfter.lastSuccessUrl).toBe(feed.url);
    expect(feedAfter.lastError).toBeNull();
    expect(feedAfter.lastErrorDetail).toBeNull();
    expect(feedAfter.lastErrorAt).toEqual(previousErrorAt);
  });

  it("stores the fallback url used by a successful fetch", async () => {
    const mirror = "https://mirror.example.com/feed.xml";
    await prisma.feed.update({
      where: { id: feed.id },
      data: { fallbackUrls: [mirror] },
    });
    stubFetch(async (input) =>
      String(input) === feed.url
        ? new Response("blocked", { status: 403 })
        : rssResponse(SAMPLE_RSS_XML),
    );
    const now = new Date("2026-01-02T00:00:00Z");

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("new");
    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.lastSuccessUrl).toBe(mirror);
    expect(feedAfter.lastSuccessAt).toEqual(now);
  });

  it("keeps the item count when the same guid is fetched twice", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    stubFetch(async () => rssResponse(SAMPLE_RSS_XML));

    const first = await syncFeed(feed.id, { now });
    const second = await syncFeed(feed.id, { now });

    expect(first.newItems).toBe(1);
    expect(second.newItems).toBe(0);
    expect(second.status).toBe("new");
    expect(await prisma.item.count({ where: { feedId: feed.id } })).toBe(1);
  });

  it("dedups by link even when the guid changes", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    stubFetch(async () =>
      rssResponse(
        rssXml([
          {
            title: "Same link",
            link: "https://example.com/shared",
            guid: "first-guid",
          },
        ]),
      ),
    );
    await syncFeed(feed.id, { now });

    stubFetch(async () =>
      rssResponse(
        rssXml([
          {
            title: "Same link",
            link: "https://example.com/shared",
            guid: "second-guid",
          },
        ]),
      ),
    );
    const second = await syncFeed(feed.id, { now });

    expect(second.newItems).toBe(0);
    expect(await prisma.item.count({ where: { feedId: feed.id } })).toBe(1);
  });

  it("falls back to a hash guid when guid and link are missing", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    const xml = rssXml([
      {
        title: "No identifiers",
        description: "Body",
        pubDate: "Thu, 01 Jan 2026 12:00:00 GMT",
      },
    ]);
    stubFetch(async () => rssResponse(xml));

    const first = await syncFeed(feed.id, { now });
    const second = await syncFeed(feed.id, { now });

    expect(first.newItems).toBe(1);
    expect(second.newItems).toBe(0);

    const items = await prisma.item.findMany({ where: { feedId: feed.id } });
    expect(items).toHaveLength(1);
    expect(items[0].guid).toMatch(/^hash:/);
    expect(items[0].link).toBeNull();
  });

  it("skips empty titles and title-filter matches", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: { titleFilter: "spam" },
    });
    stubFetch(async () =>
      rssResponse(
        rssXml([
          { title: "Good news", link: "https://example.com/good" },
          { title: "SPAM offer", link: "https://example.com/spam" },
          { link: "https://example.com/untitled" },
        ]),
      ),
    );

    const result = await syncFeed(feed.id, {
      now: new Date("2026-01-02T00:00:00Z"),
    });

    expect(result.newItems).toBe(1);
    const items = await prisma.item.findMany({ where: { feedId: feed.id } });
    expect(items.map((item) => item.title)).toEqual(["Good news"]);
  });

  it("ignores an invalid title filter regex", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: { titleFilter: "(" },
    });
    stubFetch(async () =>
      rssResponse(
        rssXml([
          { title: "One", link: "https://example.com/one" },
          { title: "Two", link: "https://example.com/two" },
        ]),
      ),
    );

    const result = await syncFeed(feed.id, {
      now: new Date("2026-01-02T00:00:00Z"),
    });

    expect(result.newItems).toBe(2);
  });

  it("backs off on parse failure and records attempt/error timestamps", async () => {
    stubFetch(async () => new Response("<rss><channel><item>", { status: 200 }));
    const now = new Date("2026-01-02T00:00:00Z");

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("error");
    expect(result.newItems).toBe(0);
    expect(result.error).toBeTruthy();

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.consecutiveFailures).toBe(1);
    expect(feedAfter.lastError).toBeTruthy();
    expect(feedAfter.lastErrorAt).toEqual(now);
    expect(feedAfter.lastAttemptAt).toEqual(now);
    expect(feedAfter.nextFetchAt).toEqual(
      new Date(now.getTime() + 5 * 60 * 1000),
    );
    expect(feedAfter.lastFetchedAt).toBeNull();
    expect(feedAfter.lastSuccessAt).toBeNull();
    expect(feedAfter.lastSuccessUrl).toBeNull();
    // A parse failure has no HTTP status.
    expect(feedAfter.lastErrorDetail).toEqual([
      { url: feed.url, error: expect.any(String) },
    ]);
    expect(
      (feedAfter.lastErrorDetail as Array<{ status?: number }>)[0].status,
    ).toBeUndefined();
  });

  it("keeps the last success timestamp and url when a later attempt fails", async () => {
    const lastSuccessAt = new Date("2026-01-01T00:00:00Z");
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        lastSuccessAt,
        lastFetchedAt: lastSuccessAt,
        lastSuccessUrl: feed.url,
      },
    });
    stubFetch(async () => new Response("down", { status: 503 }));
    const now = new Date("2026-01-02T00:00:00Z");

    await syncFeed(feed.id, { now });

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.lastAttemptAt).toEqual(now);
    expect(feedAfter.lastErrorAt).toEqual(now);
    expect(feedAfter.lastSuccessAt).toEqual(lastSuccessAt);
    expect(feedAfter.lastFetchedAt).toEqual(lastSuccessAt);
    expect(feedAfter.lastSuccessUrl).toBe(feed.url);
  });

  it("grows the backoff exponentially and caps at six hours", async () => {
    const now = new Date("2026-01-02T00:00:00Z");
    await prisma.feed.update({
      where: { id: feed.id },
      data: { consecutiveFailures: 2 },
    });
    stubFetch(async () => new Response("<rss><channel><item>", { status: 200 }));

    await syncFeed(feed.id, { now });

    let feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.consecutiveFailures).toBe(3);
    expect(feedAfter.nextFetchAt).toEqual(
      new Date(now.getTime() + 20 * 60 * 1000),
    );

    await prisma.feed.update({
      where: { id: feed.id },
      data: { consecutiveFailures: 10 },
    });
    await syncFeed(feed.id, { now });

    feedAfter = await prisma.feed.findUniqueOrThrow({ where: { id: feed.id } });
    expect(feedAfter.consecutiveFailures).toBe(11);
    expect(feedAfter.nextFetchAt).toEqual(
      new Date(now.getTime() + 6 * 60 * 60 * 1000),
    );
  });

  it("marks an existing preference for rescore when items are added", async () => {
    await prisma.userPreference.create({
      data: { userId, needsRescore: false },
    });
    stubFetch(async () => rssResponse(SAMPLE_RSS_XML));

    await syncFeed(feed.id, { now: new Date("2026-01-02T00:00:00Z") });

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId },
    });
    expect(preference.needsRescore).toBe(true);
    expect(preference.rescoreRequestedAt).not.toBeNull();
  });

  it("falls through to a fallback URL when the primary fails", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        fallbackUrls: [
          "https://mirror1.example.com/feed.xml",
          "https://mirror2.example.com/feed.xml",
        ],
      },
    });
    const requested: string[] = [];
    stubFetch(async (input) => {
      const url = String(input);
      requested.push(url);
      if (url === feed.url) {
        return new Response("blocked", { status: 403 });
      }
      if (url === "https://mirror1.example.com/feed.xml") {
        return new Response("not xml", { status: 200 });
      }
      return rssResponse(SAMPLE_RSS_XML, { etag: '"mirror2"' });
    });
    const now = new Date("2026-01-02T00:00:00Z");

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("new");
    expect(result.newItems).toBe(1);
    expect(requested).toEqual([
      feed.url,
      "https://mirror1.example.com/feed.xml",
      "https://mirror2.example.com/feed.xml",
    ]);
    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.consecutiveFailures).toBe(0);
    expect(feedAfter.lastError).toBeNull();
    // The mirror's validators must not be stored as the primary's.
    expect(feedAfter.etag).toBeNull();
  });

  it("does not send stored validators to a fallback URL", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        etag: '"primary-v1"',
        lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
        fallbackUrls: ["https://mirror.example.com/feed.xml"],
      },
    });
    const mock = stubFetch(async (input) =>
      String(input) === feed.url
        ? new Response("blocked", { status: 403 })
        : rssResponse(SAMPLE_RSS_XML),
    );

    const result = await syncFeed(feed.id, { now: new Date("2026-01-02T00:00:00Z") });

    expect(result.status).toBe("new");
    const mirrorHeaders = mock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(mirrorHeaders["If-None-Match"]).toBeUndefined();
    expect(mirrorHeaders["If-Modified-Since"]).toBeUndefined();
    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.etag).toBe('"primary-v1"');
    expect(feedAfter.lastModified).toBe("Wed, 01 Jan 2026 00:00:00 GMT");
  });

  it("does not request fallbacks when the primary answers 304", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        etag: '"v1"',
        fallbackUrls: ["https://mirror.example.com/feed.xml"],
      },
    });
    const mock = stubFetch(async () => new Response(null, { status: 304 }));

    const result = await syncFeed(feed.id, { now: new Date("2026-01-02T00:00:00Z") });

    expect(result.status).toBe("not_modified");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("records a combined error and backs off only after every candidate fails", async () => {
    await prisma.feed.update({
      where: { id: feed.id },
      data: { fallbackUrls: ["https://mirror.example.com/feed.xml"] },
    });
    stubFetch(async (input) =>
      new Response(`down ${String(input)}`, { status: 502 }),
    );
    const now = new Date("2026-01-02T00:00:00Z");

    const result = await syncFeed(feed.id, { now });

    expect(result.status).toBe("error");
    expect(result.error).toContain(feed.url);
    expect(result.error).toContain("https://mirror.example.com/feed.xml");
    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    expect(feedAfter.consecutiveFailures).toBe(1);
    expect(feedAfter.lastError).toContain("502");
    expect(feedAfter.nextFetchAt).toEqual(
      new Date(now.getTime() + 5 * 60 * 1000),
    );
    // Per-candidate detail keeps every failed URL with its HTTP status.
    expect(feedAfter.lastErrorDetail).toEqual([
      {
        url: feed.url,
        error: expect.stringContaining("502"),
        status: 502,
      },
      {
        url: "https://mirror.example.com/feed.xml",
        error: expect.stringContaining("502"),
        status: 502,
      },
    ]);
    expect(feedAfter.lastErrorAt).toEqual(now);
    expect(feedAfter.lastAttemptAt).toEqual(now);
  });

  it("keeps lastErrorDetail untruncated even when lastError is capped", async () => {
    const longMirror = `https://mirror.example.com/${"a".repeat(180)}.xml`;
    const fallbacks = [
      longMirror,
      `https://mirror2.example.com/${"b".repeat(180)}.xml`,
      `https://mirror3.example.com/${"c".repeat(180)}.xml`,
      `https://mirror4.example.com/${"d".repeat(180)}.xml`,
      `https://mirror5.example.com/${"e".repeat(180)}.xml`,
      `https://mirror6.example.com/${"f".repeat(180)}.xml`,
    ];
    await prisma.feed.update({
      where: { id: feed.id },
      data: { fallbackUrls: fallbacks },
    });
    stubFetch(async () => new Response("down", { status: 500 }));
    const now = new Date("2026-01-02T00:00:00Z");

    await syncFeed(feed.id, { now });

    const feedAfter = await prisma.feed.findUniqueOrThrow({
      where: { id: feed.id },
    });
    // The summary string is capped...
    expect(feedAfter.lastError?.length).toBe(1000);
    // ...while the structured detail keeps every candidate at full length.
    const detail = feedAfter.lastErrorDetail as Array<{
      url: string;
      error: string;
      status?: number;
    }>;
    expect(detail).toHaveLength(7);
    expect(detail.map((entry) => entry.url)).toEqual([feed.url, ...fallbacks]);
    expect(detail[6]).toMatchObject({ url: fallbacks[5], status: 500 });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("dirty preference helpers", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("markNeedsRescore creates then updates a preference row", async () => {
    const user = await createTestUser();

    await markNeedsRescore(user.id);

    let preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.needsRescore).toBe(true);
    expect(preference.rescoreRequestedAt).not.toBeNull();

    await prisma.userPreference.update({
      where: { userId: user.id },
      data: { needsRescore: false },
    });
    await markNeedsRescore(user.id);

    preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.needsRescore).toBe(true);
  });

  it("markNeedsRescoreMany only updates existing rows", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const userWithoutPreference = await createTestUser();
    await prisma.userPreference.create({
      data: { userId: user.id, needsRescore: false },
    });

    await markNeedsRescoreMany([user.id, userWithoutPreference.id]);

    expect(
      (
        await prisma.userPreference.findUniqueOrThrow({
          where: { userId: user.id },
        })
      ).needsRescore,
    ).toBe(true);
    expect(
      await prisma.userPreference.findUnique({
        where: { userId: userWithoutPreference.id },
      }),
    ).toBeNull();

    // Silence unused-variable lint without dropping the seeded feed.
    expect(feed.userId).toBe(user.id);
  });

  it("ignores empty and duplicate input", async () => {
    const user = await createTestUser();
    await prisma.userPreference.create({
      data: { userId: user.id, needsRescore: false },
    });

    await markNeedsRescoreMany([]);
    await markNeedsRescoreMany([user.id, user.id]);

    expect(
      (
        await prisma.userPreference.findUniqueOrThrow({
          where: { userId: user.id },
        })
      ).needsRescore,
    ).toBe(true);
  });
});
