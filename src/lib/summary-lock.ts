import { Client } from "pg";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_POLL_INTERVAL_MS = 500;

/**
 * Advisory-lock key for one user's daily summary.
 *
 * Composed of the user and the local calendar day, mirroring the
 * `DailySummary` unique key `(userId, date)`. The string is hashed by Postgres
 * inside the lock query, the same way `worker/lock.ts` does it.
 */
export function summaryLockKey(userId: string, date: Date = new Date()): string {
  const day = [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  return `feedwise-summary:${userId}:${day}`;
}

export interface SummaryLockOptions<T> {
  /** Advisory lock key; also the namespace the lock lives in. */
  key: string;
  /** Work to run while holding the lock. */
  run: () => Promise<T>;
  /** Reads the summary another process may already have written. */
  poll: () => Promise<T | null>;
  /** How long a waiter keeps trying before giving up. */
  timeoutMs?: number;
  /** Delay between two attempts by a waiter. */
  pollIntervalMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `run` under a Postgres session-level advisory lock for `key`.
 *
 * A dedicated `pg.Client` holds the lock, for the same reason as the worker
 * leader lock: the lock belongs to the connection's session, so a Prisma pool
 * checkout would be wrong. Closing the client is what releases it — including
 * when the process dies — so a crashed holder never wedges the key.
 *
 * A caller that finds the key locked does not fail and does not call `run`:
 * it waits for `poll` to expose the holder's result, re-attempting the lock
 * each round. If the holder releases without writing anything (no unread
 * items, an upstream failure), the waiter takes the lock over and does the
 * work itself, so nobody waits out the full timeout for a result that will
 * never come. `null` means the timeout elapsed while another holder kept the
 * lock for the entire window.
 */
export async function withSummaryLock<T>({
  key,
  run,
  poll,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
}: SummaryLockOptions<T>): Promise<T | null> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to acquire the summary lock");
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    const deadline = Date.now() + timeoutMs;

    for (;;) {
      const attempt = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtext($1)) AS locked",
        [key],
      );

      if (attempt.rows[0]?.locked === true) {
        // Re-check under the lock: another process may have finished between
        // this caller's first read and the moment it acquired the lock.
        const existing = await poll();
        return existing ?? (await run());
      }

      const found = await poll();
      if (found != null) {
        return found;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        return null;
      }
      await sleep(Math.min(pollIntervalMs, remaining));
    }
  } finally {
    // Closing the session releases the lock if this caller holds it.
    await client.end();
  }
}
