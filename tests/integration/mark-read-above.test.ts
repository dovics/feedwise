import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getItems } from "@/app/api/items/route";
import { POST as markReadAbove } from "@/app/api/items/mark-read-above/route";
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

function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: userId, email: `${userId}@example.com`, name: "Test User" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

function request(body: unknown, query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items/mark-read-above${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface ListedItem {
  id: string;
  read: boolean;
}

/** The list as the user would see it, in its rendered order. */
async function list(query = "?sort=time&read=all") {
  const response = await getItems(new NextRequest(`http://localhost/api/items${query}`));
  expect(response.status).toBe(200);
  const body = (await response.json()) as { items: ListedItem[] };
  return body.items;
}

/**
 * Seeds `count` items one day apart. `priorityScore` rises with the index, so
 * priority order and time order differ: the priority list leads with the last
 * seeded row, the time list with it too, but a mid-list cursor selects
 * different neighbours in each — which is exactly the drift this endpoint has
 * to avoid.
 */
async function seedDatedItems(feedId: string, count: number, startDay = 1) {
  const created = [];
  for (let index = 0; index < count; index += 1) {
    created.push(
      await prisma.item.create({
        data: {
          title: `Item ${startDay + index}`,
          feedId,
          pubDate: new Date(Date.UTC(2026, 0, startDay + index)),
          priorityScore: index,
        },
      }),
    );
  }
  return created; // oldest → newest
}

async function readByIds(ids: string[]) {
  const rows = await prisma.item.findMany({
    where: { id: { in: ids } },
    select: { id: true, read: true },
  });
  return new Map(rows.map((row) => [row.id, row.read]));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/items/mark-read-above", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({ where: { key: "SCORING_ENABLED" } });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
  });

  afterEach(() => {
    resetSyncConfigCache();
  });

  it("marks only the rows before the cursor read, in time order", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3); // oldest → newest
    signInAs(user.id);

    const listed = await list("?sort=time&read=all");
    expect(listed.map((item) => item.id)).toEqual([items[2].id, items[1].id, items[0].id]);

    // Cursor on the middle row: the newer row above it is the only one read.
    const response = await markReadAbove(
      request({ beforeItemId: items[1].id, sort: "time", read: "all" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 1 });

    const state = await readByIds(items.map((item) => item.id));
    expect(state.get(items[2].id)).toBe(true); // above: read
    expect(state.get(items[1].id)).toBe(false); // cursor: untouched
    expect(state.get(items[0].id)).toBe(false); // below: untouched
  });

  it("never reads the cursor row itself", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 2);
    signInAs(user.id);

    // The newest row leads the list, so nothing is above it.
    const response = await markReadAbove(
      request({ beforeItemId: items[1].id, sort: "time", read: "all" }),
    );
    expect(await response.json()).toEqual({ count: 0 });

    const state = await readByIds(items.map((item) => item.id));
    expect(state.get(items[1].id)).toBe(false);
    expect(state.get(items[0].id)).toBe(false);
  });

  it("walks the priority ordering when that is the active sort", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3); // priority 0, 1, 2
    signInAs(user.id);

    // Priority DESC: item 3, item 2, item 1. Cursor on item 1 (last) means
    // both rows above it are read — the opposite end from time order, which
    // would put only one row above it.
    expect((await list("?sort=priority&read=all")).map((item) => item.id)).toEqual([
      items[2].id,
      items[1].id,
      items[0].id,
    ]);

    const response = await markReadAbove(
      request({ beforeItemId: items[0].id, sort: "priority", read: "all" }),
    );
    expect(await response.json()).toEqual({ count: 2 });

    const state = await readByIds(items.map((item) => item.id));
    expect([state.get(items[2].id), state.get(items[1].id), state.get(items[0].id)]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it("counts only rows that were actually unread", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3);
    signInAs(user.id);
    // The newest row (top of the list) is already read.
    await prisma.item.update({ where: { id: items[2].id }, data: { read: true } });

    const response = await markReadAbove(
      request({ beforeItemId: items[0].id, sort: "time", read: "all" }),
    );
    // items[2] is above the cursor but already read; items[1] is the only
    // row the write can change.
    expect(await response.json()).toEqual({ count: 1 });
  });

  it("respects the feed scope", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const other = await createTestFeed(user.id);
    const items = await seedDatedItems(feed.id, 3);
    const theirs = await seedDatedItems(other.id, 2, 1);
    signInAs(user.id);

    const response = await markReadAbove(
      request({ beforeItemId: items[0].id, sort: "time", read: "all", feedId: feed.id }),
    );
    expect(await response.json()).toEqual({ count: 2 });

    const state = await readByIds([...items, ...theirs].map((item) => item.id));
    expect(state.get(theirs[1].id)).toBe(false);
    expect(state.get(theirs[0].id)).toBe(false);
  });

  it("respects the tag scope", async () => {
    const { user } = await createTestUserWithFeed();
    const tech = await createTestFeed(user.id, { tags: ["tech"] });
    const news = await createTestFeed(user.id, { tags: ["news"] });
    const items = await seedDatedItems(tech.id, 3);
    const noisy = await seedDatedItems(news.id, 2);
    signInAs(user.id);

    const response = await markReadAbove(
      request({ beforeItemId: items[0].id, sort: "time", read: "all", tag: "tech" }),
    );
    expect(await response.json()).toEqual({ count: 2 });

    const state = await readByIds(noisy.map((item) => item.id));
    expect([...state.values()]).toEqual([false, false]);
  });

  it("respects the search scope", async () => {
    const { user, feed } = await createTestUserWithFeed();
    signInAs(user.id);
    const unrelated = await prisma.item.create({
      data: {
        title: "Rust ownership",
        feedId: feed.id,
        pubDate: new Date(Date.UTC(2026, 0, 5)),
        priorityScore: 1,
      },
    });
    const cursor = await prisma.item.create({
      data: {
        title: "Rust async",
        feedId: feed.id,
        pubDate: new Date(Date.UTC(2026, 0, 4)),
        priorityScore: 0,
      },
    });

    // Rows above the cursor that do NOT match the query stay unread.
    const response = await markReadAbove(
      request({ beforeItemId: cursor.id, sort: "time", read: "all", q: "async" }),
    );
    // Only the cursor matches the search; there is nothing matching above it.
    expect(await response.json()).toEqual({ count: 0 });
    const state = await readByIds([unrelated.id, cursor.id]);
    expect(state.get(unrelated.id)).toBe(false);
  });

  it("does not let another user's item act as a cursor", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3);
    const other = await createTestUser();
    const otherFeed = await createTestFeed(other.id);
    const theirs = await seedDatedItems(otherFeed.id, 2);
    signInAs(user.id);

    const response = await markReadAbove(
      request({ beforeItemId: theirs[0].id, sort: "time", read: "all" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 0 });

    const state = await readByIds([...items, ...theirs].map((item) => item.id));
    expect([...state.values()].every((read) => read === false)).toBe(true);
  });

  it("answers with a 401 when signed out", async () => {
    mockedGetServerSession.mockResolvedValue(null);
    const response = await markReadAbove(request({ beforeItemId: "whatever" }));
    expect(response.status).toBe(401);
  });
});
