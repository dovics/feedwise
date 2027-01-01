import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { hashContent, pickDedupKey } from "@/lib/scoring/content";
import { markNeedsRescoreMany } from "@/lib/scoring/dirty";
import { getSyncConfig, type SyncConfig } from "./config";
import {
  fetchFeedWithFallbacks,
  type CandidateAttempt,
  type ParsedItem,
} from "./feed-candidates";
import type { FeedErrorDetailEntry } from "@/types/feed";

/** Priority assigned to freshly published items under cold start (7.5). */
const COLD_START_PRIORITY = 0.575;

const BASE_BACKOFF_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const MAX_ERROR_LENGTH = 1000;

export interface SyncFeedResult {
  status: "new" | "not_modified" | "error";
  newItems: number;
  userIds: string[];
  error?: string;
}

export interface SyncFeedOptions {
  /** Clock injection point for deterministic tests. */
  now?: Date;
  /** Overrides the database-backed sync config. */
  config?: SyncConfig;
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function parsePubDate(item: ParsedItem): Date | null {
  const raw = item.isoDate || item.pubDate;
  if (!raw) {
    return null;
  }

  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function compileTitleFilter(pattern: string | null): RegExp | null {
  if (!pattern) {
    return null;
  }

  try {
    return new RegExp(pattern, "i");
  } catch {
    // An invalid user-supplied regex is ignored rather than blocking the feed.
    return null;
  }
}

/**
 * Enforces `maxItemsPerFeed` for one feed by deleting its oldest rows beyond
 * the cap. "Oldest" is `pubDate` when present and `createdAt` otherwise — the
 * two are coalesced in SQL so undated items sort by insertion time instead of
 * being lumped at one end.
 *
 * Bookmarked items are exempt: they are never evicted and do not consume the
 * cap, so a saved article cannot be dropped by a routine sync.
 *
 * Cache rows (embeddings / scores) that only the evicted items referenced are
 * deleted immediately; `cleanupOrphanCaches` would eventually collect them, but
 * waiting up to 30 days for rows that can never be hit again is wasteful.
 * Returns the number of deleted items.
 */
async function trimFeedToCap(feedId: string, cap: number): Promise<number> {
  // Bookmarked ("save for later") items are pinned: they neither count towards
  // the cap nor get evicted, otherwise the cap would silently delete something
  // the user explicitly asked to keep. This mirrors the retention cleanup.
  const survivors = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id"
    FROM "item"
    WHERE "feed_id" = ${feedId}
      AND "bookmarked" = false
    ORDER BY COALESCE("pub_date", "created_at") DESC, "id" DESC
    LIMIT ${cap}
  `;

  const evicted = await prisma.item.findMany({
    where: {
      feedId,
      bookmarked: false,
      ...(survivors.length > 0 ? { id: { notIn: survivors.map((row) => row.id) } } : {}),
    },
    select: { id: true, contentHash: true },
  });
  if (evicted.length === 0) {
    return 0;
  }

  const evictedHashes = [...new Set(
    evicted.map((row) => row.contentHash).filter((hash): hash is string => hash !== null),
  )];

  await prisma.item.deleteMany({ where: { id: { in: evicted.map((row) => row.id) } } });

  if (evictedHashes.length > 0) {
    const stillReferenced = new Set(
      (
        await prisma.item.findMany({
          where: { contentHash: { in: evictedHashes } },
          select: { contentHash: true },
          distinct: ["contentHash"],
        })
      ).map((row) => row.contentHash),
    );
    const orphaned = evictedHashes.filter((hash) => !stillReferenced.has(hash));
    if (orphaned.length > 0) {
      await prisma.contentEmbedding.deleteMany({ where: { hash: { in: orphaned } } });
      await prisma.contentScore.deleteMany({ where: { hash: { in: orphaned } } });
    }
  }

  return evicted.length;
}

/**
 * Records a failed sync attempt and schedules the next one with exponential
 * backoff: `5min * 2^priorFailures`, capped at 6 hours. The prior count is used
 * so the first failure waits 5 minutes.
 *
 * `lastError` stays a short human-readable summary; `lastErrorDetail` keeps the
 * full per-candidate list (untruncated) for the settings page and diagnostics.
 * The success timestamps (`lastFetchedAt` / `lastSuccessAt` / `lastSuccessUrl`)
 * are deliberately left alone so the last good sync stays visible.
 */
async function recordFailure(
  feedId: string,
  priorFailures: number,
  now: Date,
  message: string,
  attempts: readonly CandidateAttempt[],
): Promise<SyncFeedResult> {
  const summary = message.slice(0, MAX_ERROR_LENGTH);
  const detail: FeedErrorDetailEntry[] = attempts
    .filter((attempt) => !attempt.ok)
    .map((attempt) => ({
      url: attempt.url,
      error: attempt.error ?? "unknown error",
      ...(attempt.status !== undefined ? { status: attempt.status } : {}),
    }));
  const backoffMs = Math.min(
    BASE_BACKOFF_MS * 2 ** priorFailures,
    MAX_BACKOFF_MS,
  );

  await prisma.feed.update({
    where: { id: feedId },
    data: {
      consecutiveFailures: priorFailures + 1,
      nextFetchAt: new Date(now.getTime() + backoffMs),
      lastAttemptAt: now,
      lastErrorAt: now,
      lastError: summary,
      lastErrorDetail:
        detail.length > 0
          ? (detail as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
    },
  });

  return { status: "error", newItems: 0, userIds: [], error: summary };
}

/**
 * Fetches and persists a single feed. Shared by the worker and the manual
 * refresh API so both paths dedup, schedule, and flag rescoring identically.
 *
 * New items are inserted with `PENDING` embedding/AI statuses and the cold
 * start priority. When at least one item is inserted, the owning user's
 * existing preference row is flagged for rescoring.
 */
export async function syncFeed(
  feedId: string,
  options: SyncFeedOptions = {},
): Promise<SyncFeedResult> {
  const now = options.now ?? new Date();
  const config = options.config ?? (await getSyncConfig());

  const feed = await prisma.feed.findUnique({ where: { id: feedId } });
  if (!feed) {
    return {
      status: "error",
      newItems: 0,
      userIds: [],
      error: `Feed ${feedId} not found`,
    };
  }

  const outcome = await fetchFeedWithFallbacks(
    feed.url,
    feed.fallbackUrls ?? [],
    { etag: feed.etag, lastModified: feed.lastModified },
  );
  if (!outcome.success) {
    return recordFailure(
      feed.id,
      feed.consecutiveFailures,
      now,
      outcome.error,
      outcome.attempts,
    );
  }

  const fetched = outcome.success;
  const parsedItems = fetched.parsedItems;

  if (fetched.status === 304) {
    // A 304 proves the feed is unchanged and reachable, so it counts as a
    // successful fetch: both success timestamps and the URL move forward.
    await prisma.feed.update({
      where: { id: feed.id },
      data: {
        lastFetchedAt: now,
        lastAttemptAt: now,
        lastSuccessAt: now,
        lastSuccessUrl: fetched.usedUrl,
        nextFetchAt: addMinutes(now, config.intervalMinutes),
        consecutiveFailures: 0,
        lastError: null,
        lastErrorDetail: Prisma.DbNull,
      },
    });
    return { status: "not_modified", newItems: 0, userIds: [] };
  }

  const titleFilter = compileTitleFilter(feed.titleFilter);
  const existing = await prisma.item.findMany({
    where: { feedId: feed.id },
    select: { guid: true, link: true },
  });

  const knownGuids = new Set<string>();
  const knownLinks = new Set<string>();
  for (const item of existing) {
    if (item.guid) {
      knownGuids.add(item.guid);
    }
    if (item.link) {
      knownLinks.add(item.link);
    }
  }

  const toCreate: Prisma.ItemCreateManyInput[] = [];

  for (const rawItem of parsedItems) {
    const title = (rawItem.title ?? "").trim();
    if (title === "") {
      continue;
    }
    if (titleFilter?.test(title)) {
      continue;
    }

    const link = rawItem.link?.trim() || null;
    const pubDate = parsePubDate(rawItem);
    const guid = pickDedupKey({
      guid: rawItem.guid,
      id: rawItem.id,
      link,
      title,
      pubDate,
    });

    if (knownGuids.has(guid) || (link !== null && knownLinks.has(link))) {
      continue;
    }

    knownGuids.add(guid);
    if (link !== null) {
      knownLinks.add(link);
    }

    const description =
      rawItem.contentSnippet || rawItem.content || rawItem.description || null;

    toCreate.push({
      feedId: feed.id,
      title,
      link,
      description,
      pubDate,
      guid,
      contentHash: hashContent(title, description),
      read: feed.defaultReadStatus,
      embeddingStatus: "PENDING",
      aiScoreStatus: "PENDING",
      priorityScore: COLD_START_PRIORITY,
    });
  }

  const created = await prisma.item.createMany({
    data: toCreate,
    skipDuplicates: true,
  });

  // Keep the feed bounded. Runs before the feed row update so a trim failure
  // still records the fetch; the count is logged rather than returned because
  // callers only report how many items were added.
  const cap = Math.max(1, Math.floor(config.maxItemsPerFeed));
  const evicted = await trimFeedToCap(feed.id, cap);
  if (evicted > 0) {
    console.log(
      `[sync] feed ${feed.id} trimmed ${evicted} item(s) over the ${cap} cap`,
    );
  }

  await prisma.feed.update({
    where: { id: feed.id },
    data: {
      // Only the primary address owns the stored validators; a successful
      // fallback must not overwrite them with another server's values.
      etag: fetched.usedPrimary ? (fetched.etag ?? feed.etag) : feed.etag,
      lastModified: fetched.usedPrimary
        ? (fetched.lastModified ?? feed.lastModified)
        : feed.lastModified,
      lastFetchedAt: now,
      lastAttemptAt: now,
      lastSuccessAt: now,
      lastSuccessUrl: fetched.usedUrl,
      nextFetchAt: addMinutes(now, config.intervalMinutes),
      consecutiveFailures: 0,
      lastError: null,
      lastErrorDetail: Prisma.DbNull,
    },
  });

  const userIds = created.count > 0 ? [feed.userId] : [];
  if (userIds.length > 0) {
    await markNeedsRescoreMany(userIds);
  }

  return { status: "new", newItems: created.count, userIds };
}
