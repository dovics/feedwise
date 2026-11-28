import { describe, expect, it } from "vitest";
import { acquireWorkerLock } from "../../worker/lock";

/**
 * The advisory lock is session-scoped: only the connection that holds it can
 * release it. These tests use the real test database because the lock lives in
 * PostgreSQL, not in process memory.
 */
describe("acquireWorkerLock", () => {
  it("grants leadership to one caller and re-grants after release", async () => {
    const first = await acquireWorkerLock();
    expect(first.isLeader).toBe(true);

    const second = await acquireWorkerLock();
    try {
      // A concurrent acquisition on another connection must lose.
      expect(second.isLeader).toBe(false);
    } finally {
      await second.release();
    }

    await first.release();

    const third = await acquireWorkerLock();
    try {
      expect(third.isLeader).toBe(true);
    } finally {
      await third.release();
    }
  });
});
