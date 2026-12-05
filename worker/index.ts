process.env.SKIP_DB_INIT ??= "true";

// Static imports are hoisted above the assignment above, so this module must
// stay free of `@/lib/prisma`: only `./lock` (pg-only) is imported statically.
// Anything that instantiates Prisma is loaded inside `main()` after the env var
// is in place.
import { acquireWorkerLock } from "./lock";

/** How long a standby waits before retrying the lock. */
const STANDBY_RETRY_MS = 60_000;
/** Retry delay after a failed cycle or config load. */
const FAILURE_RETRY_MS = 60_000;
const MS_PER_MINUTE = 60_000;

/**
 * Runs the single-leader worker loop:
 * acquire lock → load config → run a sync cycle → interruptible sleep.
 * Signals set `stopping`; the current cycle finishes, the lock is released and
 * the process exits.
 */
async function main(): Promise<void> {
  let stopping = false;
  const requestStop = (): void => {
    if (!stopping) {
      stopping = true;
      console.log("[worker] shutdown requested; finishing current work");
    }
  };

  process.on("SIGTERM", requestStop);
  process.on("SIGINT", requestStop);

  try {
    const { runSyncCycle, sleepInterruptible } = await import(
      "../src/lib/sync/cycle"
    );
    const { getSyncConfig } = await import("../src/lib/sync/config");

    while (!stopping) {
      const lock = await acquireWorkerLock();

      if (!lock.isLeader) {
        console.log("[worker] standby: another worker holds the lock");
        await sleepInterruptible(STANDBY_RETRY_MS, () => stopping);
        continue;
      }

      console.log("[worker] leader lock acquired");
      try {
        while (!stopping) {
          let intervalMs = FAILURE_RETRY_MS;
          try {
            const config = await getSyncConfig();
            intervalMs = Math.max(1, config.intervalMinutes) * MS_PER_MINUTE;
            const stats = await runSyncCycle(config);
            console.log(
              `[worker] cycle done in ${stats.durationMs}ms: ` +
                `${stats.feedsProcessed} feeds, ${stats.newItems} new items, ` +
                `${stats.feedErrors} feed errors, ` +
                `${stats.contents.processed} article bodies, ` +
                `${stats.embeddings.processed} embeddings, ` +
                `${stats.aiScores.processed} AI scores, ` +
                `${stats.usersScored} users rescored`,
            );
          } catch (error) {
            console.error("[worker] cycle failed; retrying", error);
          }

          await sleepInterruptible(intervalMs, () => stopping);
        }
      } finally {
        await lock.release();
        console.log("[worker] leader lock released");
      }
    }
  } finally {
    process.off("SIGTERM", requestStop);
    process.off("SIGINT", requestStop);
  }
}

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error("[worker] fatal error", error);
    process.exit(1);
  });
