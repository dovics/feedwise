import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { utcDay } from "@/lib/usage/record";

/** One aggregate over any set of `AiUsageDaily` rows. */
export interface AiUsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AiUsageSummary extends AiUsageTotals {
  /** Per-kind breakdown, keyed by `AiUsageKind`. */
  byKind: Record<string, AiUsageTotals>;
}

/** Days in the rolling window, including today. */
const WINDOW_DAYS = 7;

function emptyTotals(): AiUsageTotals {
  return { calls: 0, inputTokens: 0, outputTokens: 0 };
}

/**
 * Folds raw `(date, kind, model)` rows into a flat total plus a per-kind
 * breakdown. Summing in JS is fine at this size (one row per day, kind and
 * model) and keeps the returned shape independent of Prisma's aggregate
 * typing.
 */
function summarize(
  rows: Array<{
    kind: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
  }>,
): AiUsageSummary {
  const summary: AiUsageSummary = { ...emptyTotals(), byKind: {} };

  for (const row of rows) {
    const kind = (summary.byKind[row.kind] ??= emptyTotals());
    for (const bucket of [summary, kind]) {
      bucket.calls += row.calls;
      bucket.inputTokens += row.inputTokens;
      bucket.outputTokens += row.outputTokens;
    }
  }

  return summary;
}

/**
 * Today's and the trailing 7-day (today inclusive) AI usage, for the admin
 * worker card. "Today" follows `utcDay`, matching how rows are written.
 *
 * Returns `null` instead of throwing when the table cannot be read: usage is
 * supplementary to the card, so a missing migration must not blank the rest of
 * the worker status.
 */
export async function getAiUsageSummary(
  now: Date = new Date(),
): Promise<{ today: AiUsageSummary; last7Days: AiUsageSummary } | null> {
  try {
    return await readAiUsageSummary(now);
  } catch (error) {
    logger.error(
      "Failed to read AI usage",
      error instanceof Error ? error : new Error(String(error)),
    );
    return null;
  }
}

async function readAiUsageSummary(now: Date) {
  const today = utcDay(now);
  const windowStart = new Date(
    Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - (WINDOW_DAYS - 1),
    ),
  );

  const [todayRows, windowRows] = await Promise.all([
    prisma.aiUsageDaily.findMany({
      where: { date: today },
      select: { kind: true, calls: true, inputTokens: true, outputTokens: true },
    }),
    prisma.aiUsageDaily.findMany({
      where: { date: { gte: windowStart, lte: today } },
      select: { kind: true, calls: true, inputTokens: true, outputTokens: true },
    }),
  ]);

  return {
    today: summarize(todayRows),
    last7Days: summarize(windowRows),
  };
}
