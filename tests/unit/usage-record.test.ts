import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: { aiUsageDaily: { upsert: (...args: unknown[]) => upsert(...args) } },
}));

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { recordAiUsage } from "@/lib/usage/record";

describe("recordAiUsage failure isolation", () => {
  beforeEach(() => {
    upsert.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("resolves instead of throwing when the write fails", async () => {
    upsert.mockRejectedValue(new Error("connection lost"));

    await expect(
      recordAiUsage({
        kind: "AI_SCORE",
        model: "test-chat-model",
        inputTokens: 1,
        outputTokens: 2,
      }),
    ).resolves.toBeUndefined();

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it("increments an existing row rather than inserting counters", async () => {
    upsert.mockResolvedValue({});

    await recordAiUsage({
      kind: "EMBEDDING",
      model: "text-embedding-3-small",
      inputTokens: 40,
      now: new Date("2026-12-04T08:00:00.000Z"),
    });

    expect(upsert).toHaveBeenCalledWith({
      where: {
        date_kind_model: {
          date: new Date("2026-12-04T00:00:00.000Z"),
          kind: "EMBEDDING",
          model: "text-embedding-3-small",
        },
      },
      create: {
        date: new Date("2026-12-04T00:00:00.000Z"),
        kind: "EMBEDDING",
        model: "text-embedding-3-small",
        calls: 1,
        inputTokens: 40,
        outputTokens: 0,
      },
      update: {
        calls: { increment: 1 },
        inputTokens: { increment: 40 },
        outputTokens: { increment: 0 },
      },
    });
  });

  it("floors negative token counts to zero", async () => {
    upsert.mockResolvedValue({});

    await recordAiUsage({
      kind: "SUMMARY",
      model: "m",
      inputTokens: -5,
      outputTokens: Number.NaN,
    });

    const call = upsert.mock.calls[0][0] as {
      create: { inputTokens: number; outputTokens: number };
    };
    expect(call.create.inputTokens).toBe(0);
    expect(call.create.outputTokens).toBe(0);
  });
});
