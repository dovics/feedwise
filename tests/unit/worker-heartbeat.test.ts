import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock factories are hoisted above the const declarations, so the mocks
// have to be created inside vi.hoisted or the factory hits a TDZ error.
const { upsert, transaction } = vi.hoisted(() => ({
  upsert: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: { upsert },
    $transaction: transaction,
  },
}));

import { writeHeartbeat } from "../../worker/heartbeat";
import type { CycleStats } from "@/lib/sync/cycle";

const stats: CycleStats = {
  startedAt: "2026-12-04T12:00:00.000Z",
  durationMs: 1200,
  feedsProcessed: 3,
  newItems: 5,
  feedErrors: 0,
  contents: { processed: 4, failed: 0, skipped: 1 },
  embeddings: { processed: 1, failed: 0, skipped: 0 },
  aiScores: { processed: 2, failed: 0, skipped: 0 },
  usersScored: 1,
};

describe("writeHeartbeat", () => {
  const originalError = console.error;

  beforeEach(() => {
    transaction.mockReset();
    upsert.mockReset();
    console.error = vi.fn();
  });

  afterEach(() => {
    console.error = originalError;
  });

  it("writes the heartbeat and stats rows in one transaction", async () => {
    transaction.mockResolvedValue([]);

    await writeHeartbeat(stats);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls.map(([arg]) => arg.where.key)).toEqual([
      "WORKER_HEARTBEAT",
      "WORKER_STATS",
    ]);
  });

  it("logs the failure with context and rethrows it", async () => {
    const failure = new Error("connection reset");
    transaction.mockRejectedValue(failure);

    await expect(writeHeartbeat(stats)).rejects.toBe(failure);

    expect(console.error).toHaveBeenCalledTimes(1);
    const [message, error] = vi.mocked(console.error).mock.calls[0];
    expect(String(message)).toContain("failed to write heartbeat");
    expect(error).toBe(failure);
  });
});
