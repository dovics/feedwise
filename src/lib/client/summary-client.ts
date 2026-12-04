import { splitStreamError } from "@/lib/stream-marker";

/**
 * Read a readable message out of a failed streaming response.
 * Prefers the backend's `{ error }` JSON; falls back to the caller's generic
 * message, annotated with the HTTP status when we have nothing better.
 */
export async function readSummaryError(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (data && typeof data.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Not JSON — fall through.
  }
  return fallback;
}

export interface FinalizedStream {
  /** Prose the user should see and that is safe to persist. */
  content: string;
  /** Error to surface, or null when the stream completed cleanly. */
  error: string | null;
  /** Whether the content is complete enough to save. */
  shouldSave: boolean;
  /** True when the upstream produced no text at all. */
  empty: boolean;
}

/**
 * Decide what to do with everything read from the summary stream:
 * - strip the in-band interruption marker,
 * - report the interruption so partial summaries are not silently saved,
 * - reject empty output entirely.
 */
export function finalizeStream(raw: string): FinalizedStream {
  const { content, error } = splitStreamError(raw);
  if (!content.trim()) {
    return { content: "", error, shouldSave: false, empty: true };
  }
  if (error) {
    return { content, error, shouldSave: false, empty: false };
  }
  return { content, error: null, shouldSave: true, empty: false };
}
