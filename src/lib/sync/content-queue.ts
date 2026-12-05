import { prisma } from "@/lib/prisma";
import type { SyncConfig } from "./config";
import {
  extractArticle,
  isBlockedHost,
  parseHostBlocklist,
} from "./content-extract";
import { mapWithConcurrency } from "./map-concurrency";

/** Items pulled into a single queue run when the config value is unusable. */
const DEFAULT_QUEUE_LIMIT = 100;
/** Article fetches in flight at once. */
const FETCH_CONCURRENCY = 3;
/** Failed attempts after which an item is given up on (mirrors embeddings). */
const MAX_CONTENT_ATTEMPTS = 3;

export interface QueueResult {
  processed: number;
  failed: number;
  skipped: number;
}

export interface ContentQueueDeps {
  fetchImpl?: typeof fetch;
  /**
   * Host blocklist override. When `undefined` the queue reads
   * `SyncConfig.contentFetchHostBlocklist` (which merges DB → env → default).
   */
  hostBlocklist?: string;
}

interface PendingItem {
  id: string;
  link: string;
  contentAttempts: number;
}

function positiveInt(value: number, fallback: number): number {
  const parsed = Math.floor(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function markSkipped(ids: string[]): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  await prisma.item.updateMany({
    where: { id: { in: ids }, contentStatus: "PENDING" },
    data: { contentStatus: "SKIPPED" },
  });
}

async function recordFailures(items: PendingItem[], result: QueueResult): Promise<void> {
  const retryIds: string[] = [];
  const skipIds: string[] = [];

  for (const item of items) {
    // `contentAttempts` counts finished attempts; the one just made is +1.
    if (item.contentAttempts + 1 >= MAX_CONTENT_ATTEMPTS) {
      skipIds.push(item.id);
    } else {
      retryIds.push(item.id);
    }
  }

  if (retryIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: retryIds } },
      data: { contentAttempts: { increment: 1 } },
    });
    result.failed += retryIds.length;
  }

  if (skipIds.length > 0) {
    await prisma.item.updateMany({
      where: { id: { in: skipIds } },
      data: {
        contentAttempts: { increment: 1 },
        contentStatus: "SKIPPED",
      },
    });
    result.skipped += skipIds.length;
  }
}

/**
 * Drains a slice of the pending full-article queue (R7).
 *
 * Items are pulled `PENDING` with a non-null `link`, oldest first, capped at
 * `contentFetchMaxItemsPerCycle` (default 100). Each item is fetched and
 * extracted at up to three in flight; the sanitized HTML is stored in
 * `content` and the item is marked `DONE`, stamping `contentFetchedAt` only on
 * that first success. `description` and `contentHash` are never written: the
 * hash is the cross-user embedding/AI cache key.
 *
 * Links whose host matches the blocklist are marked `SKIPPED` without a
 * request. A failed fetch or an unreadable page increments `contentAttempts`
 * and, on the third failure, marks the item `SKIPPED` — the same give-up rule
 * the embedding queue uses. Returns early when content fetching is disabled.
 */
export async function processContentQueue(
  config: SyncConfig,
  deps: ContentQueueDeps = {},
): Promise<QueueResult> {
  const result: QueueResult = { processed: 0, failed: 0, skipped: 0 };

  if (!config.contentFetchEnabled) {
    return result;
  }

  const blocklist = parseHostBlocklist(
    deps.hostBlocklist ?? config.contentFetchHostBlocklist,
  );
  const limit = positiveInt(config.contentFetchMaxItemsPerCycle, DEFAULT_QUEUE_LIMIT);
  const fetchImpl = deps.fetchImpl ?? fetch;

  const rows = await prisma.item.findMany({
    where: { contentStatus: "PENDING", link: { not: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true, link: true, contentAttempts: true },
  });

  if (rows.length === 0) {
    return result;
  }

  const candidates: PendingItem[] = [];
  const blockedIds: string[] = [];
  for (const row of rows) {
    const link = row.link;
    if (!link || link.trim() === "") {
      // Defensive: the query already excludes null, but an empty string would
      // still be un-fetchable and should not burn attempts.
      blockedIds.push(row.id);
      continue;
    }
    if (isBlockedHost(link, blocklist)) {
      blockedIds.push(row.id);
      continue;
    }
    candidates.push({ id: row.id, link, contentAttempts: row.contentAttempts });
  }

  await markSkipped(blockedIds);
  result.skipped += blockedIds.length;

  await mapWithConcurrency(candidates, FETCH_CONCURRENCY, async (item): Promise<void> => {
    const extracted = await extractArticle(item.link, { fetchImpl });

    if (!extracted) {
      await recordFailures([item], result);
      return;
    }

    // Guard on PENDING so a concurrent run cannot flip a row that was already
    // finalized. `contentFetchedAt` is only written on this transition.
    await prisma.item.updateMany({
      where: { id: item.id, contentStatus: "PENDING" },
      data: {
        content: extracted.html,
        contentStatus: "DONE",
        contentFetchedAt: new Date(),
      },
    });
    result.processed += 1;
  });

  return result;
}
