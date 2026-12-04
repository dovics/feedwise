/**
 * In-process request coalescing.
 *
 * While a call under `key` is still running, every other caller with the same
 * key receives the very same promise, so the work (an LLM call, typically)
 * happens once per process. The entry is removed when the promise settles,
 * whether it resolves or rejects, so the next caller starts fresh work.
 *
 * This only deduplicates within one Node process; a cross-process race still
 * needs a database-level lock. Callers combine the two: the process-wide
 * promise handles the common multi-tab case cheaply, the DB lock covers
 * multiple app instances.
 */
const inFlight = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) {
    return existing as Promise<T>;
  }

  // Wrap the call so a synchronous throw is converted into a rejection and the
  // cleanup below still runs.
  const promise = (async () => work())().finally(() => {
    // A later call may already own the key if this one settled first; only
    // remove our own entry.
    if (inFlight.get(key) === promise) {
      inFlight.delete(key);
    }
  });

  inFlight.set(key, promise);
  return promise;
}
