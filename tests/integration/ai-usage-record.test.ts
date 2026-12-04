import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { recordAiUsage, utcDay } from "@/lib/usage/record";
import { resetDatabase } from "../helpers/db";

describe.skipIf(!process.env.TEST_DATABASE_URL)("recordAiUsage", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("accumulates calls and tokens into one row per day, kind and model", async () => {
    const now = new Date("2026-12-04T10:00:00.000Z");

    await recordAiUsage({
      kind: "AI_SCORE",
      model: "test-chat-model",
      inputTokens: 120,
      outputTokens: 30,
      now,
    });
    await recordAiUsage({
      kind: "AI_SCORE",
      model: "test-chat-model",
      inputTokens: 80,
      outputTokens: 20,
      now: new Date("2026-12-04T23:59:00.000Z"),
    });

    const rows = await prisma.aiUsageDaily.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "AI_SCORE",
      model: "test-chat-model",
      calls: 2,
      inputTokens: 200,
      outputTokens: 50,
    });
    expect(rows[0].date.toISOString()).toBe("2026-12-04T00:00:00.000Z");
  });

  it("keeps separate rows per kind and model", async () => {
    const now = new Date("2026-12-04T10:00:00.000Z");

    await recordAiUsage({
      kind: "EMBEDDING",
      model: "test-embedding-model",
      inputTokens: 40,
      outputTokens: 0,
      now,
    });
    await recordAiUsage({
      kind: "SUMMARY",
      model: "test-chat-model",
      inputTokens: 900,
      outputTokens: 400,
      now,
    });

    const rows = await prisma.aiUsageDaily.findMany();
    expect(rows).toHaveLength(2);
    const byKind = Object.fromEntries(
      rows.map((row) => [row.kind, { model: row.model, calls: row.calls }]),
    );
    expect(byKind).toEqual({
      EMBEDDING: { model: "test-embedding-model", calls: 1 },
      SUMMARY: { model: "test-chat-model", calls: 1 },
    });
  });

  it("still counts the call when the response carried no usage", async () => {
    await recordAiUsage({
      kind: "AI_SCORE",
      model: "test-chat-model",
      now: new Date("2026-12-04T10:00:00.000Z"),
    });

    const row = await prisma.aiUsageDaily.findFirstOrThrow();
    expect(row).toMatchObject({ calls: 1, inputTokens: 0, outputTokens: 0 });
  });

  it("normalizes a blank model to a stable placeholder", async () => {
    await recordAiUsage({
      kind: "SUMMARY",
      model: "   ",
      inputTokens: 1,
      outputTokens: 2,
    });

    const row = await prisma.aiUsageDaily.findFirstOrThrow();
    expect(row.model).toBe("unknown");
  });
});

describe("utcDay", () => {
  it("floors to UTC midnight", () => {
    expect(utcDay(new Date("2026-12-04T23:30:00.000Z")).toISOString()).toBe(
      "2026-12-04T00:00:00.000Z",
    );
  });
});
