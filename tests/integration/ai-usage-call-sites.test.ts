import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { categorizeFeed } from "@/lib/openai-categorizer";
import { generateDailySummary } from "@/lib/summary-generator";
import { DEFAULT_SYNC_CONFIG, type SyncConfig } from "@/lib/sync/config";
import { processAiScoreQueue } from "@/lib/sync/ai-score-queue";
import { processEmbeddingQueue } from "@/lib/sync/embedding-queue";
import { buildEmbeddingCacheKey } from "@/lib/sync/embedding-key";
import { createTestUserWithFeed, resetDatabase } from "../helpers/db";

const CHAT_MODEL = "usage-chat-model";
const EMBEDDING_MODEL = "usage-embedding-model";
const BASE_URL = "https://usage.test/v1";

const aiScoreConfig: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  aiScoringEnabled: true,
  aiScoreModel: CHAT_MODEL,
  aiScoreBatchSize: 10,
  aiScoreConcurrency: 1,
  aiScoreMaxItemsPerCycle: 200,
};

const embeddingConfig: SyncConfig = {
  ...DEFAULT_SYNC_CONFIG,
  embeddingEnabled: true,
  embeddingModel: EMBEDDING_MODEL,
};

/** A chat completion body with `usage` omitted unless the test supplies it. */
function chatBody(usage?: {
  prompt_tokens?: number;
  completion_tokens?: number;
}): string {
  return JSON.stringify({
    choices: [{ message: { role: "assistant", content: "[]" } }],
    ...(usage ? { usage } : {}),
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function createPendingItem(feedId: string, title: string) {
  return prisma.item.create({
    data: {
      feedId,
      title,
      description: "Body",
      contentHash: hashContent(title, "Body"),
      aiScoreStatus: "PENDING",
      embeddingStatus: "PENDING",
    },
  });
}

/** Seeds the `SystemConfig` rows `getOpenAIConfig()` reads. */
async function configureOpenAI(model = CHAT_MODEL) {
  await prisma.systemConfig.createMany({
    data: [
      { key: "OPENAI_BASE_URL", value: BASE_URL },
      { key: "OPENAI_API_KEY", value: "usage-key" },
      { key: "OPENAI_MODEL", value: model },
    ],
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("AI usage collection", () => {
  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("AI score queue", () => {
    /** Answers a scoring request with one valid score per requested index. */
    function scoringFetch(usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
    }) {
      return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const payload = JSON.parse(
          String(body.messages?.find((m) => m.role === "user")?.content),
        ) as { items?: Array<{ index: number }> };
        const content = JSON.stringify({
          items: (payload.items ?? []).map((item) => ({
            index: item.index,
            importance: 70,
          })),
        });
        return jsonResponse({
          choices: [{ message: { role: "assistant", content } }],
          ...(usage ? { usage } : {}),
        });
      });
    }

    it("records prompt and completion tokens from the response usage", async () => {
      const { feed } = await createTestUserWithFeed();
      await createPendingItem(feed.id, "Scored article");

      await processAiScoreQueue(aiScoreConfig, {
        fetchImpl: scoringFetch({
          prompt_tokens: 321,
          completion_tokens: 45,
        }) as unknown as typeof fetch,
        openAIConfig: { baseURL: BASE_URL, apiKey: "k", model: CHAT_MODEL },
      });

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "AI_SCORE" },
      });
      expect(row).toMatchObject({
        model: CHAT_MODEL,
        calls: 1,
        inputTokens: 321,
        outputTokens: 45,
      });
    });

    it("counts the call with zero tokens when usage is absent", async () => {
      const { feed } = await createTestUserWithFeed();
      await createPendingItem(feed.id, "No usage article");

      await processAiScoreQueue(aiScoreConfig, {
        fetchImpl: scoringFetch() as unknown as typeof fetch,
        openAIConfig: { baseURL: BASE_URL, apiKey: "k", model: CHAT_MODEL },
      });

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "AI_SCORE" },
      });
      expect(row).toMatchObject({ calls: 1, inputTokens: 0, outputTokens: 0 });
    });

    it("does not record a failed request", async () => {
      const { feed } = await createTestUserWithFeed();
      await createPendingItem(feed.id, "Failing article");

      const fetchMock = vi.fn(
        async () => new Response("boom", { status: 500 }),
      );
      await processAiScoreQueue(aiScoreConfig, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        openAIConfig: { baseURL: BASE_URL, apiKey: "k", model: CHAT_MODEL },
      });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(await prisma.aiUsageDaily.count()).toBe(0);
    });
  });

  describe("Embedding queue", () => {
    it("records input tokens and zero output tokens", async () => {
      const { feed } = await createTestUserWithFeed();
      await createPendingItem(feed.id, "Embedded article");

      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string[] };
        return jsonResponse({
          data: (body.input ?? []).map((_, index) => ({
            index,
            embedding: [0.1, 0.2],
          })),
          usage: { prompt_tokens: 88, total_tokens: 88 },
        });
      });

      await processEmbeddingQueue(embeddingConfig, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        embeddingConfig: { baseURL: BASE_URL, apiKey: "k" },
      });

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "EMBEDDING" },
      });
      expect(row).toMatchObject({
        model: EMBEDDING_MODEL,
        calls: 1,
        inputTokens: 88,
        outputTokens: 0,
      });
      expect(row.model).not.toContain("|");
      expect(buildEmbeddingCacheKey(BASE_URL, EMBEDDING_MODEL)).toContain("|");
    });
  });

  describe("Daily summary (non-streaming)", () => {
    it("records SUMMARY usage under the configured chat model", async () => {
      await configureOpenAI();
      const { user, feed } = await createTestUserWithFeed({ tags: ["tech"] });
      await prisma.item.create({
        data: {
          feedId: feed.id,
          title: "Fresh article",
          description: "Body",
          read: false,
          pubDate: new Date(),
        },
      });

      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            choices: [{ message: { role: "assistant", content: "## 今日要点" } }],
            usage: { prompt_tokens: 1200, completion_tokens: 380 },
          }),
        ),
      );

      const result = await generateDailySummary(user.id, "zh");
      expect(result.success).toBe(true);

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "SUMMARY" },
      });
      expect(row).toMatchObject({
        model: CHAT_MODEL,
        calls: 1,
        inputTokens: 1200,
        outputTokens: 380,
      });
    });
  });

  describe("Feed categorization", () => {
    it("records CATEGORIZE usage", async () => {
      await configureOpenAI();

      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          jsonResponse({
            choices: [{ message: { role: "assistant", content: "技术，开发" } }],
            usage: { prompt_tokens: 640, completion_tokens: 12 },
          }),
        ),
      );

      const tags = await categorizeFeed({
        url: "https://example.com/feed.xml",
        title: "Example feed",
      });
      expect(tags).toEqual(["技术", "开发"]);

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "CATEGORIZE" },
      });
      expect(row).toMatchObject({
        model: CHAT_MODEL,
        calls: 1,
        inputTokens: 640,
        outputTokens: 12,
      });
    });
  });
});
