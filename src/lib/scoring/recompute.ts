import { prisma } from "@/lib/prisma";
import type { SyncConfig } from "@/lib/sync/config";
import { getScoringConfig } from "./config";
import { aggregateEventSignals, aggregateTagSignals } from "./events";
import { decay } from "./math";
import { buildPreferenceVector } from "./preference";
import { computeItemScore } from "./score";

const MS_PER_DAY = 86_400_000;
/** Number of rows per raw `UPDATE ... FROM (VALUES ...)` statement. */
const SCORE_UPDATE_CHUNK_SIZE = 500;
/** Neutral AI importance used when no matching `ContentScore` exists. */
const NEUTRAL_AI_IMPORTANCE = 0.5;

interface EventRow {
  type: string;
  createdAt: Date;
}

interface EventGroup {
  contentHash: string | null;
  feedId: string;
  tags: string[];
  events: EventRow[];
}

interface PreferenceSignalWithTags {
  weight: number;
  embedding: number[] | null;
  tags: string[];
}

interface ScoreUpdate {
  id: string;
  priority: number;
  updatedAt: Date;
}

function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * MS_PER_DAY);
}

function ageInDays(from: Date, now: Date): number {
  return (now.getTime() - from.getTime()) / MS_PER_DAY;
}

function addHash(hashes: Set<string>, hash: string | null): void {
  if (hash !== null && hash !== "") {
    hashes.add(hash);
  }
}

/**
 * Resolves the model that produced `ContentScore` rows: the configured AI
 * score model, falling back to the `OPENAI_MODEL` system setting.
 */
async function resolveAiScoreModel(config: SyncConfig): Promise<string> {
  const configured = config.aiScoreModel.trim();
  if (configured !== "") {
    return configured;
  }

  const row = await prisma.systemConfig.findUnique({
    where: { key: "OPENAI_MODEL" },
    select: { value: true },
  });
  return row?.value.trim() ?? "";
}

/**
 * Writes priority scores with a single parameterized raw statement per chunk.
 * `UPDATE ... FROM (VALUES ...)` keeps this to one round trip per 500 items.
 */
async function writeItemScores(updates: ScoreUpdate[]): Promise<void> {
  for (
    let start = 0;
    start < updates.length;
    start += SCORE_UPDATE_CHUNK_SIZE
  ) {
    const chunk = updates.slice(start, start + SCORE_UPDATE_CHUNK_SIZE);
    const valueRows: string[] = [];
    const parameters: Array<string | number | Date> = [];

    chunk.forEach((update, index) => {
      const offset = index * 3;
      valueRows.push(
        `($${offset + 1}::text, $${offset + 2}::double precision, $${offset + 3}::timestamptz)`,
      );
      parameters.push(update.id, update.priority, update.updatedAt);
    });

    await prisma.$executeRawUnsafe(
      `UPDATE "item" AS i
          SET "priority_score" = v."priority_score",
              "score_updated_at" = v."score_updated_at"
         FROM (VALUES ${valueRows.join(", ")})
              AS v("id", "priority_score", "score_updated_at")
        WHERE i."id" = v."id"`,
      ...parameters,
    );
  }
}

/**
 * Recomputes a user's preference vector, tag preferences and priority scores.
 *
 * Ratings and events from the last `config.ratingLookbackDays` feed the
 * preference vector and tag preferences. Only items published (or created,
 * when `pubDate` is missing) within `config.scoreWindowDays` are rescored;
 * older items keep their existing score. Embeddings and AI importance are read
 * from the shared caches by `contentHash` and current model, so missing or
 * model-mismatched cache rows degrade to "no vector" and the neutral AI value
 * instead of failing.
 *
 * After a successful run the user's `needsRescore` flag is cleared and
 * `lastScoredAt` is set to `now`.
 */
