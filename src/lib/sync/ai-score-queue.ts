import { getOpenAIConfig } from "@/lib/openai-categorizer";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { markNeedsRescoreMany } from "@/lib/scoring/dirty";
import { chatCompletionUsage } from "@/lib/usage/extract";
import { recordAiUsage } from "@/lib/usage/record";
import type { SyncConfig } from "./config";
import { mapWithConcurrency } from "./map-concurrency";
import {
  buildAiScoreMessages,
  parseAiScoreResponse,
  type AiScoreInput,
  type AiScoreResult,
} from "./ai-score-prompt";

/** Hard cap on items pulled into a single queue run. */
const QUEUE_HARD_LIMIT = 200;
/** Consecutive failed runs after which an item is given up on. */
const MAX_AI_SCORE_ATTEMPTS = 3;

export interface QueueResult {
  processed: number;
  failed: number;
  skipped: number;
}

export interface AiScoreQueueDeps {
  fetchImpl?: typeof fetch;
  openAIConfig?: { baseURL: string; apiKey: string; model: string };
}

/** Non-2xx response from the chat completions endpoint. Carries the status. */
export class AiScoreApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AiScoreApiError";
    this.status = status;
  }
}

interface PendingItem {
  id: string;
  title: string;
  description: string | null;
  contentHash: string;
  aiScoreAttempts: number;
  userId: string;
}

interface HashGroup {
  hash: string;
  title: string;
  description: string | null;
  items: PendingItem[];
}

interface RequestParams {
  baseURL: string;
  apiKey: string;
  model: string;
  fetchImpl: typeof fetch;
}

function emptyResult(): QueueResult {
  return { processed: 0, failed: 0, skipped: 0 };
}

function positiveInt(value: number, fallback: number): number {
  const parsed = Math.floor(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * A 4xx other than a timeout/rate limit means retrying the same request cannot
 * succeed (unsupported model/endpoint, bad payload), so items are skipped.
 */
function isUnsupportedStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Reads `choices[0].message.content`, throwing on any unexpected shape. */
function extractMessageContent(payload: unknown): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices)) {
    throw new Error("AI score response is missing a choices array");
  }

  const [first] = payload.choices;
  if (!isRecord(first) || !isRecord(first.message)) {
    throw new Error("AI score response is missing a message");
  }

  const content = first.message.content;
  if (typeof content !== "string") {
    throw new Error("AI score response is missing message content");
  }

  return content;
}

/**
 * Sends one scoring batch to `${baseURL}/chat/completions` and parses the
 * response. Parse and shape errors propagate to the caller so the whole batch
 * is retried; no partial result is ever returned.
 */
