import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { GET as getFeeds } from "@/app/api/feeds/route";
import { GET as getTagCounts } from "@/app/api/feeds/tag-counts/route";
import { PATCH as patchRead } from "@/app/api/items/[id]/read/route";
import { POST as markAllRead } from "@/app/api/items/mark-all-read/route";
import { prisma } from "@/lib/prisma";
import {
  createTestFeed,
  createTestUser,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

const mockedGetServerSession = vi.mocked(getServerSession);

/**
 * Prisma emits a `query` event per SQL statement. The client is configured to
 * emit them in `src/lib/prisma.ts`; collecting them here is how the
 * "constant number of queries" acceptance point is checked.
 */
const statements: string[] = [];
(
  prisma as unknown as {
    $on: (event: "query", cb: (event: { query: string }) => void) => void;
  }
).$on("query", (event) => statements.push(event.query));

function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

async function seedItem(feedId: string, read: boolean, title = "item") {
  return prisma.item.create({ data: { feedId, title, read } });
}

beforeEach(async () => {
  await resetDatabase();
  mockedGetServerSession.mockReset();
  statements.length = 0;
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/feeds unread counts", () => {
  it("keeps the total item count and adds the unread count per feed", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await seedItem(feed.id, false, "unread 1");
    await seedItem(feed.id, false, "unread 2");
    await seedItem(feed.id, true, "read 1");

    const allRead = await createTestFeed(user.id);
    await seedItem(allRead.id, true, "read 2");
    await seedItem(allRead.id, true, "read 3");

    const empty = await createTestFeed(user.id);

    signInAs(user.id);
    const response = await getFeeds();
    const body = await response.json();

    expect(response.status).toBe(200);
    const byId = new Map(
      (body.feeds as Array<{ id: string; unreadCount: number; _count: { items: number } }>).map(
        (row) => [row.id, row],
      ),
    );
    expect(byId.get(feed.id)).toMatchObject({ unreadCount: 2, _count: { items: 3 } });
    expect(byId.get(allRead.id)).toMatchObject({ unreadCount: 0, _count: { items: 2 } });
    expect(byId.get(empty.id)).toMatchObject({ unreadCount: 0, _count: { items: 0 } });
  });

  it("never counts another user's unread items", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await seedItem(feed.id, false, "mine");
    const stranger = await createTestUser();
    const strangerFeed = await createTestFeed(stranger.id);
    await seedItem(strangerFeed.id, false, "theirs");
    await seedItem(strangerFeed.id, false, "theirs too");

    signInAs(user.id);
    const body = await (await getFeeds()).json();

    expect(body.feeds).toHaveLength(1);
    expect(body.feeds[0]).toMatchObject({ id: feed.id, unreadCount: 1 });
  });

  it("uses a constant number of queries regardless of feed count", async () => {
    const { user } = await createTestUserWithFeed();
    signInAs(user.id);
    statements.length = 0;
    await getFeeds();
    const withOneFeed = statements.length;

    for (let index = 0; index < 6; index += 1) {
      await createTestFeed(user.id);
    }
    statements.length = 0;
    await getFeeds();

    expect(withOneFeed).toBeGreaterThan(0);
    expect(statements.length).toBe(withOneFeed);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/feeds/tag-counts", () => {
  it("aggregates unread items per tag in one query", async () => {
    const { user, feed } = await createTestUserWithFeed({ tags: ["tech", "news"] });
    await seedItem(feed.id, false);
    await seedItem(feed.id, false);
    await seedItem(feed.id, true);

    const other = await createTestFeed(user.id, { tags: ["tech"] });
    await seedItem(other.id, false);

    const readOnly = await createTestFeed(user.id, { tags: ["reading"] });
    await seedItem(readOnly.id, true);

    signInAs(user.id);
    statements.length = 0;
    const response = await getTagCounts();
    const body = await response.json();

    expect(response.status).toBe(200);
    // Both tags of the first feed count its unread items; read rows are skipped.
    expect(body).toEqual({ tech: 3, news: 2 });
    expect(statements.filter((sql) => sql.includes("unnest"))).toHaveLength(1);
  });

  it("does not leak another user's tags", async () => {
    const stranger = await createTestUser();
    const strangerFeed = await createTestFeed(stranger.id, { tags: ["private"] });
    await seedItem(strangerFeed.id, false);
    const { user } = await createTestUserWithFeed({ tags: ["mine"] });

    signInAs(user.id);
    const body = await (await getTagCounts()).json();

    expect(body).toEqual({});
  });

  it("requires authentication", async () => {
    mockedGetServerSession.mockResolvedValue(null);
    const response = await getTagCounts();

    expect(response.status).toBe(401);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "unread counts track the read endpoints",
  () => {
    async function unreadById(userId: string) {
      signInAs(userId);
      const body = await (await getFeeds()).json();
      return new Map(
        (body.feeds as Array<{ id: string; unreadCount: number }>).map((feed) => [
          feed.id,
          feed.unreadCount,
        ]),
      );
    }

    async function tagCounts(userId: string) {
      signInAs(userId);
      return (await (await getTagCounts()).json()) as Record<string, number>;
    }

    function readRequest(body: unknown) {
      return new NextRequest("http://localhost/api/items/x/read", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }

    function markAllRequest(body: unknown) {
      return new NextRequest("http://localhost/api/items/mark-all-read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }

    it("decrements the feed and tag count when one item is marked read", async () => {
      const { user, feed } = await createTestUserWithFeed({ tags: ["tech"] });
      const first = await seedItem(feed.id, false);
      await seedItem(feed.id, false);

      expect((await unreadById(user.id)).get(feed.id)).toBe(2);
      expect(await tagCounts(user.id)).toEqual({ tech: 2 });

      signInAs(user.id);
      const res = await patchRead(readRequest({ read: true, source: "open" }), {
        params: Promise.resolve({ id: first.id }),
      });
      expect(res.status).toBe(200);

      expect((await unreadById(user.id)).get(feed.id)).toBe(1);
      expect(await tagCounts(user.id)).toEqual({ tech: 1 });
    });

    it("drops a feed to zero after a bulk mark-read of its items", async () => {
      const { user, feed } = await createTestUserWithFeed({ tags: ["tech", "news"] });
      await seedItem(feed.id, false);
      await seedItem(feed.id, false);
      const untouched = await createTestFeed(user.id, { tags: ["tech"] });
      await seedItem(untouched.id, false);

      signInAs(user.id);
      const res = await markAllRead(markAllRequest({ feedId: feed.id }));
      expect(res.status).toBe(200);

      const byId = await unreadById(user.id);
      expect(byId.get(feed.id)).toBe(0);
      expect(byId.get(untouched.id)).toBe(1);
      // The read feed no longer contributes to either tag.
      expect(await tagCounts(user.id)).toEqual({ tech: 1 });
    });

    it("clears the tag count when its feed is bulk marked read by tag", async () => {
      const { user, feed } = await createTestUserWithFeed({ tags: ["tech"] });
      await seedItem(feed.id, false);

      signInAs(user.id);
      const res = await markAllRead(markAllRequest({ tag: "tech" }));
      expect(res.status).toBe(200);

      expect((await unreadById(user.id)).get(feed.id)).toBe(0);
      expect(await tagCounts(user.id)).toEqual({});
    });
  },
);
