import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { DEFAULT_SYNC_CONFIG } from "@/lib/sync/config";
import { processContentQueue } from "@/lib/sync/content-queue";
import { syncFeed } from "@/lib/sync/sync-feed";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";
import { rssXml } from "../helpers/xml";

function articlePage() {
  return `<!doctype html><html><head><title>Post</title></head><body><article>
    <p>${"A full paragraph of the article body. ".repeat(12)}</p>
  </article></body></html>`;
}

function htmlResponse(body: string) {
  const response = new Response(body, {
    status: 200,
    headers: { "content-type": "text/html" },
  });
  Object.defineProperty(response, "url", { value: "https://example.com/post" });
  return response;
}

/**
 * `contentHash` is the cross-user cache key for embeddings and AI scores. R7
 * must store the article body without touching it, or every cached embedding
 * and score is invalidated and recomputed at full cost.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)("contentHash stability", () => {
  let feedId: string;

  beforeEach(async () => {
    await resetDatabase();
    const { feed } = await createTestUserWithFeed();
    feedId = feed.id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is unchanged by the whole sync → content-fetch pipeline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(rssXml([
        {
          title: "A title",
          link: "https://example.com/post",
          guid: "guid-1",
          description: "feed teaser text",
        },
      ]), { status: 200 })),
    );

    await syncFeed(feedId, {
      now: new Date("2026-01-02T00:00:00Z"),
      config: DEFAULT_SYNC_CONFIG,
    });
    const before = await prisma.item.findFirstOrThrow({ where: { feedId } });
    const expected = hashContent("A title", "feed teaser text");
    expect(before.contentHash).toBe(expected);

    await processContentQueue(DEFAULT_SYNC_CONFIG, {
      fetchImpl: vi.fn(async () => htmlResponse(articlePage())),
    });

    const after = await prisma.item.findFirstOrThrow({ where: { id: before.id } });
    expect(after.contentStatus).toBe("DONE");
    expect(after.content).toContain("A full paragraph of the article body");
    expect(after.contentHash).toBe(expected);
    expect(after.description).toBe("feed teaser text");
  });
});
