import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { processEmbeddingQueue } from "@/lib/sync/embedding-queue";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

const TEST_MODEL = "test-embedding-model";

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  embeddingEnabled: true,
  embeddingModel: TEST_MODEL,
};

const openAIConfig = {
  baseURL: "https://openai.test/v1",
  apiKey: "test-key",
  model: TEST_MODEL,
};

/**
 * Builds a valid OpenAI embeddings response for the inputs found in `init`.
 * Each vector is keyed off the input index so tests can tell them apart.
 */
async function embeddingsResponse(init?: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string[] };
  const inputs = body.input ?? [];
  return new Response(
    JSON.stringify({
      object: "list",
      data: inputs.map((_, index) => ({
        object: "embedding",
        index,
        embedding: [index + 1, 0.5, 0.25],
      })),
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function stubFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  return vi.fn(handler);
}

async function createItem(
  feedId: string,
  title: string,
  description: string | null = null,
) {
  return prisma.item.create({
    data: {
      feedId,
      title,
      description,
      contentHash: hashContent(title, description),
      embeddingStatus: "PENDING",
    },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("processEmbeddingQueue", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reuses cached embeddings without calling the API", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Cached article", "Cached body");
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        model: TEST_MODEL,
        embedding: [0.1, 0.2, 0.3],
      },
    });

    const fetchMock = stubFetch(async () => embeddingsResponse());
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
  });

  it("marks items DONE and users dirty after a successful batch", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await prisma.userPreference.create({
      data: { userId: user.id, needsRescore: false },
    });

    const first = await createItem(feed.id, "Alpha", "First body");
    const second = await createItem(feed.id, "Beta", null);
    // Same normalized content as `first`: one API input, two items resolved.
    const duplicate = await createItem(feed.id, "Alpha", "First body");

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://openai.test/v1/embeddings");
    const body = JSON.parse(String(init?.body)) as {
      model: string;
      input: string[];
    };
    expect(body.model).toBe(TEST_MODEL);
    expect(body.input).toHaveLength(2);
    expect(body.input).toContain("Alpha\n\nFirst body");
    expect(body.input).toContain("Beta");

    expect(result).toEqual({ processed: 3, failed: 0, skipped: 0 });

    const items = await prisma.item.findMany({
      where: { id: { in: [first.id, second.id, duplicate.id] } },
    });
    expect(items.every((item) => item.embeddingStatus === "DONE")).toBe(true);

    const cached = await prisma.contentEmbedding.findMany({
      where: { hash: { in: [first.contentHash!, second.contentHash!] } },
    });
    expect(cached).toHaveLength(2);
    expect(cached.every((row) => row.model === TEST_MODEL)).toBe(true);

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.needsRescore).toBe(true);
  });

  it("marks SKIPPED after 3 failures", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Flaky article", "Body");

    const fetchMock = stubFetch(
      async () => new Response("internal error", { status: 500 }),
    );

    const firstRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });
    expect(firstRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    let after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
    expect(after.embeddingAttempts).toBe(1);

    const secondRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });
    expect(secondRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
    expect(after.embeddingAttempts).toBe(2);

    const thirdRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });
    expect(thirdRun).toEqual({ processed: 0, failed: 0, skipped: 1 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("SKIPPED");
    expect(after.embeddingAttempts).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("embeds an item whose description is empty without throwing", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Title only", null);

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as {
      input: string[];
    };
    expect(body.input).toEqual(["Title only"]);

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
  });

  it("recomputes and overwrites the cache row when the model changed", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Old model", "Body");
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        model: "older-embedding-model",
        embedding: [9, 9, 9],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });

    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(TEST_MODEL);
    expect(cached.embedding).toEqual([1, 0.5, 0.25]);
  });

  it("re-opens DONE items whose cached embedding used an old model", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: {
        feedId: feed.id,
        title: "Stale cache",
        description: "Body",
        contentHash: hashContent("Stale cache", "Body"),
        embeddingStatus: "DONE",
      },
    });
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        model: "older-embedding-model",
        embedding: [9, 9, 9],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
    expect(after.embeddingAttempts).toBe(0);
    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(TEST_MODEL);
    expect(cached.embedding).toEqual([1, 0.5, 0.25]);
  });

  it("leaves DONE items whose cache uses the current model untouched", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: {
        feedId: feed.id,
        title: "Fresh cache",
        description: "Body",
        contentHash: hashContent("Fresh cache", "Body"),
        embeddingStatus: "DONE",
      },
    });
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        model: TEST_MODEL,
        embedding: [0.1, 0.2, 0.3],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
  });

  it.each(["", "   "])(
    "leaves the queue untouched when the embedding model is blank (%j)",
    async (model) => {
      const { feed } = await createTestUserWithFeed();
      const item = await createItem(feed.id, "No model", "Body");

      const fetchMock = stubFetch(async (_input, init) =>
        embeddingsResponse(init),
      );
      const result = await processEmbeddingQueue(
        { ...config, embeddingModel: model },
        {
          fetchImpl: fetchMock as unknown as typeof fetch,
          openAIConfig,
        },
      );

      expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
      expect(fetchMock).not.toHaveBeenCalled();
      const after = await prisma.item.findUniqueOrThrow({
        where: { id: item.id },
      });
      expect(after.embeddingStatus).toBe("PENDING");
    },
  );

  it("marks items SKIPPED when the endpoint rejects the request (4xx)", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Unsupported", "Body");

    const fetchMock = stubFetch(
      async () => new Response("model not supported", { status: 400 }),
    );
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      openAIConfig,
    });

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 1 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("SKIPPED");
  });

  it("leaves the queue untouched when there is no API key", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "No key", "Body");

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
  });

  it("leaves the queue untouched when embeddings are disabled", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Disabled", "Body");

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(
      { ...config, embeddingEnabled: false },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        openAIConfig,
      },
    );

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
  });
});
