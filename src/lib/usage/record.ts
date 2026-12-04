import type { AiUsageKind } from "@/generated/prisma/client";
import { logger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";

/** Stored in `AiUsageDaily.model` when the upstream config had no model name. */
const UNKNOWN_MODEL = "unknown";

export interface AiUsageRecord {
  kind: AiUsageKind;
  model: string;
  /** Prompt/input tokens reported by the upstream; omitted or 0 when absent. */
  inputTokens?: number;
  /** Completion/output tokens; embeddings always report 0. */
  outputTokens?: number;
  /** Injectable clock, mostly for tests. */
  now?: Date;
}

/** Floors `date` to UTC midnight, matching the `@db.Date` storage type. */
export function utcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/**
 * Token counts come from an untrusted upstream payload: anything that is not a
 * finite number (missing, `null`, a string, `NaN`) counts as 0 so a malformed
 * `usage` block can never poison the aggregate.
 */
function tokenCount(value: number | undefined): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value as number)) : 0;
}

/**
 * Counts one successful LLM call into `ai_usage_daily`.
 *
 * Only calls whose response reached the body parser are recorded: a non-2xx
 * response is rejected before this point and is intentionally not counted, so
 * `calls` means "requests the upstream billed".
 *
 * The write is one upsert per (day, kind, model) row with atomic increments, so
 * concurrent workers never lose a count. Telemetry must never break the call it
 * measures: every failure here is logged and swallowed, and a response that
 * omits `usage` is still counted as a call with 0 tokens.
 */
export async function recordAiUsage(entry: AiUsageRecord): Promise<void> {
  const model = entry.model.trim() || UNKNOWN_MODEL;
  const inputTokens = tokenCount(entry.inputTokens);
  const outputTokens = tokenCount(entry.outputTokens);
  const date = utcDay(entry.now ?? new Date());

  try {
    await prisma.aiUsageDaily.upsert({
      where: { date_kind_model: { date, kind: entry.kind, model } },
      create: {
        date,
        kind: entry.kind,
        model,
        calls: 1,
        inputTokens,
        outputTokens,
      },
      update: {
        calls: { increment: 1 },
        inputTokens: { increment: inputTokens },
        outputTokens: { increment: outputTokens },
      },
    });
  } catch (error) {
    logger.error(
      "Failed to record AI usage",
      error instanceof Error ? error : new Error(String(error)),
      { kind: entry.kind, model },
    );
  }
}
