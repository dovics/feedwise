import { getOpenAIConfig } from "@/lib/openai-categorizer";
import { prisma } from "@/lib/prisma";
import { hashContent } from "@/lib/scoring/content";
import { markNeedsRescoreMany } from "@/lib/scoring/dirty";
import type { SyncConfig } from "./config";
import { mapWithConcurrency } from "./map-concurrency";
import { EmbeddingApiError, embedTexts } from "./openai-client";

/** Maximum number of pending items pulled into a single queue run. */
const QUEUE_LIMIT = 256;
/** Maximum number of inputs per `/embeddings` request. */
const EMBEDDING_BATCH_SIZE = 64;
/** Maximum number of in-flight `/embeddings` requests. */
const EMBEDDING_CONCURRENCY = 2;
/** Attempts after which an item is given up on. */
const MAX_EMBEDDING_ATTEMPTS = 3;

export interface QueueResult {
  processed: number;
  failed: number;
  skipped: number;
}

export interface EmbeddingQueueDeps {
  fetchImpl?: typeof fetch;
  openAIConfig?: { baseURL: string; apiKey: string; model: string };
}

interface PendingItem {
  id: string;
  title: string;
  description: string | null;
  contentHash: string;
  embeddingAttempts: number;
  userId: string;
}

interface HashGroup {
  hash: string;
  text: string;
  items: PendingItem[];
}

function emptyResult(): QueueResult {
  return { processed: 0, failed: 0, skipped: 0 };
}

/**
 * Title plus description is the canonical text for an embedding. A missing or
 * blank description degrades to the title alone instead of producing a
 * trailing separator.
 */
function buildEmbeddingText(
  title: string,
  description: string | null,
): string {
  const trimmed = description?.trim();
  return trimmed ? `${title}\n\n${trimmed}` : title;
}

/**
 * A 4xx other than a timeout/rate limit means retrying the same request cannot
 * succeed (unsupported model/endpoint, bad payload), so the item is skipped.
 */
function isUnsupportedStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function recordFailures(
  groups: HashGroup[],
  result: QueueResult,
): Promise<void> {
  const retryIds: string[] = [];
  const skipIds: string[] = [];

  for (const item of groups.flatMap((group) => group.items)) {
    if (item.embeddingAttempts + 1 >= MAX_EMBEDDING_ATTEMPTS) {
      skipIds.push(item.id);
    } else {
      retryIds.push(item.id);
    }
  }

  if (retryIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: retryIds } },
      data: { embeddingAttempts: { increment: 1 } },
    });
    result.failed += retryIds.length;
  }

  if (skipIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: skipIds } },
      data: {
        embeddingAttempts: { increment: 1 },
        embeddingStatus: "SKIPPED",
      },
    });
    result.skipped += skipIds.length;
  }
}

/**
 * Drains a slice of the pending embedding queue.
 *
 * Items are pulled `PENDING` only, capped at 256 per run and deduplicated by
 * `contentHash`. A cache hit marks every item sharing the hash `DONE` without
 * an API call; a cache row from a different model is overwritten. Misses are
 * embedded in batches of up to 64 inputs with two requests in flight. Failed
 * batches increment `embeddingAttempts` and are skipped after three attempts;
 * explicit 4xx responses skip immediately. Returns early, leaving the queue
 * untouched, when embeddings are disabled or no API key is configured.
 */
export async function processEmbeddingQueue(
  config: SyncConfig,
  deps: EmbeddingQueueDeps = {},
): Promise<QueueResult> {
  const result = emptyResult();

  if (!config.embeddingEnabled) {
    return result;
  }

  const openAIConfig = deps.openAIConfig ?? (await getOpenAIConfig());
  if (!openAIConfig || !openAIConfig.apiKey) {
    return result;
  }

  // The embedding model is configured separately from the chat model stored in
  // `openAIConfig`; only its base URL and key are reused here.
  const embeddingModel = config.embeddingModel;

  const rows = await prisma.item.findMany({
    where: { embeddingStatus: "PENDING" },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: QUEUE_LIMIT,
    select: {
      id: true,
      title: true,
      description: true,
      contentHash: true,
      embeddingAttempts: true,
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
    embeddingAttempts: row.embeddingAttempts,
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
        text: buildEmbeddingText(item.title, item.description),
        items: [item],
      });
    }
  }

  const hashes = [...groups.keys()];
  const cached = await prisma.contentEmbedding.findMany({
    where: { hash: { in: hashes } },
  });
  const cacheByHash = new Map(cached.map((row) => [row.hash, row]));

  const hits: HashGroup[] = [];
  const misses: HashGroup[] = [];
  for (const group of groups.values()) {
    const row = cacheByHash.get(group.hash);
    if (row && row.model === embeddingModel) {
      hits.push(group);
    } else {
      misses.push(group);
    }
  }

  if (hits.length > 0) {
    const hitHashes = hits.map((group) => group.hash);
    await prisma.item.updateMany({
      where: {
        contentHash: { in: hitHashes },
        embeddingStatus: "PENDING",
      },
      data: { embeddingStatus: "DONE" },
    });
    result.processed += hits.reduce(
      (count, group) => count + group.items.length,
      0,
    );
  }

  const batches: HashGroup[][] = [];
  for (let index = 0; index < misses.length; index += EMBEDDING_BATCH_SIZE) {
    batches.push(misses.slice(index, index + EMBEDDING_BATCH_SIZE));
  }

  await mapWithConcurrency(
    batches,
    EMBEDDING_CONCURRENCY,
    async (batch): Promise<void> => {
      const batchHashes = batch.map((group) => group.hash);
      try {
        const embeddings = await embedTexts(
          batch.map((group) => group.text),
          {
            baseURL: openAIConfig.baseURL,
            apiKey: openAIConfig.apiKey,
            model: embeddingModel,
            fetchImpl: deps.fetchImpl,
          },
        );

        for (let index = 0; index < batch.length; index += 1) {
          const group = batch[index];
          await prisma.contentEmbedding.upsert({
            where: { hash: group.hash },
            create: {
              hash: group.hash,
              model: embeddingModel,
              embedding: embeddings[index],
            },
            update: {
              model: embeddingModel,
              embedding: embeddings[index],
              createdAt: new Date(),
            },
          });
        }

        await prisma.item.updateMany({
          where: {
            contentHash: { in: batchHashes },
            embeddingStatus: "PENDING",
          },
          data: { embeddingStatus: "DONE" },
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
          error instanceof EmbeddingApiError &&
          isUnsupportedStatus(error.status)
        ) {
          const skippedItems = batch.flatMap((group) => group.items);
          await prisma.item.updateMany({
            where: {
              id: { in: skippedItems.map((item) => item.id) },
              embeddingStatus: "PENDING",
            },
            data: { embeddingStatus: "SKIPPED" },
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