async function requestAiScores(
  items: AiScoreInput[],
  params: RequestParams,
): Promise<Map<number, AiScoreResult>> {
  const baseURL = params.baseURL.replace(/\/+$/, "");
  const response = await params.fetchImpl(`${baseURL}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model: params.model,
      messages: buildAiScoreMessages(items),
      temperature: 0,
    }),
  });

  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.text()).slice(0, 500);
    } catch {
      // The status alone is enough when the body cannot be read.
    }
    throw new AiScoreApiError(
      `AI score request failed with status ${response.status}${
        detail ? `: ${detail}` : ""
      }`,
      response.status,
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("AI score response was not valid JSON");
  }

  // The upstream already billed this request: record it before parsing, so a
  // malformed body (which triggers the retry) still leaves a usage trace.
  await recordAiUsage({
    kind: "AI_SCORE",
    model: params.model,
    ...chatCompletionUsage(payload),
  });

  const content = extractMessageContent(payload);
  return parseAiScoreResponse(
    content,
    items.map((item) => item.index),
  );
}

/**
 * Retries a failed batch once. Explicit unsupported 4xx responses are not
 * retried because the same request cannot succeed.
 */
async function requestAiScoresWithRetry(
  items: AiScoreInput[],
  params: RequestParams,
): Promise<Map<number, AiScoreResult>> {
  try {
    return await requestAiScores(items, params);
  } catch (error) {
    if (error instanceof AiScoreApiError && isUnsupportedStatus(error.status)) {
      throw error;
    }
    return requestAiScores(items, params);
  }
}

/**
 * Re-opens items whose cached importance was produced by a different model so
 * they are rescored with the current one (spec §5.5). Idempotent and safe under
 * concurrent workers: only rows still `DONE` with an old-model cache are
 * flipped back to `PENDING`.
 */
async function reconcileAiScoreModels(model: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "item" AS i
    SET "ai_score_status" = 'PENDING'::"AIScoreStatus",
        "ai_score_attempts" = 0
    FROM "content_score" AS cs
    WHERE i."content_hash" = cs."hash"
      AND i."ai_score_status" = 'DONE'::"AIScoreStatus"
      AND btrim(cs."model") <> ${model}
  `;
}

/**
 * Increments `aiScoreAttempts` for every item in the failed batches and marks
 * items `SKIPPED` once they reach the attempt limit.
 */
async function recordFailures(
  groups: HashGroup[],
  result: QueueResult,
): Promise<void> {
  const retryIds: string[] = [];
  const skipIds: string[] = [];

  for (const item of groups.flatMap((group) => group.items)) {
    if (item.aiScoreAttempts + 1 >= MAX_AI_SCORE_ATTEMPTS) {
      skipIds.push(item.id);
    } else {
      retryIds.push(item.id);
    }
  }

  if (retryIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: retryIds } },
      data: { aiScoreAttempts: { increment: 1 } },
    });
    result.failed += retryIds.length;
  }

  if (skipIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: skipIds } },
      data: {
        aiScoreAttempts: { increment: 1 },
        aiScoreStatus: "SKIPPED",
      },
    });
    result.skipped += skipIds.length;
  }
}

/**
 * Drains a slice of the pending AI importance queue.
 *
 * Items are pulled `PENDING` only, capped at `aiScoreMaxItemsPerCycle` (and a
 * hard 200-item ceiling) and deduplicated by `contentHash`. A cache hit whose
 * model matches marks every item sharing the hash `DONE` without an API call;
 * a cache row from another model is overwritten. Misses are scored in batches
 * of up to `aiScoreBatchSize` unique contents with `aiScoreConcurrency` requests
 * in flight at `temperature: 0`. Successful batches upsert `ContentScore`, mark
 * every same-hash item `DONE`, and flag their owners for rescoring. A failed
 * batch is retried once; failures increment `aiScoreAttempts` and the third
 * failure marks the items `SKIPPED` (importance then falls back to the neutral
 * 0.5 because no `ContentScore` row exists). Explicit unsupported 4xx responses
 * skip immediately. Returns early, leaving the queue untouched, when AI scoring
 * is disabled, no API key is configured, or the resolved model is blank. Before
 * processing, items whose cached score came from another model are reset to
 * `PENDING` (spec §5.5).
 */
