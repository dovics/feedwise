import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { processAiScoreQueue } from "@/lib/sync/ai-score-queue";
import {
  createTestFeed,
  createTestUser,
  createTestUserWithFeed,
  resetDatabase,
} from "../helpers/db";

const TEST_MODEL = "test-chat-model";

const config: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  aiScoringEnabled: true,
  aiScoreModel: TEST_MODEL,
  aiScoreBatchSize: 10,
  aiScoreConcurrency: 2,
  aiScoreMaxItemsPerCycle: 200,
};

const openAIConfig = {
  baseURL: "https://openai.test/v1",
  apiKey: "test-key",
  // Used only when `aiScoreModel` is empty.
  model: "fallback-chat-model",
};

interface ChatRequestBody {
  model?: string;
  temperature?: number;
  messages?: Array<{ role: string; content: string }>;
}

function parseRequestBody(init?: RequestInit): ChatRequestBody {
  return JSON.parse(String(init?.body ?? "{}")) as ChatRequestBody;
}

function requestedIndexes(init?: RequestInit): number[] {
  const body = parseRequestBody(init);
  const user = body.messages?.find((message) => message.role === "user");
  const payload = JSON.parse(String(user?.content ?? "{}")) as {
    items?: Array<{ index: number }>;
  };
  return (payload.items ?? []).map((item) => item.index);
}

/**
 * Builds a valid chat completion whose JSON body echoes the requested indexes
 * with a fixed importance of 85.
 */
async function chatResponse(init?: RequestInit): Promise<Response> {
  const indexes = requestedIndexes(init);
  const content = JSON.stringify({
    items: indexes.map((index) => ({
      index,
      importance: 85,
      reason: "dense and original",
    })),
  });
  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function stubFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
) {
  return vi.fn(handler);
}

