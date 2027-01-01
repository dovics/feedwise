import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { GET as getFeeds, POST as postFeed } from "@/app/api/feeds/route";
import { PATCH as patchFeed } from "@/app/api/feeds/[id]/route";
import { prisma } from "@/lib/prisma";
import {
  createTestFeed,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";
import { rssXml } from "../helpers/xml";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/feeds", () => {
  it("does not expose a feed rating", async () => {
    await resetDatabase();
    const { user } = await createTestUserWithFeed();
    vi.mocked(getServerSession).mockResolvedValue({
      user: { id: user.id, email: `${user.id}@example.com`, name: "T" },
      expires: new Date(Date.now() + 86_400_000).toISOString(),
    } as Awaited<ReturnType<typeof getServerSession>>);

    const response = await getFeeds();
    const body = await response.json();
    expect(response.status).toBe(200);
    // Precondition: otherwise the not.toHaveProperty checks below would pass
    // vacuously against `undefined`.
    expect(body.feeds).toHaveLength(1);
    expect(body.feeds[0]).not.toHaveProperty("rating");
    expect(body.feeds[0]).not.toHaveProperty("ratingUpdatedAt");
  });

  it("exposes the sync failure state so the list can flag a broken feed", async () => {
    await resetDatabase();
    const errorAt = new Date("2026-12-04T15:25:00Z");
    const attemptAt = new Date("2026-12-04T15:25:00Z");
    const successAt = new Date("2026-12-01T10:00:00Z");
    const detail = [
      { url: "https://broken.example.com/feed.xml", error: "HTTP 503", status: 503 },
      { url: "https://mirror.example.com/feed.xml", error: "timeout" },
    ];
    const { user } = await createTestUserWithFeed({
      url: "https://broken.example.com/feed.xml",
      fallbackUrls: ["https://mirror.example.com/feed.xml"],
      consecutiveFailures: 3,
      lastError: "getaddrinfo ENOTFOUND broken.example.com",
      lastErrorAt: errorAt,
      lastErrorDetail: detail,
      lastAttemptAt: attemptAt,
      lastFetchedAt: successAt,
      lastSuccessAt: successAt,
      lastSuccessUrl: "https://broken.example.com/feed.xml",
      nextFetchAt: new Date("2026-12-04T15:30:00Z"),
    });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));

    const response = await getFeeds();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.feeds).toHaveLength(1);
    expect(body.feeds[0]).toMatchObject({
      consecutiveFailures: 3,
      lastError: "getaddrinfo ENOTFOUND broken.example.com",
      lastErrorAt: "2026-12-04T15:25:00.000Z",
      lastErrorDetail: detail,
      lastAttemptAt: "2026-12-04T15:25:00.000Z",
      lastFetchedAt: "2026-12-01T10:00:00.000Z",
      lastSuccessAt: "2026-12-01T10:00:00.000Z",
      lastSuccessUrl: "https://broken.example.com/feed.xml",
      fallbackUrls: ["https://mirror.example.com/feed.xml"],
    });
    expect(body.feeds[0].nextFetchAt).toBe("2026-12-04T15:30:00.000Z");
  });

  it("omits server-side fields that are not part of the public feed shape", async () => {
    await resetDatabase();
    const { user } = await createTestUserWithFeed({ etag: '"v1"', lastModified: "now" });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));

    const response = await getFeeds();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.feeds).toHaveLength(1);
    expect(body.feeds[0]).not.toHaveProperty("etag");
    expect(body.feeds[0]).not.toHaveProperty("lastModified");
    expect(body.feeds[0]).not.toHaveProperty("userId");
  });
});

