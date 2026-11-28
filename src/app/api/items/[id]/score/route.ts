import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getScoringConfig } from "@/lib/scoring/config";
import { aggregateEventSignals } from "@/lib/scoring/events";
import { computeItemScore } from "@/lib/scoring/score";
import { getSyncConfig, type SyncConfig } from "@/lib/sync/config";

const MS_PER_DAY = 86_400_000;
/** Neutral AI importance used when no matching `ContentScore` exists. */
const NEUTRAL_AI_IMPORTANCE = 0.5;

interface EventRow {
  type: string;
  createdAt: Date;
}

/**
 * Resolves the model that produced `ContentScore` rows: the configured AI
 * score model, falling back to the `OPENAI_MODEL` system setting. Mirrors
 * `recomputeUserScores` so the debug breakdown matches the stored score.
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
 * `GET /api/items/[id]/score`
 *
 * Returns the individual score components for one of the current user's
 * items. The inputs mirror `recomputeUserScores`, so the returned `priority`
 * matches the persisted `Item.priorityScore` once the worker has rescored the
 * item. Missing embedding/AI caches degrade to `content = 0` and `ai = 0.5`.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = session.user.id;
    const { id } = await params;

    const item = await prisma.item.findFirst({
      where: {
        id,
        feed: { userId },
      },
      include: {
        feed: {
          select: { id: true, tags: true, rating: true },
        },
        ratings: {
          where: { userId },
          select: { value: true },
        },
      },
    });

    if (!item) {
      return NextResponse.json({ error: "Item not found" }, { status: 404 });
    }

    const config = await getSyncConfig();
    const aiModel = await resolveAiScoreModel(config);
    const now = new Date();
    const lookbackStart = new Date(
      now.getTime() - config.ratingLookbackDays * MS_PER_DAY,
    );

    // Mirror recompute: events are scoped to the lookback window, then
    // aggregated per item so the feed signal is the sum of its items.
    const [preference, tagPreferences, events, embeddingRow, scoreRow] =
      await Promise.all([
        prisma.userPreference.findUnique({
          where: { userId },
          select: { vector: true },
        }),
        item.feed.tags.length === 0
          ? Promise.resolve([])
          : prisma.userTagPreference.findMany({
              where: { userId, tag: { in: item.feed.tags } },
              select: { tag: true, score: true },
            }),
        prisma.itemEvent.findMany({
          where: {
            userId,
            createdAt: { gte: lookbackStart },
            item: { feedId: item.feed.id },
          },
          select: { itemId: true, type: true, createdAt: true },
        }),
        item.contentHash
          ? prisma.contentEmbedding.findFirst({
              where: {
                hash: item.contentHash,
                model: config.embeddingModel,
              },
              select: { embedding: true },
            })
          : Promise.resolve(null),
        item.contentHash && config.aiScoringEnabled && aiModel !== ""
          ? prisma.contentScore.findFirst({
              where: { hash: item.contentHash, model: aiModel },
              select: { importance: true, reason: true },
            })
          : Promise.resolve(null),
      ]);

    const eventsByItem = new Map<string, EventRow[]>();
    for (const event of events) {
      const rows = eventsByItem.get(event.itemId) ?? [];
      rows.push({ type: event.type, createdAt: event.createdAt });
      eventsByItem.set(event.itemId, rows);
    }

    let feedSignalSum = 0;
    let implicit = 0;
    for (const [itemId, rows] of eventsByItem) {
      const sum = aggregateEventSignals(
        rows,
        now,
        config.ratingHalfLifeDays,
      );
      feedSignalSum += sum;
      if (itemId === item.id) {
        implicit = sum;
      }
    }

    const tagScores = new Map(
      tagPreferences.map((preference) => [
        preference.tag,
        preference.score,
      ]),
    );

    const scores = computeItemScore(
      {
        embedding: embeddingRow?.embedding ?? null,
        preferenceVector: preference?.vector ?? [],
        tagScores: item.feed.tags.map((tag) => tagScores.get(tag) ?? 0),
        feedRating: item.feed.rating,
        feedSignalSum,
        directRating: item.ratings[0]?.value ?? null,
        implicit,
        aiImportance: scoreRow?.importance ?? NEUTRAL_AI_IMPORTANCE,
        ageDays:
          (now.getTime() - (item.pubDate ?? item.createdAt).getTime()) /
          MS_PER_DAY,
      },
      getScoringConfig(),
    );

    return NextResponse.json({
      ...scores,
      aiReason: scoreRow?.reason ?? null,
    });
  } catch (error) {
    logger.error(
      "Error computing item score",
      error instanceof Error ? error : new Error(String(error)),
    );
    return NextResponse.json(
      { error: "Failed to compute item score" },
      { status: 500 },
    );
  }
}