const fetchImpl = (mock: ReturnType<typeof stubFetch>) =>
  mock as unknown as typeof fetch;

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
      aiScoreStatus: "PENDING",
    },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("processAiScoreQueue", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("batches by content hash and writes ContentScore", async () => {
    const first = await createTestUserWithFeed();
    const secondUser = await createTestUser();
    const secondFeed = await createTestFeed(secondUser.id);
    await prisma.userPreference.create({
      data: { userId: first.user.id, needsRescore: false },
    });
    await prisma.userPreference.create({
      data: { userId: secondUser.id, needsRescore: false },
    });

    const alpha = await createItem(first.feed.id, "Alpha", "First body");
    const beta = await createItem(first.feed.id, "Beta", null);
    // Same normalized content as `alpha`, owned by another user: one entry.
    const duplicate = await createItem(secondFeed.id, "Alpha", "First body");

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://openai.test/v1/chat/completions");
    const body = parseRequestBody(init);
    expect(body.model).toBe(TEST_MODEL);
    expect(body.temperature).toBe(0);
    expect(requestedIndexes(init)).toHaveLength(2);

    expect(result).toEqual({ processed: 3, failed: 0, skipped: 0 });

    const items = await prisma.item.findMany({
      where: { id: { in: [alpha.id, beta.id, duplicate.id] } },
    });
    expect(items.every((item) => item.aiScoreStatus === "DONE")).toBe(true);

    const scores = await prisma.contentScore.findMany({
      where: { hash: { in: [alpha.contentHash!, beta.contentHash!] } },
    });
    expect(scores).toHaveLength(2);
    expect(scores.every((row) => row.model === TEST_MODEL)).toBe(true);
    expect(scores.every((row) => row.importance === 0.85)).toBe(true);
  });

  it("reuses a cached ContentScore without calling the API", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Cached article", "Body");
    await prisma.contentScore.create({
      data: {
        hash: item.contentHash!,
        model: TEST_MODEL,
        importance: 0.7,
        reason: "cached",
      },
    });

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("DONE");
  });

  it("overwrites the cache row and rescores when the model changed", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Old model", "Body");
    await prisma.contentScore.create({
      data: {
        hash: item.contentHash!,
        model: "older-chat-model",
        importance: 0.9,
        reason: "old",
      },
    });

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const cached = await prisma.contentScore.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(TEST_MODEL);
    expect(cached.importance).toBe(0.85);
    expect(cached.reason).toBe("dense and original");
  });

  it("re-opens DONE items whose cached score used an old model", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: {
        feedId: feed.id,
        title: "Stale score",
        description: "Body",
        contentHash: hashContent("Stale score", "Body"),
        aiScoreStatus: "DONE",
      },
    });
    await prisma.contentScore.create({
      data: {
        hash: item.contentHash!,
        model: "older-chat-model",
        importance: 0.9,
        reason: "old",
      },
    });

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("DONE");
    expect(after.aiScoreAttempts).toBe(0);
    const cached = await prisma.contentScore.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(TEST_MODEL);
    expect(cached.importance).toBe(0.85);
  });

  it("leaves DONE items whose cache uses the current model untouched", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await prisma.item.create({
      data: {
        feedId: feed.id,
        title: "Fresh score",
        description: "Body",
        contentHash: hashContent("Fresh score", "Body"),
        aiScoreStatus: "DONE",
      },
    });
    await prisma.contentScore.create({
      data: {
        hash: item.contentHash!,
        model: TEST_MODEL,
        importance: 0.7,
        reason: "cached",
      },
    });

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("DONE");
  });

  it.each([
    { aiScoreModel: "", openAIModel: "" },
    { aiScoreModel: "   ", openAIModel: "fallback-chat-model" },
  ])(
    "leaves the queue untouched when the resolved model is blank (%j)",
    async ({ aiScoreModel, openAIModel }) => {
      const { feed } = await createTestUserWithFeed();
      const item = await createItem(feed.id, "No model", "Body");

      const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
      const result = await processAiScoreQueue(
        { ...config, aiScoreModel },
        {
          fetchImpl: fetchImpl(fetchMock),
          openAIConfig: { ...openAIConfig, model: openAIModel },
        },
      );

      expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
      expect(fetchMock).not.toHaveBeenCalled();
      const after = await prisma.item.findUniqueOrThrow({
        where: { id: item.id },
      });
      expect(after.aiScoreStatus).toBe("PENDING");
    },
  );

  it("trims the resolved model before writing the cache", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Padded model", "Body");

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(
      { ...config, aiScoreModel: `  ${TEST_MODEL}  ` },
      {
        fetchImpl: fetchImpl(fetchMock),
        openAIConfig,
      },
    );

    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    expect(parseRequestBody(fetchMock.mock.calls[0][1]).model).toBe(TEST_MODEL);
    const cached = await prisma.contentScore.findUniqueOrThrow({
      where: { hash: item.contentHash! },
    });
    expect(cached.model).toBe(TEST_MODEL);
  });

  it("marks SKIPPED after 3 failures and falls back to neutral", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Flaky article", "Body");

    const fetchMock = stubFetch(
      async () => new Response("internal error", { status: 500 }),
    );

    const firstRun = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });
    // Each failing batch is retried once per cycle.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(firstRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    let after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("PENDING");
    expect(after.aiScoreAttempts).toBe(1);

    const secondRun = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(secondRun).toEqual({ processed: 0, failed: 1, skipped: 0 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("PENDING");
    expect(after.aiScoreAttempts).toBe(2);

    const thirdRun = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(thirdRun).toEqual({ processed: 0, failed: 0, skipped: 1 });
    after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("SKIPPED");
    expect(after.aiScoreAttempts).toBe(3);

    // No row means the scorer uses its neutral 0.5 importance.
    expect(await prisma.contentScore.count()).toBe(0);
  });

  it("sets needsRescore after success", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await prisma.userPreference.create({
      data: { userId: user.id, needsRescore: false },
    });
    await createItem(feed.id, "Fresh article", "Body");

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const preference = await prisma.userPreference.findUniqueOrThrow({
      where: { userId: user.id },
    });
    expect(preference.needsRescore).toBe(true);
  });

  it("builds a prompt for an item with empty description", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Title only", null);

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(result).toEqual({ processed: 1, failed: 0, skipped: 0 });
    const body = parseRequestBody(fetchMock.mock.calls[0][1]);
    expect(body.messages?.[0]?.role).toBe("system");
    const user = body.messages?.find((message) => message.role === "user");
    const payload = JSON.parse(String(user?.content)) as {
      items: Array<{ title: string; description?: string }>;
    };
    expect(payload.items[0]?.title).toBe("Title only");
    expect(payload.items[0]?.description ?? "").toBe("");

    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("DONE");
  });

  it("marks items SKIPPED when the endpoint rejects the request (4xx)", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Unsupported", "Body");

    const fetchMock = stubFetch(
      async () => new Response("model not supported", { status: 400 }),
    );
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
      openAIConfig,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ processed: 0, failed: 0, skipped: 1 });
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("SKIPPED");
  });

  it("leaves the queue untouched when AI scoring is disabled", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "Disabled", "Body");

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(
      { ...config, aiScoringEnabled: false },
      {
        fetchImpl: fetchImpl(fetchMock),
        openAIConfig,
      },
    );

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("PENDING");
  });

  it("leaves the queue untouched when there is no API key", async () => {
    const { feed } = await createTestUserWithFeed();
    const item = await createItem(feed.id, "No key", "Body");

    const fetchMock = stubFetch(async (_input, init) => chatResponse(init));
    const result = await processAiScoreQueue(config, {
      fetchImpl: fetchImpl(fetchMock),
    });

    expect(result).toEqual({ processed: 0, failed: 0, skipped: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    const after = await prisma.item.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.aiScoreStatus).toBe("PENDING");
  });
});
