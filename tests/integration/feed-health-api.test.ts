import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { POST as checkFeedRoute } from "@/app/api/feeds/[id]/check/route";
import { POST as refreshAll } from "@/app/api/feeds/refresh-all/route";
import { prisma } from "@/lib/prisma";
import {
  createTestFeed,
  createTestUser,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";
import { SAMPLE_RSS_XML } from "../helpers/xml";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

function sessionFor(userId: string) {
  return {
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>;
}

function checkRequest() {
  return new NextRequest("http://localhost/api/feeds/x/check", { method: "POST" });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/feeds/[id]/check", () => {
  beforeEach(async () => {
    await resetDatabase();
    vi.mocked(getServerSession).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports each candidate in order without writing to the database", async () => {
    const previousErrorAt = new Date("2026-01-01T00:00:00Z");
    const previousSuccessAt = new Date("2025-12-31T00:00:00Z");
    const { user, feed } = await createTestUserWithFeed({
      url: "https://primary.example.com/feed.xml",
      fallbackUrls: [
        "https://mirror1.example.com/feed.xml",
        "https://mirror2.example.com/feed.xml",
      ],
      consecutiveFailures: 4,
      lastError: "old error",
      lastErrorAt: previousErrorAt,
      lastAttemptAt: previousErrorAt,
      lastFetchedAt: previousSuccessAt,
      lastSuccessAt: previousSuccessAt,
      lastSuccessUrl: "https://primary.example.com/feed.xml",
      nextFetchAt: new Date("2099-01-01T00:00:00Z"),
    });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "https://primary.example.com/feed.xml") {
          return new Response("blocked", { status: 403 });
        }
        if (url === "https://mirror1.example.com/feed.xml") {
          return new Response("not xml", { status: 200 });
        }
        return new Response(SAMPLE_RSS_XML, { status: 200 });
      }),
    );

    const response = await checkFeedRoute(checkRequest(), {
      params: Promise.resolve({ id: feed.id }),
    });
    const body = (await response.json()) as {
      results: Array<{
        url: string;
        ok: boolean;
        status?: number;
        error?: string;
        durationMs: number;
        itemCount?: number;
      }>;
    };

    expect(response.status).toBe(200);
    expect(body.results.map((r) => r.url)).toEqual([
      "https://primary.example.com/feed.xml",
      "https://mirror1.example.com/feed.xml",
      "https://mirror2.example.com/feed.xml",
    ]);
    expect(body.results[0]).toMatchObject({ ok: false, status: 403 });
    expect(body.results[0].error).toContain("403");
    expect(body.results[0].durationMs).toBeGreaterThanOrEqual(0);
    // A 200 that fails to parse is reported as a parse error, not a success.
    expect(body.results[1]).toMatchObject({ ok: false });
    expect(body.results[1].error).toBeTruthy();
    expect(body.results[2]).toMatchObject({ ok: true, status: 200, itemCount: 1 });

    // Nothing was persisted: no items, no health change, no backoff advance.
    expect(await prisma.item.count({ where: { feedId: feed.id } })).toBe(0);
    const after = await prisma.feed.findUniqueOrThrow({ where: { id: feed.id } });
    expect(after.consecutiveFailures).toBe(4);
    expect(after.lastError).toBe("old error");
    expect(after.lastErrorAt).toEqual(previousErrorAt);
    expect(after.lastAttemptAt).toEqual(previousErrorAt);
    expect(after.lastSuccessAt).toEqual(previousSuccessAt);
    expect(after.lastSuccessUrl).toBe("https://primary.example.com/feed.xml");
    expect(after.nextFetchAt).toEqual(new Date("2099-01-01T00:00:00Z"));
    expect(after.etag).toBeNull();
  });

  it("still probes the remaining candidates after a success", async () => {
    const { user, feed } = await createTestUserWithFeed({
      url: "https://primary.example.com/feed.xml",
      fallbackUrls: ["https://mirror.example.com/feed.xml"],
    });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === feed.url
          ? new Response(SAMPLE_RSS_XML, { status: 200 })
          : new Response("gone", { status: 410 }),
      ),
    );

    const response = await checkFeedRoute(checkRequest(), {
      params: Promise.resolve({ id: feed.id }),
    });
    const body = (await response.json()) as { results: Array<{ ok: boolean; status?: number }> };

    expect(response.status).toBe(200);
    expect(body.results).toHaveLength(2);
    expect(body.results[0]).toMatchObject({ ok: true, status: 200 });
    expect(body.results[1]).toMatchObject({ ok: false, status: 410 });
  });

  it("requires authentication", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const response = await checkFeedRoute(checkRequest(), {
      params: Promise.resolve({ id: "whatever" }),
    });
    expect(response.status).toBe(401);
  });

  it("refuses to check another user's feed", async () => {
    const owner = await createTestUser();
    const other = await createTestUser();
    const feed = await createTestFeed(owner.id);
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(other.id));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await checkFeedRoute(checkRequest(), {
      params: Promise.resolve({ id: feed.id }),
    });

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/feeds/refresh-all", () => {
  beforeEach(async () => {
    await resetDatabase();
    vi.mocked(getServerSession).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns a per-feed result naming the feeds that failed", async () => {
    const { user } = await createTestUserWithFeed({
      title: "Healthy",
      url: "https://healthy.example.com/feed.xml",
    });
    const broken = await createTestFeed(user.id, {
      title: "Broken",
      url: "https://broken.example.com/feed.xml",
    });
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input) === broken.url
          ? new Response("down", { status: 503 })
          : new Response(SAMPLE_RSS_XML, { status: 200 }),
      ),
    );

    const response = await refreshAll();
    const body = (await response.json()) as {
      refreshedCount: number;
      results: Array<{
        feedId: string;
        title: string | null;
        ok: boolean;
        status: string;
        error?: string;
      }>;
    };

    expect(response.status).toBe(200);
    expect(body.refreshedCount).toBe(1);
    expect(body.results).toHaveLength(2);
    const failed = body.results.find((r) => r.feedId === broken.id);
    expect(failed).toMatchObject({ ok: false, status: "error", title: "Broken" });
    expect(failed?.error).toContain("503");
    const ok = body.results.find((r) => r.feedId !== broken.id);
    expect(ok).toMatchObject({ ok: true, title: "Healthy" });
  });
});
