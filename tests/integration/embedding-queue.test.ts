import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { processEmbeddingQueue } from "@/lib/sync/embedding-queue";
import { buildEmbeddingCacheKey } from "@/lib/sync/embedding-key";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

const TEST_MODEL = "test-embedding-model";
const TEST_BASE_URL = "https://embed.test/v1";

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  embeddingEnabled: true,
  embeddingModel: TEST_MODEL,
};

/** The resolved embedding endpoint used by the queue in these tests. */
const embeddingConfig = {
  baseURL: TEST_BASE_URL,
  apiKey: "embed-key",
};

/** The canonical cache key the queue stores in `ContentEmbedding.model`. */
const cacheKey = buildEmbeddingCacheKey(TEST_BASE_URL, TEST_MODEL);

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
    // Config rows must not leak in from the developer database: tests that
    // exercise the fallback path rely on an empty SystemConfig table. Prisma
    // also auto-loads `.env`, so the process environment is blanked too.
    await prisma.systemConfig.deleteMany({
      where: {
        key: {
          in: [
            "OPENAI_BASE_URL",
            "OPENAI_API_KEY",
            "EMBEDDING_BASE_URL",
            "EMBEDDING_API_KEY",
          ],
        },
      },
    });
    for (const key of [
      "OPENAI_BASE_URL",
      "OPENAI_API_KEY",
      "EMBEDDING_BASE_URL",
      "EMBEDDING_API_KEY",
    ]) {
      vi.stubEnv(key, "");
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("reuses cached embeddings without calling the API", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Cached article", "Cached body");
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        model: cacheKey,
        embedding: [0.1, 0.2, 0.3],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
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
      embeddingConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`${TEST_BASE_URL}/embeddings`);
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer embed-key",
    );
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
    expect(cached.every((row) => row.model === cacheKey)).toBe(true);

    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.needsRescore).toBe(true);
  });

  it("resolves an independent endpoint from SystemConfig", async () => {
    const { feed } = await createTestUserWithFeed();
    await createItem(feed.id, "Configured", "Body");
    await prisma.systemConfig.createMany({
      data: [
        { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
        { key: "OPENAI_API_KEY", value: "chat-key" },
        { key: "EMBEDDING_BASE_URL", value: "https://embed.config/v1" },
        { key: "EMBEDDING_API_KEY", value: "embed-config-key" },
      ],
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://embed.config/v1/embeddings");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer embed-config-key",
    );

    const cached = await prisma.contentEmbedding.findFirstOrThrow();
    expect(cached.model).toBe(
      buildEmbeddingCacheKey("https://embed.config/v1", TEST_MODEL),
    );
  });

  it("falls back to OPENAI_BASE_URL and OPENAI_API_KEY", async () => {
    const { feed } = await createTestUserWithFeed();
    await createItem(feed.id, "Fallback", "Body");
    await prisma.systemConfig.createMany({
      data: [
        { key: "OPENAI_BASE_URL", value: "https://chat.example/v1" },
        { key: "OPENAI_API_KEY", value: "chat-key" },
      ],
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://chat.example/v1/embeddings");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      "Bearer chat-key",
    );
  });

  it("marks SKIPPED after 3 failures", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Flaky article", "Body");

    const fetchMock = stubFetch(
      async () => new Response("internal error", { status: 500 }),
    );

    const firstRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
    });
    expect(firstRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    let after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
    expect(after.embeddingAttempts).toBe(1);

    const secondRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
    });
    expect(secondRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
    expect(after.embeddingAttempts).toBe(2);

    const thirdRun = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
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
      embeddingConfig,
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
        model: buildEmbeddingCacheKey(TEST_BASE_URL, "older-embedding-model"),
        embedding: [9, 9, 9],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });

    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(cacheKey);
    expect(cached.embedding).toEqual([1, 0.5, 0.25]);
  });

  it("treats a cache row from another endpoint as a miss", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Other endpoint", "Body");
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        // Same model name, different provider.
        model: buildEmbeddingCacheKey("https://other.example/v1", TEST_MODEL),
        embedding: [9, 9, 9],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(cacheKey);
  });

  it("treats a legacy model-only cache row as a miss", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Legacy cache", "Body");
    await prisma.contentEmbedding.create({
      data: {
        hash: item.contentHash!,
        // Rows written before the endpoint became part of the key.
        model: TEST_MODEL,
        embedding: [9, 9, 9],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(cacheKey);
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
      embeddingConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
    expect(after.embeddingAttempts).toBe(0);
    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(cacheKey);
    expect(cached.embedding).toEqual([1, 0.5, 0.25]);
  });

  it("leaves DONE items whose cache uses the current endpoint untouched", async () => {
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
        model: cacheKey,
        embedding: [0.1, 0.2, 0.3],
      },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      embeddingConfig,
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
          embeddingConfig,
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
      embeddingConfig,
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

  it("leaves the queue untouched when a base URL is configured but no key exists", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "URL only", "Body");
    await prisma.systemConfig.create({
      data: { key: "EMBEDDING_BASE_URL", value: "https://embed.only/v1" },
    });

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
  });

  it("re-queues a SKIPPED item after the endpoint is fixed and embeds it", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Recovered", "Body");

    // The old endpoint rejects embeddings with a 4xx: the item is skipped.
    const rejectingFetch = stubFetch(
      async () => new Response("not supported", { status: 404 }),
    );
    const firstRun = await processEmbeddingQueue(config, {
      fetchImpl: rejectingFetch as unknown as typeof fetch,
      embeddingConfig,
    });
    expect(firstRun).toEqual({ processed: 0, failed: 0, skipped: 1 });
    let after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("SKIPPED");

    // Simulate the admin fixing EMBEDDING_BASE_URL: the config route resets
    // SKIPPED rows to PENDING, after which the queue can embed them.
    const { resetSkippedEmbeddings } = await import(
      "@/lib/sync/embedding-recovery"
    );
    expect(await resetSkippedEmbeddings()).toBe(1);

    const acceptingFetch = stubFetch(async (_input, init) =>
      embeddingsResponse(init),
    );
    const secondRun = await processEmbeddingQueue(config, {
      fetchImpl: acceptingFetch as unknown as typeof fetch,
      embeddingConfig,
    });

    expect(secondRun).toEqual({ processed: 1, failed: 0, skipped: 0 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("DONE");
    expect(after.embeddingAttempts).toBe(0);
    const cached = await prisma.contentEmbedding.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(cacheKey);
  });

  it("leaves the queue untouched when embeddings are disabled", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Disabled", "Body");

    const fetchMock = stubFetch(async (_input, init) => embeddingsResponse(init));
    const result = await processEmbeddingQueue(
      { ...config, embeddingEnabled: false },
      {
        fetchImpl: fetchMock as unknown as typeof fetch,
        embeddingConfig,
      },
    );

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.embeddingStatus).toBe("PENDING");
  });
});
