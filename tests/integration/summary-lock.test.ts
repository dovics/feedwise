import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { withSummaryLock } from "@/lib/summary-lock";

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";

/** Probes from a separate connection whether `key`'s advisory lock is free. */
async function probeLock(key: string): Promise<boolean> {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
      [key],
    );
    const locked = result.rows[0]?.locked === true;
    if (locked) {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [key]);
    }
    return locked;
  } finally {
    await client.end();
  }
}

async function holdLock(key: string): Promise<Client> {
  const client = new Client({ connectionString });
  await client.connect();
  await client.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
  return client;
}

async function releaseLock(client: Client, key: string): Promise<void> {
  await client.query("SELECT pg_advisory_unlock(hashtext($1))", [key]);
  await client.end();
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("withSummaryLock", () => {
  it("runs the work while holding the lock, then releases it", async () => {
    const key = `test-summary-${randomUUID()}`;

    let lockFreeDuringRun: boolean | null = null;

    const result = await withSummaryLock({
      key,
      run: async () => {
        lockFreeDuringRun = await probeLock(key);
        return "generated";
      },
      poll: async () => null,
    });

    expect(result).toBe("generated");
    // A second connection must lose while the work is running...
    expect(lockFreeDuringRun).toBe(false);
    // ...and win once `withSummaryLock` has returned.
    expect(await probeLock(key)).toBe(true);
  });

  it("waits for the holder's result instead of running the work", async () => {
    const key = `test-summary-${randomUUID()}`;
    const holder = await holdLock(key);

    let polls = 0;
    const run = vi.fn(async () => ({ summary: "mine" }));
    const poll = vi.fn(async () => (++polls >= 2 ? { summary: "theirs" } : null));

    try {
      const result = await withSummaryLock({
        key,
        run,
        poll,
        timeoutMs: 5_000,
        pollIntervalMs: 10,
      });

      expect(result).toEqual({ summary: "theirs" });
      expect(run).not.toHaveBeenCalled();
      expect(poll).toHaveBeenCalledTimes(2);
    } finally {
      await releaseLock(holder, key);
    }
  });

  it("returns null when no result appears before the timeout", async () => {
    const key = `test-summary-${randomUUID()}`;
    const holder = await holdLock(key);
    const run = vi.fn(async () => "mine");

    try {
      const startedAt = Date.now();
      const result = await withSummaryLock({
        key,
        run,
        poll: async () => null,
        timeoutMs: 100,
        pollIntervalMs: 20,
      });

      expect(result).toBeNull();
      expect(run).not.toHaveBeenCalled();
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(90);
    } finally {
      await releaseLock(holder, key);
    }
  });

  it("takes over the work when the holder releases without writing a result", async () => {
    const key = `test-summary-${randomUUID()}`;
    const holder = await holdLock(key);
    const run = vi.fn(async () => "mine");

    // Simulates the holder finishing with nothing to store (no unread items,
    // upstream failure): it releases the lock with no row written.
    const release = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      await releaseLock(holder, key);
    })();

    const result = await withSummaryLock({
      key,
      run,
      poll: async () => null,
      timeoutMs: 5_000,
      pollIntervalMs: 20,
    });
    await release;

    expect(result).toBe("mine");
    expect(run).toHaveBeenCalledTimes(1);
  });
});