export async function processAiScoreQueue(
  config: SyncConfig,
  deps: AiScoreQueueDeps = {},
): Promise<QueueResult> {
  const result = emptyResult();

  if (!config.aiScoringEnabled) {
    return result;
  }

  const openAIConfig = deps.openAIConfig ?? (await getOpenAIConfig());
  if (!openAIConfig || !openAIConfig.apiKey) {
    return result;
  }

  // A blank model (after fallback and trimming) means "not configured": leave
  // the queue untouched instead of sending `model: ""` and permanently skipping
  // items after the provider's 4xx responses.
  const model = (config.aiScoreModel || openAIConfig.model).trim();
  if (model === "") {
    return result;
  }

  await reconcileAiScoreModels(model);

  const queueLimit = Math.min(
    positiveInt(config.aiScoreMaxItemsPerCycle, QUEUE_HARD_LIMIT),
    QUEUE_HARD_LIMIT,
  );
  const batchSize = positiveInt(config.aiScoreBatchSize, 10);
  const fetchImpl = deps.fetchImpl ?? fetch;

  const rows = await prisma.item.findMany({
    where: { aiScoreStatus: "PENDING" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: queueLimit,
    select: {
      id: true,
      title: true,
      description: true,
      contentHash: true,
      aiScoreAttempts: true,
      feed: { select: { userId: true } },
    },
  });

  if (rows.length === 0) {
    return result;
  }

  // Legacy rows may predate content hashing; derive and persist a stable hash.
  const items: PendingItem[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    contentHash: row.contentHash ?? hashContent(row.title, row.description),
    aiScoreAttempts: row.aiScoreAttempts,
    userId: row.feed.userId,
  }));

  const missingHashes = items.filter(
    (item, index) => rows[index].contentHash === null,
  );
  if (missingHashes.length > 0) {
    await Promise.all(
      missingHashes.map((item) =>
        prisma.item.update({
          where: { id: item.id },
          data: { contentHash: item.contentHash },
        }),
      ),
    );
  }

  const groups = new Map<string, HashGroup>();
  for (const item of items) {
    const existing = groups.get(item.contentHash);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.set(item.contentHash, {
        hash: item.contentHash,
        title: item.title,
        description: item.description,
        items: [item],
      });
    }
  }

  const hashes = [...groups.keys()];
  const cached = await prisma.contentScore.findMany({
    where: { hash: { in: hashes } },
  });
  const cacheByHash = new Map(cached.map((row) => [row.hash, row]));

  const hits: HashGroup[] = [];
  const misses: HashGroup[] = [];
  for (const group of groups.values()) {
    const row = cacheByHash.get(group.hash);
    if (row && row.model.trim() === model) {
      hits.push(group);
    } else {
      misses.push(group);
    }
  }

  if (hits.length > 0) {
    const hitHashes = hits.map((group) => group.hash);
    await prisma.item.updateMany({
      where: { contentHash: { in: hitHashes }, aiScoreStatus: "PENDING" },
      data: { aiScoreStatus: "DONE" },
    });
    result.processed += hits.reduce(
      (count, group) => count + group.items.length,
      0,
    );
  }

  const batches: HashGroup[][] = [];
  for (let index = 0; index < misses.length; index += batchSize) {
    batches.push(misses.slice(index, index + batchSize));
  }

  const requestParams: RequestParams = {
    baseURL: openAIConfig.baseURL,
    apiKey: openAIConfig.apiKey,
    model,
    fetchImpl,
  };

  await mapWithConcurrency(
    batches,
    config.aiScoreConcurrency,
    async (batch): Promise<void> => {
      const batchHashes = batch.map((group) => group.hash);
      const inputs: AiScoreInput[] = batch.map((group, index) => ({
        index: index + 1,
        title: group.title,
        description: group.description,
      }));

      try {
        const scores = await requestAiScoresWithRetry(inputs, requestParams);

        // Validate every input before writing so a malformed response never
        // leaves a partial batch behind.
        const resolved = inputs.map((input, index) => {
          const score = scores.get(input.index);
          if (!score) {
            throw new Error("AI score response is missing an item");
          }
          return { group: batch[index], score };
        });

        for (const { group, score } of resolved) {
          await prisma.contentScore.upsert({
            where: { hash: group.hash },
            create: {
              hash: group.hash,
              model,
              importance: score.importance,
              reason: score.reason ?? null,
            },
            update: {
              model,
              importance: score.importance,
              reason: score.reason ?? null,
              createdAt: new Date(),
            },
          });
        }

        await prisma.item.updateMany({
          where: {
            contentHash: { in: batchHashes },
            aiScoreStatus: "PENDING",
          },
          data: { aiScoreStatus: "DONE" },
        });

        await markNeedsRescoreMany(
          batch.flatMap((group) => group.items.map((item) => item.userId)),
        );

        result.processed += batch.reduce(
          (count, group) => count + group.items.length,
          0,
        );
      } catch (error) {
        if (
          error instanceof AiScoreApiError &&
          isUnsupportedStatus(error.status)
        ) {
          const skippedItems = batch.flatMap((group) => group.items);
          await prisma.item.updateMany({
            where: {
              id: { in: skippedItems.map((item) => item.id) },
              aiScoreStatus: "PENDING",
            },
            data: { aiScoreStatus: "SKIPPED" },
          });
          result.skipped += skippedItems.length;
          return;
        }

        await recordFailures(batch, result);
      }
    },
  );

  return result;
}
