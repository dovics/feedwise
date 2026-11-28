import { Client } from "pg";

/** Fixed key shared by every worker instance. */
const LOCK_SQL =
  "SELECT pg_try_advisory_lock(hashtext('feedwise-worker')) AS locked";

export interface WorkerLock {
  /** True when this process owns the session-scoped advisory lock. */
  isLeader: boolean;
  /** Releases the lock by closing the dedicated connection. Idempotent. */
  release(): Promise<void>;
}

/**
 * Attempts to become the single active worker using PostgreSQL's session-level
 * advisory lock.
 *
 * A dedicated `pg.Client` is used instead of the Prisma pool because the lock
 * must stay bound to one connection for the lifetime of the process: pool
 * checkout could return the connection to a different session, and closing the
 * client is what releases the lock. Non-leaders close their client immediately
 * and return a no-op `release`.
 */
export async function acquireWorkerLock(): Promise<WorkerLock> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to acquire the worker lock");
  }

  const client = new Client({ connectionString });
  await client.connect();

  const result = await client.query<{ locked: boolean }>(LOCK_SQL);
  const isLeader = result.rows[0]?.locked === true;

  if (!isLeader) {
    await client.end();
    return { isLeader: false, release: async () => {} };
  }

  let released = false;
  return {
    isLeader: true,
    async release(): Promise<void> {
      if (released) {
        return;
      }
      released = true;
      // Session-level advisory locks are released when the session ends.
      await client.end();
    },
  };
}