export async function recomputeUserScores(
  userId: string,
  config: SyncConfig,
  now: Date = new Date(),
): Promise<{ scored: number }> {
  const lookbackStart = cutoff(now, config.ratingLookbackDays);
  const windowStart = cutoff(now, config.scoreWindowDays);

  const [ratings, events, items, feeds, preferenceSnapshot, aiModel] =
    await Promise.all([
    prisma.itemRating.findMany({
      where: { userId, updatedAt: { gte: lookbackStart } },
      select: {
        itemId: true,
        value: true,
        updatedAt: true,
        item: {
          select: {
            contentHash: true,
            feed: { select: { id: true, tags: true } },
          },
        },
      },
    }),
    prisma.itemEvent.findMany({
      where: { userId, createdAt: { gte: lookbackStart } },
      select: {
        itemId: true,
        type: true,
        createdAt: true,
        item: {
          select: {
            contentHash: true,
            feed: { select: { id: true, tags: true } },
          },
        },
      },
    }),
    prisma.item.findMany({
      where: {
        feed: { userId },
        OR: [
          { pubDate: { gte: windowStart } },
          { pubDate: null, createdAt: { gte: windowStart } },
        ],
      },
      select: {
        id: true,
        pubDate: true,
        createdAt: true,
        contentHash: true,
        feed: { select: { id: true, tags: true, rating: true } },
        ratings: { where: { userId }, select: { value: true } },
      },
    }),
    prisma.feed.findMany({
      where: { userId, rating: { not: null } },
      select: {
        id: true,
        tags: true,
        rating: true,
        ratingUpdatedAt: true,
        updatedAt: true,
      },
    }),
    // Snapshot the dirty flag so a rating/event write that lands while this
    // recompute is running is not silently cleared afterwards.
    prisma.userPreference.findUnique({
      where: { userId },
      select: { needsRescore: true, rescoreRequestedAt: true },
    }),
    resolveAiScoreModel(config),
  ]);

  // Group this user's events per item so each item's implicit signal is
  // aggregated once and its feed's total signal is the sum of its items.
  const eventsByItem = new Map<string, EventGroup>();
  for (const event of events) {
    const group = eventsByItem.get(event.itemId) ?? {
      contentHash: event.item.contentHash,
      feedId: event.item.feed.id,
      tags: event.item.feed.tags,
      events: [],
    };
    group.events.push({ type: event.type, createdAt: event.createdAt });
    eventsByItem.set(event.itemId, group);
  }

  const eventSumByItem = new Map<string, number>();
  const feedSignalSum = new Map<string, number>();
  for (const [itemId, group] of eventsByItem) {
    const sum = aggregateEventSignals(
      group.events,
      now,
      config.ratingHalfLifeDays,
    );
    eventSumByItem.set(itemId, sum);
    feedSignalSum.set(
      group.feedId,
      (feedSignalSum.get(group.feedId) ?? 0) + sum,
    );
  }

  // Load the shared caches once for every content hash that can influence
  // either the preference vector or an in-window item score.
  const hashes = new Set<string>();
  for (const rating of ratings) {
    addHash(hashes, rating.item.contentHash);
  }
  for (const group of eventsByItem.values()) {
    addHash(hashes, group.contentHash);
  }
  for (const item of items) {
    addHash(hashes, item.contentHash);
  }

  const hashList = [...hashes];
  const [embeddingRows, scoreRows] = await Promise.all([
    hashList.length === 0
      ? Promise.resolve([])
      : prisma.contentEmbedding.findMany({
          where: { hash: { in: hashList }, model: config.embeddingModel },
          select: { hash: true, embedding: true },
        }),
    !config.aiScoringEnabled || aiModel === "" || hashList.length === 0
      ? Promise.resolve([])
      : prisma.contentScore.findMany({
          where: { hash: { in: hashList }, model: aiModel },
          select: { hash: true, importance: true },
        }),
  ]);

  const embeddingByHash = new Map<string, number[]>(
    embeddingRows.map((row) => [row.hash, row.embedding]),
  );
  const aiByHash = new Map<string, number>(
    scoreRows.map((row) => [row.hash, row.importance]),
  );

  const signals: PreferenceSignalWithTags[] = [];

  for (const rating of ratings) {
    if (rating.value === 0) {
      continue;
    }
    const weight =
      rating.value *
      decay(
        ageInDays(rating.updatedAt, now),
        config.ratingHalfLifeDays,
      );
    if (weight === 0) {
      continue;
    }
    signals.push({
      weight,
      embedding: rating.item.contentHash
        ? (embeddingByHash.get(rating.item.contentHash) ?? null)
        : null,
      tags: rating.item.feed.tags,
    });
  }

  for (const [itemId, group] of eventsByItem) {
    const weight = eventSumByItem.get(itemId) ?? 0;
    if (weight === 0) {
      continue;
    }
    signals.push({
      weight,
      embedding: group.contentHash
        ? (embeddingByHash.get(group.contentHash) ?? null)
        : null,
      tags: group.tags,
    });
  }

  // A feed rating is itself a signal for every tag on that feed, so tag
  // preferences can work without ratings/events on individual items.
  for (const feed of feeds) {
    if (feed.rating === null) {
      continue;
    }
    const ratedAt = feed.ratingUpdatedAt ?? feed.updatedAt;
    const weight =
      feed.rating *
      decay(ageInDays(ratedAt, now), config.ratingHalfLifeDays);
    if (weight === 0) {
      continue;
    }
    signals.push({ weight, embedding: null, tags: feed.tags });
  }

  const preferenceVector = buildPreferenceVector(
    signals.flatMap((signal) =>
      signal.embedding !== null && signal.embedding.length > 0
        ? [{ embedding: signal.embedding, weight: signal.weight }]
        : [],
    ),
  );
  const tagPreferences = aggregateTagSignals(
    signals.map((signal) => ({ tags: signal.tags, weight: signal.weight })),
  );

  // Counts describe explicit item ratings, as opposed to implicit events.
  let positiveCount = 0;
  let negativeCount = 0;
  for (const rating of ratings) {
    if (rating.value > 0) {
      positiveCount += 1;
    } else if (rating.value < 0) {
      negativeCount += 1;
    }
  }

  const scoringConfig = getScoringConfig();
  const updates: ScoreUpdate[] = [];
  for (const item of items) {
    const aiImportance =
      config.aiScoringEnabled && item.contentHash
        ? (aiByHash.get(item.contentHash) ?? NEUTRAL_AI_IMPORTANCE)
        : NEUTRAL_AI_IMPORTANCE;

    const score = computeItemScore(
      {
        embedding: item.contentHash
          ? (embeddingByHash.get(item.contentHash) ?? null)
          : null,
        preferenceVector,
        tagScores: item.feed.tags.map(
          (tag) => tagPreferences.get(tag)?.score ?? 0,
        ),
        feedRating: item.feed.rating,
        feedSignalSum: feedSignalSum.get(item.feed.id) ?? 0,
        directRating: item.ratings[0]?.value ?? null,
        implicit: eventSumByItem.get(item.id) ?? 0,
        aiImportance,
        ageDays: ageInDays(item.pubDate ?? item.createdAt, now),
      },
      scoringConfig,
    );

    updates.push({ id: item.id, priority: score.priority, updatedAt: now });
  }

  const tagEntries = [...tagPreferences.entries()];
  const currentTags = tagEntries.map(([tag]) => tag);
  await prisma.$transaction(async (tx) => {
    await tx.userTagPreference.deleteMany({
      where:
        currentTags.length === 0
          ? { userId }
          : { userId, tag: { notIn: currentTags } },
    });
    for (const [tag, preference] of tagEntries) {
      await tx.userTagPreference.upsert({
        where: { userId_tag: { userId, tag } },
        create: {
          userId,
          tag,
          score: preference.score,
          sampleCount: preference.sampleCount,
        },
        update: {
          score: preference.score,
          sampleCount: preference.sampleCount,
        },
      });
    }
  });

  await writeItemScores(updates);

  const preferenceData = {
    vector: preferenceVector,
    vectorUpdatedAt: now,
    lastScoredAt: now,
    positiveCount,
    negativeCount,
  };

  if (preferenceSnapshot === null) {
    // No row existed when we started: insert one, but never overwrite a row a
    // concurrent `markNeedsRescore` may have created in the meantime.
    await prisma.userPreference.createMany({
      data: [
        {
          userId,
          ...preferenceData,
          needsRescore: false,
          rescoreRequestedAt: null,
        },
      ],
      skipDuplicates: true,
    });
  } else {
    // Clear the dirty flag only when no new signal arrived since our snapshot.
    // A moved `rescoreRequestedAt`/`needsRescore` leaves the flag set so the
    // next cycle rescores against the newer signals.
    await prisma.userPreference.updateMany({
      where: {
        userId,
        needsRescore: preferenceSnapshot.needsRescore,
        rescoreRequestedAt: preferenceSnapshot.rescoreRequestedAt,
      },
      data: {
        ...preferenceData,
        needsRescore: false,
        rescoreRequestedAt: null,
      },
    });
  }

  return { scored: items.length };
}
