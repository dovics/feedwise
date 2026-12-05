import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getItems } from "@/app/api/items/route";
import { GET as getSiblings } from "@/app/api/items/[id]/siblings/route";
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

function siblingsRequest(id: string, query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items/${id}/siblings${query}`);
}

function siblingsParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

interface SiblingsBody {
  prevId: string | null;
  nextId: string | null;
}

async function siblings(
  id: string,
  query = "",
): Promise<SiblingsBody> {
  const response = await getSiblings(siblingsRequest(id, query), siblingsParams(id));
  expect(response.status).toBe(200);
  return (await response.json()) as SiblingsBody;
}

/**
 * Seeds `count` items, oldest first, one day apart. `toLocaleDateString` in
 * the list is irrelevant here: the ordering under test is `pub_date DESC`, so
 * the newest row comes first.
 */
async function seedDatedItems(feedId: string, count: number) {
  const created = [];
  for (let index = 0; index < count; index += 1) {
    const pubDate = new Date(Date.UTC(2026, 0, index + 1));
    created.push(
      await prisma.item.create({
        data: {
          title: `Item ${index + 1}`,
          feedId,
          pubDate,
          priorityScore: index, // distinct scores too, for the priority mode
        },
      }),
    );
  }
  return created; // oldest → newest
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("item siblings API", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({ where: { key: "SCORING_ENABLED" } });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
  });

  afterEach(() => {
    resetSyncConfigCache();
  });

  it("walks the whole list in time order, matching /api/items", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3);
    signInAs(user.id);

    const listResponse = await getItems(new NextRequest("http://localhost/api/items?sort=time"));
    const list = (await listResponse.json()) as { items: { id: string }[] };
    const listedIds = list.items.map((item) => item.id);

    // Walk with next from the first item and collect ids.
    const walked: string[] = [listedIds[0]];
    for (;;) {
      const { nextId } = await siblings(walked.at(-1)!, "?sort=time");
      if (!nextId) break;
      walked.push(nextId);
    }

    expect(walked).toEqual(listedIds);
    // And the seeded newest-first order is what we expect.
    expect(walked).toEqual([items[2].id, items[1].id, items[0].id]);
  });

  it("walks backwards from the last item to the first", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3);
    signInAs(user.id);

    const walked: string[] = [items[0].id]; // oldest is last in time order
    for (;;) {
      const { prevId } = await siblings(walked.at(-1)!, "?sort=time");
      if (!prevId) break;
      walked.push(prevId);
    }

    expect(walked).toEqual([items[0].id, items[1].id, items[2].id]);
  });

  it("disables both ends of the list", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 2);
    signInAs(user.id);

    const first = await siblings(items[1].id, "?sort=time"); // newest
    expect(first).toEqual({ prevId: null, nextId: items[0].id });

    const last = await siblings(items[0].id, "?sort=time"); // oldest
    expect(last).toEqual({ prevId: items[1].id, nextId: null });
  });

  it("orders by priority when scoring is enabled", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3); // priority 0, 1, 2
    signInAs(user.id);

    // Priority is DESC, so item 3 is first.
    const middle = await siblings(items[1].id, "?sort=priority");
    expect(middle).toEqual({ prevId: items[2].id, nextId: items[0].id });
  });

  it("breaks a score tie by date, then by id", async () => {
    const { user, feed } = await createTestUserWithFeed();
    signInAs(user.id);
    const sameDay = new Date(Date.UTC(2026, 5, 1));
    const a = await prisma.item.create({
      data: { title: "A", feedId: feed.id, pubDate: sameDay, priorityScore: 0.5 },
    });
    const b = await prisma.item.create({
      data: { title: "B", feedId: feed.id, pubDate: sameDay, priorityScore: 0.5 },
    });

    // Same score and date, id DESC is the stored order: the larger cuid first.
    const expected = [a.id, b.id].sort((x, y) => (x < y ? 1 : -1));
    const fromFirst = await siblings(expected[0], "?sort=priority");
    expect(fromFirst.nextId).toBe(expected[1]);
    expect(fromFirst.prevId).toBeNull();
  });

  it("walks the filtered list the reader was opened from", async () => {
    const { user, feed } = await createTestUserWithFeed();
    const items = await seedDatedItems(feed.id, 3);
    signInAs(user.id);
    await prisma.item.update({ where: { id: items[2].id }, data: { read: true } });

    // The default list shows unread only, so item 3 is not in the sequence.
    const unreadMiddle = await siblings(items[1].id, "?sort=time&read=false");
    expect(unreadMiddle).toEqual({ prevId: null, nextId: items[0].id });

    const readOnly = await siblings(items[2].id, "?sort=time&read=true");
    expect(readOnly).toEqual({ prevId: null, nextId: null });
  });

  it("keeps a date-less item at the top of the list and walks across it", async () => {
    const { user, feed } = await createTestUserWithFeed();
    signInAs(user.id);
    const dated = await seedDatedItems(feed.id, 2);
    // Postgres sorts NULLs first on DESC, so this row leads the list. The
    // sibling predicate has to reproduce that instead of treating
    // `NULL < date` (which is NULL, i.e. false) as "after the cursor".
    const undated = await prisma.item.create({
      data: { title: "Undated", feedId: feed.id, pubDate: null, priorityScore: 0 },
    });

    const listResponse = await getItems(new NextRequest("http://localhost/api/items?sort=time"));
    const list = (await listResponse.json()) as { items: { id: string }[] };
    expect(list.items.map((item) => item.id)).toEqual([
      undated.id,
      dated[1].id,
      dated[0].id,
    ]);

    expect(await siblings(undated.id, "?sort=time")).toEqual({
      prevId: null,
      nextId: dated[1].id,
    });
    expect(await siblings(dated[1].id, "?sort=time")).toEqual({
      prevId: undated.id,
      nextId: dated[0].id,
    });
  });

  it("does not expose another user's sequence", async () => {
    const { user } = await createTestUserWithFeed();
    const other = await createTestUser();
    const otherFeed = await createTestFeed(other.id);
    const theirs = await seedDatedItems(otherFeed.id, 2);
    signInAs(user.id);

    // Not the caller's item: it has no neighbours in *their* filtered list.
    expect(await siblings(theirs[1].id, "?sort=time")).toEqual({
      prevId: null,
      nextId: null,
    });
  });

  it("answers with a 401 when signed out", async () => {
    mockedGetServerSession.mockResolvedValue(null);
    const response = await getSiblings(
      siblingsRequest("whatever"),
      siblingsParams("whatever"),
    );
    expect(response.status).toBe(401);
  });
});
