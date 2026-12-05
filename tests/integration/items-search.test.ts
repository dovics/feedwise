import { beforeEach, describe, expect, it, vi } from "vitest";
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

interface ItemsBody {
  items: Array<{ id: string; title: string; description: string | null }>;
  hasMore: boolean;
}

async function fetchPage(query: string): Promise<ItemsBody> {
  const response = await getItems(new NextRequest(`http://localhost/api/items${query}`));
  expect(response.status).toBe(200);
  return (await response.json()) as ItemsBody;
}

const titles = (body: ItemsBody): string[] =>
  body.items.map((item) => item.title).sort();

describe.skipIf(!process.env.TEST_DATABASE_URL)("items API search", () => {
  let feedId: string;
  let otherFeedId: string;

  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({ where: { key: "SCORING_ENABLED" } });
    resetSyncConfigCache();
    resetTitleFilterPatternCache();
    mockedGetServerSession.mockReset();

    const user = await createTestUser();
    const feed = await createTestFeed(user.id);
    // A second feed proves the search stays inside the selected feed.
    const otherFeed = await createTestFeed(user.id);
    feedId = feed.id;
    otherFeedId = otherFeed.id;

    await prisma.item.createMany({
      data: [
        {
          title: "Kubernetes operators, part 1",
          description: "How custom controllers reconcile state.",
          feedId,
          pubDate: new Date("2026-01-05T00:00:00Z"),
        },
        {
          title: "Postgres indexing strategies",
          description: "A comparison of B-tree, GIN and trigram indexes.",
          feedId,
          pubDate: new Date("2026-01-04T00:00:00Z"),
          read: true,
          priorityScore: 0.9,
        },
        {
          title: "这款开源免费的电脑控制安卓工具支持多设备",
          description: "小众软件推荐，支持局域网与 USB。",
          feedId,
          pubDate: new Date("2026-01-03T00:00:00Z"),
        },
        {
          title: "用 Postgres 做中文全文检索的坑",
          description: "simple 字典切不动中文，开箱即用的 jieba 并不存在。",
          feedId,
          pubDate: new Date("2026-01-02T00:00:00Z"),
        },
        {
          title: "Rust async runtimes compared",
          description: "tokio versus async-std, and what postgres clients cost.",
          feedId,
          pubDate: new Date("2026-01-01T00:00:00Z"),
        },
        {
          title: "Kubernetes operators, part 2",
          description: "Only in another feed.",
          feedId: otherFeedId,
          pubDate: new Date("2026-01-06T00:00:00Z"),
        },
      ],
    });
    signInAs(user.id);
    // Trigram and tsvector planning need statistics to be trustworthy; without
    // them Postgres falls back to a Seq Scan and the index assertions below
    // would be testing the planner, not the schema.
    await prisma.$executeRawUnsafe('ANALYZE "item"');
  });

  it("finds an English word in the title through the tsvector index", async () => {
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=kubernetes`);
    expect(titles(body)).toEqual(["Kubernetes operators, part 1"]);
  });

  it("finds an English word that only appears in the description", async () => {
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=trigram`);
    expect(titles(body)).toEqual(["Postgres indexing strategies"]);
  });

  it("prefix-matches as the user types", async () => {
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=kuber`);
    expect(titles(body)).toEqual(["Kubernetes operators, part 1"]);
  });

  it("does not stem, so a longer query word does not match the shorter one", async () => {
    // `simple` stores words verbatim and adds no stems, so "indexing" has no
    // "index" form to match; the prefix rule only widens the typed word.
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=indexing`);
    expect(titles(body)).toEqual(["Postgres indexing strategies"]);
  });

  it("finds Chinese by substring, including inside a longer run of characters", async () => {
    const openSource = await fetchPage(`?sort=time&feedId=${feedId}&q=开源`);
    expect(titles(openSource)).toEqual(["这款开源免费的电脑控制安卓工具支持多设备"]);

    const postgresChinese = await fetchPage(`?sort=time&feedId=${feedId}&q=中文全文`);
    expect(titles(postgresChinese)).toEqual(["用 Postgres 做中文全文检索的坑"]);
  });

  it("matches Chinese in the description too", async () => {
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=局域网`);
    expect(titles(body)).toEqual(["这款开源免费的电脑控制安卓工具支持多设备"]);
  });

  it("treats LIKE metacharacters as literal text", async () => {
    await prisma.item.create({
      data: { title: "50% off tooling", description: null, feedId },
    });
    await prisma.item.create({
      data: { title: "5099 tooling", description: null, feedId },
    });

    const body = await fetchPage(`?sort=time&feedId=${feedId}&scope=title&q=50%25`);
    expect(titles(body)).toEqual(["50% off tooling"]);
  });

  it("restricts a column scope to that column", async () => {
    const titleOnly = await fetchPage(`?sort=time&feedId=${feedId}&scope=title&q=kubernetes`);
    expect(titles(titleOnly)).toEqual(["Kubernetes operators, part 1"]);

    const descriptionOnly = await fetchPage(
      `?sort=time&feedId=${feedId}&scope=description&q=kubernetes`,
    );
    expect(descriptionOnly.items).toEqual([]);

    // Chinese description text is reachable through the description scope too.
    const chineseDescription = await fetchPage(
      `?sort=time&feedId=${feedId}&scope=description&q=局域网`,
    );
    expect(titles(chineseDescription)).toEqual(["这款开源免费的电脑控制安卓工具支持多设备"]);
  });

  it("combines with feed, read, bookmark and sort filters", async () => {
    const inFeed = await fetchPage(`?sort=time&feedId=${feedId}&q=postgres`);
    expect(titles(inFeed)).toEqual([
      "Postgres indexing strategies",
      "Rust async runtimes compared",
      "用 Postgres 做中文全文检索的坑",
    ]);

    // Another feed's Kubernetes article must never leak in.
    expect(titles(inFeed)).not.toContain("Kubernetes operators, part 2");

    const unread = await fetchPage(`?sort=time&feedId=${feedId}&q=postgres&read=false`);
    expect(titles(unread)).toEqual([
      "Rust async runtimes compared",
      "用 Postgres 做中文全文检索的坑",
    ]);

    const read = await fetchPage(`?sort=time&feedId=${feedId}&q=postgres&read=true`);
    expect(titles(read)).toEqual(["Postgres indexing strategies"]);

    // The read item is the only one with a score, so priority order shows it first.
    const byPriority = await fetchPage(`?sort=priority&feedId=${feedId}&q=postgres`);
    expect(byPriority.items[0]?.title).toBe("Postgres indexing strategies");

    await prisma.item.updateMany({
      where: { title: "Kubernetes operators, part 1" },
      data: { bookmarked: true },
    });
    const bookmarked = await fetchPage(`?sort=time&feedId=${feedId}&q=kubernetes&bookmarked=true`);
    expect(titles(bookmarked)).toEqual(["Kubernetes operators, part 1"]);
  });

  it("paginates a search result without losing or repeating rows", async () => {
    const pages: ItemsBody[] = [];
    for (let page = 1; page <= 3; page += 1) {
      pages.push(await fetchPage(`?sort=time&feedId=${feedId}&q=postgres&limit=1&page=${page}`));
    }

    const seen = pages.flatMap((body) => body.items.map((item) => item.title));
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    expect(pages.map((body) => body.hasMore)).toEqual([true, true, false]);
  });

  it("returns nothing for a query of only punctuation instead of everything", async () => {
    const body = await fetchPage(`?sort=time&feedId=${feedId}&q=!!`);
    expect(body.items).toEqual([]);
  });

  /**
   * These tables hold a handful of rows, where a Seq Scan is genuinely cheaper
   * and the planner would never pick an index. `enable_seqscan = off` asks for
   * "use an index if one can answer this predicate"; if the index could not, the
   * plan would still be a Seq Scan, so the named index appearing is the real
   * assertion that the schema backs the query shape.
   */
  async function planFor(sql: string): Promise<string> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL enable_seqscan = off");
      const rows = await tx.$queryRawUnsafe<Array<{ "QUERY PLAN": string }>>(
        `EXPLAIN ${sql}`,
      );
      return rows.map((row) => row["QUERY PLAN"]).join("\n");
    });
  }

  it("backs the English path with the tsvector GIN index", async () => {
    const plan = await planFor(
      `SELECT "id" FROM "item" WHERE "search_tsv" @@ to_tsquery('simple', 'kubernetes:*')`,
    );
    expect(plan).toContain("item_search_tsv_idx");
  });

  it("backs the Chinese path with the trigram GIN index", async () => {
    const titlePlan = await planFor(
      `SELECT "id" FROM "item" WHERE "title" ILIKE '%开源免费%' ESCAPE '\\'`,
    );
    expect(titlePlan).toContain("item_title_trgm_idx");

    const descriptionPlan = await planFor(
      `SELECT "id" FROM "item" WHERE "description" ILIKE '%局域网%' ESCAPE '\\'`,
    );
    expect(descriptionPlan).toContain("item_description_trgm_idx");
  });

  it("keeps the search_tsv generated column out of writes", async () => {
    // A create that lists every writable column must still succeed: Prisma
    // never mentions the generated column, and Postgres rejects explicit writes
    // to it.
    const created = await prisma.item.create({
      data: { title: "Generated column smoke test", description: "kubernetes", feedId },
    });
    const [row] = await prisma.$queryRawUnsafe<Array<{ search_tsv: string }>>(
      `SELECT search_tsv::text AS search_tsv FROM "item" WHERE id = $1`,
      created.id,
    );
    expect(row.search_tsv).toContain("kubernetes");
  });
});
