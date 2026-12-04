import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { resetTitleFilterPatternCache } from "@/lib/items/title-filter";
import { GET as getItems } from "@/app/api/items/route";
import { createTestFeed, createTestUser, resetDatabase } from "../helpers/db";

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

function itemsRequest(query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/items${query}`);
}

interface ItemsBody {
  items: Array<{ id: string; title: string; feed: { id: string } }>;
  hasMore: boolean;
}

async function fetchPage(query: string): Promise<ItemsBody> {
  const response = await getItems(itemsRequest(query));
  expect(response.status).toBe(200);
  return (await response.json()) as ItemsBody;
}

/** Seeds `count` items dated one day apart so `sort=time` is deterministic. */
async function seedTitledItems(
  feedId: string,
  titles: string[],
  startDay = 1,
): Promise<void> {
  await prisma.item.createMany({
    data: titles.map((title, index) => ({
      title,
      feedId,
      pubDate: new Date(Date.UTC(2026, 0, startDay + index)),
    })),
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("items API pagination", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({ where: { key: "SCORING_ENABLED" } });
    resetSyncConfigCache();
    resetTitleFilterPatternCache();
    mockedGetServerSession.mockReset();
  });

  afterEach(() => {
    resetSyncConfigCache();
    resetTitleFilterPatternCache();
  });

  it("pages through a feed whose filter drops 80% of items without empty pages", async () => {
    const user = await createTestUser();
    // Excludes 4 of every 5 titles.
    const feed = await createTestFeed(user.id, { titleFilter: "\\[spam\\]" });
    const titles = Array.from({ length: 50 }, (_, i) =>
      i % 5 === 4 ? `keep ${i}` : `[spam] ${i}`,
    );
    await seedTitledItems(feed.id, titles);
    signInAs(user.id);

    const pages: ItemsBody[] = [];
    for (let page = 1; page <= 3; page += 1) {
      pages.push(await fetchPage(`?sort=time&limit=4&page=${page}`));
    }

    // 50 items, 40 filtered out → 10 kept: pages of 4, 4, 2.
    expect(pages.map((body) => body.items.length)).toEqual([4, 4, 2]);
    expect(pages.map((body) => body.hasMore)).toEqual([true, true, false]);

    const kept = pages.flatMap((body) => body.items.map((item) => item.title));
    expect(kept).toEqual(
      titles
        .filter((title) => !title.startsWith("[spam]"))
        .sort((a, b) => titles.indexOf(b) - titles.indexOf(a)),
    );
    // No duplicates across pages.
    expect(new Set(pages.flatMap((body) => body.items.map((item) => item.id))).size).toBe(10);
  });

  it("never reports hasMore on a full last page", async () => {
    const user = await createTestUser();
    const feed = await createTestFeed(user.id);
    await seedTitledItems(feed.id, ["a", "b", "c", "d"]);
    signInAs(user.id);

    const full = await fetchPage("?sort=time&limit=4&page=1");
    expect(full.items).toHaveLength(4);
    expect(full.hasMore).toBe(false);

    const beyond = await fetchPage("?sort=time&limit=4&page=2");
    expect(beyond.items).toEqual([]);
    expect(beyond.hasMore).toBe(false);
  });

  it("keeps an item excluded by its own feed filter visible when the feed has no filter", async () => {
    const user = await createTestUser();
    const filtered = await createTestFeed(user.id, { titleFilter: "spam" });
    const plain = await createTestFeed(user.id);
    await seedTitledItems(filtered.id, ["spam one", "keep one"], 1);
    await seedTitledItems(plain.id, ["spam two", "keep two"], 1);
    signInAs(user.id);

    const body = await fetchPage("?sort=time&limit=10");
    const titles = body.items.map((item) => item.title).sort();
    // Only the filtered feed's matching title is hidden; the same word in a
    // feed without a filter survives.
    expect(titles).toEqual(["keep one", "keep two", "spam two"]);
  });

  it("applies the filter together with read status and search", async () => {
    const user = await createTestUser();
    const feed = await createTestFeed(user.id, { titleFilter: "spam" });
    await prisma.item.createMany({
      data: [
        { title: "spam rust", feedId: feed.id, read: false },
        { title: "rust news", feedId: feed.id, read: false },
        { title: "spam go", feedId: feed.id, read: false },
        { title: "go news", feedId: feed.id, read: true },
        { title: "rust read", feedId: feed.id, read: true },
      ],
    });
    signInAs(user.id);

    const unread = await fetchPage("?read=false&sort=time");
    expect(unread.items.map((item) => item.title)).toEqual(["rust news"]);

    const search = await fetchPage("?q=rust&scope=title&sort=time");
    expect(search.items.map((item) => item.title).sort()).toEqual([
      "rust news",
      "rust read",
    ]);
  });

  it("returns 200 and ignores a title filter JavaScript rejects", async () => {
    const user = await createTestUser();
    const feed = await createTestFeed(user.id, { titleFilter: "a{2,1}" });
    await seedTitledItems(feed.id, ["one", "two"]);
    signInAs(user.id);

    const body = await fetchPage("?sort=time");
    expect(body.items).toHaveLength(2);
  });

  it("returns 200 and ignores a title filter Postgres rejects", async () => {
    const user = await createTestUser();
    // Valid JavaScript, but ARE has no `\p{…}` property escapes.
    const feed = await createTestFeed(user.id, { titleFilter: "\\p{L}+" });
    await seedTitledItems(feed.id, ["one", "two"]);
    signInAs(user.id);

    const body = await fetchPage("?sort=time");
    expect(body.items).toHaveLength(2);
  });

  it("still applies a named capture group after dropping its name", async () => {
    const user = await createTestUser();
    const feed = await createTestFeed(user.id, { titleFilter: "(?<word>spam)" });
    await seedTitledItems(feed.id, ["spam one", "keep one"]);
    signInAs(user.id);

    const body = await fetchPage("?sort=time");
    expect(body.items.map((item) => item.title)).toEqual(["keep one"]);
  });

  it("returns 200 even when the pattern cannot compile on either engine", async () => {
    const user = await createTestUser();
    // `(?i:…)` is a JavaScript flag group and an ARE error; `\A` is valid on
    // both but means different things, so it is refused rather than translated.
    const first = await createTestFeed(user.id, { titleFilter: "(?i:spam)" });
    const second = await createTestFeed(user.id, { titleFilter: "\\Aspam" });
    await seedTitledItems(first.id, ["one"]);
    await seedTitledItems(second.id, ["two"], 2);
    signInAs(user.id);

    const body = await fetchPage("?sort=time");
    expect(body.items.map((item) => item.title)).toEqual(["two", "one"]);
  });

  it("treats an empty feed list as an empty page instead of a SQL error", async () => {
    const user = await createTestUser();
    signInAs(user.id);

    const body = await fetchPage("?sort=time");
    expect(body.items).toEqual([]);
    expect(body.hasMore).toBe(false);
  });

  it("is stable across repeated requests when scores and dates tie", async () => {
    const user = await createTestUser();
    const feed = await createTestFeed(user.id);
    await prisma.item.createMany({
      data: Array.from({ length: 6 }, (_, i) => ({
        title: `item ${i}`,
        feedId: feed.id,
        pubDate: new Date("2026-01-01T00:00:00Z"),
        priorityScore: 0.5,
      })),
    });
    signInAs(user.id);

    const first = await fetchPage("?sort=priority&limit=3&page=1");
    const second = await fetchPage("?sort=priority&limit=3&page=1");
    expect(second.items.map((item) => item.id)).toEqual(
      first.items.map((item) => item.id),
    );

    const pageTwo = await fetchPage("?sort=priority&limit=3&page=2");
    const all = [...first.items, ...pageTwo.items].map((item) => item.id);
    expect(new Set(all).size).toBe(6);
  });
});