function sessionFor(userId: string) {
  return {
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>;
}

function patchRequest(body: unknown) {
  return new NextRequest("http://localhost/api/feeds/x", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "PATCH /api/feeds/[id] URL update",
  () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("updates the url, clears validators and failure state, keeps items", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed({
        etag: '"old"',
        lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
        consecutiveFailures: 3,
        lastError: "boom",
        nextFetchAt: new Date("2099-01-01T00:00:00Z"),
      });
      await prisma.item.create({
        data: { feedId: feed.id, title: "kept", guid: "guid-1" },
      });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, _init?: RequestInit) =>
          new Response(
            rssXml([
              {
                title: "kept",
                link: "https://new.example.com/a",
                guid: "guid-1",
              },
            ]),
            { status: 200, headers: { etag: '"new"' } },
          ),
      );
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(
        patchRequest({ url: "https://new.example.com/feed.xml" }),
        { params: Promise.resolve({ id: feed.id }) },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.sync).toMatchObject({ status: "new", newItems: 0 });
      const sentHeaders = fetchMock.mock.calls[0][1]?.headers as Record<
        string,
        string
      >;
      expect(sentHeaders["If-None-Match"]).toBeUndefined();
      expect(sentHeaders["If-Modified-Since"]).toBeUndefined();
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.id).toBe(feed.id);
      expect(stored.url).toBe("https://new.example.com/feed.xml");
      expect(stored.etag).toBe('"new"');
      expect(stored.lastModified).toBeNull();
      expect(stored.consecutiveFailures).toBe(0);
      expect(stored.lastError).toBeNull();
      expect(stored.nextFetchAt?.getFullYear()).toBeLessThan(2099);
      expect(await prisma.item.count({ where: { feedId: feed.id } })).toBe(1);
    });

    it("keeps validators cleared when the new address answers 304", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed({
        etag: '"old"',
        lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
      });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(null, { status: 304 })),
      );

      const res = await patchFeed(
        patchRequest({ url: "https://new.example.com/feed.xml" }),
        { params: Promise.resolve({ id: feed.id }) },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.sync.status).toBe("not_modified");
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.etag).toBeNull();
      expect(stored.lastModified).toBeNull();
    });

    it("does not rewrite item read state when the url changes", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed({
        defaultReadStatus: false,
      });
      const readItem = await prisma.item.create({
        data: { feedId: feed.id, title: "already read", guid: "g-read", read: true },
      });
      const unreadItem = await prisma.item.create({
        data: { feedId: feed.id, title: "unread", guid: "g-unread", read: false },
      });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(rssXml([]), { status: 200 }),
        ),
      );

      const res = await patchFeed(
        patchRequest({
          url: "https://new.example.com/feed.xml",
          defaultReadStatus: false,
        }),
        { params: Promise.resolve({ id: feed.id }) },
      );

      expect(res.status).toBe(200);
      const readAfter = await prisma.item.findUniqueOrThrow({
        where: { id: readItem.id },
      });
      const unreadAfter = await prisma.item.findUniqueOrThrow({
        where: { id: unreadItem.id },
      });
      expect(readAfter.read).toBe(true);
      expect(unreadAfter.read).toBe(false);
    });

    it("does not sync or clear validators when the url is unchanged", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed({ etag: '"keep"' });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(
        patchRequest({ url: feed.url, tags: ["x"] }),
        { params: Promise.resolve({ id: feed.id }) },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.sync).toBeUndefined();
      expect(fetchMock).not.toHaveBeenCalled();
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.etag).toBe('"keep"');
      expect(stored.tags).toEqual(["x"]);
    });

    it("returns 409 and leaves the feed untouched when the url belongs to another feed", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed();
      const other = await createTestFeed(user.id, {
        url: "https://taken.example.com/rss",
      });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(patchRequest({ url: other.url }), {
        params: Promise.resolve({ id: feed.id }),
      });

      expect(res.status).toBe(409);
      expect(fetchMock).not.toHaveBeenCalled();
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.url).toBe(feed.url);
    });

    it("rejects a non-http(s) url", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed();
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(patchRequest({ url: "javascript:alert(1)" }), {
        params: Promise.resolve({ id: feed.id }),
      });

      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.url).toBe(feed.url);
    });

    it("keeps the new url and reports sync failure when the new address is unreachable", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed();
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response("nope", { status: 500 })),
      );

      const res = await patchFeed(
        patchRequest({ url: "https://broken.example.com/rss" }),
        { params: Promise.resolve({ id: feed.id }) },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.sync.status).toBe("error");
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.url).toBe("https://broken.example.com/rss");
      expect(stored.consecutiveFailures).toBe(1);
      expect(stored.lastError).toContain("500");
    });

    it("stores normalized fallback URLs and syncs when only the fallback list changes", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed({
        etag: '"keep"',
        lastModified: "Wed, 01 Jan 2026 00:00:00 GMT",
        consecutiveFailures: 3,
        lastError: "boom",
        nextFetchAt: new Date("2099-01-01T00:00:00Z"),
      });
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn(
        async () => new Response(rssXml([]), { status: 200 }),
      );
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(
        patchRequest({
          fallbackUrls: [
            " https://mirror.example.com/rss ",
            feed.url,
            "https://mirror.example.com/rss",
            "",
          ],
        }),
        { params: Promise.resolve({ id: feed.id }) },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.sync).toMatchObject({ status: "new", newItems: 0 });
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.fallbackUrls).toEqual(["https://mirror.example.com/rss"]);
      expect(stored.consecutiveFailures).toBe(0);
      expect(stored.lastError).toBeNull();
      // Primary did not change, so its validators stay.
      expect(stored.etag).toBe('"keep"');
      expect(stored.lastModified).toBe("Wed, 01 Jan 2026 00:00:00 GMT");
      expect(stored.nextFetchAt?.getFullYear()).toBeLessThan(2099);
    });

    it("rejects a non-http(s) fallback url without touching the feed", async () => {
      await resetDatabase();
      const { user, feed } = await createTestUserWithFeed();
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      const res = await patchFeed(
        patchRequest({ fallbackUrls: ["javascript:alert(1)"] }),
        { params: Promise.resolve({ id: feed.id }) },
      );

      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
      const stored = await prisma.feed.findUniqueOrThrow({
        where: { id: feed.id },
      });
      expect(stored.fallbackUrls).toEqual([]);
    });
  },
);

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/feeds", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function postRequest(body: unknown) {
    return new NextRequest("http://localhost/api/feeds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("creates the feed from the first working fallback and stores the list", async () => {
    await resetDatabase();
    const { user } = await createTestUserWithFeed();
    await prisma.feed.deleteMany({ where: { userId: user.id } });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    const xml = rssXml([
      { title: "From mirror", link: "https://example.com/m", guid: "m-1" },
    ]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://rsshub.356399.xyz/a") {
        return new Response("banned", { status: 403 });
      }
      return new Response(xml, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await postFeed(
      postRequest({
        url: "https://rsshub.356399.xyz/a",
        fallbackUrls: ["https://rsshub.example.com/a"],
      }),
    );
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.feed.url).toBe("https://rsshub.356399.xyz/a");
    expect(body.feed.fallbackUrls).toEqual(["https://rsshub.example.com/a"]);
    expect(body.feed.items).toHaveLength(1);
    expect(body.feed.items[0].title).toBe("From mirror");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects a non-http(s) fallback url", async () => {
    await resetDatabase();
    const { user } = await createTestUserWithFeed();
    await prisma.feed.deleteMany({ where: { userId: user.id } });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const res = await postFeed(
      postRequest({
        url: "https://example.com/rss",
        fallbackUrls: ["ftp://example.com/rss"],
      }),
    );

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
