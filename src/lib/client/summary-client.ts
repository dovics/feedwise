import type { ParsedSSEEvent } from "@/lib/client/sse-parser";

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

/** Message shown when the stream ends without a `done` event. */
export const INTERRUPTED_MESSAGE = "生成中断，摘要可能不完整";

/** Everything learned from the SSE events received so far. */
export interface SummaryStreamState {
  /** Text accumulated from `delta` events, in arrival order. */
  content: string;
  /** Set by an `error` event (or when the stream ends without `done`). */
  error: string | null;
  /** True once the server sent `done`. */
  done: boolean;
}

export function createStreamState(): SummaryStreamState {
  return { content: "", error: null, done: false };
}

/**
 * Fold one parsed SSE event into the stream state.
 *
 * Unknown events are ignored; deltas stop accumulating once the stream has
 * failed or finished, so a stray event can never extend a failed summary.
 */
export function reduceStreamEvent(
  state: SummaryStreamState,
  event: ParsedSSEEvent,
): SummaryStreamState {
  if (state.error !== null || state.done) return state;

  switch (event.event) {
    case "delta": {
      const text = readTextField(event.data, "text");
      if (typeof text !== "string") return state;
      return { ...state, content: state.content + text };
    }
    case "error": {
      const message = readTextField(event.data, "error");
      return {
        ...state,
        error: typeof message === "string" && message.trim() ? message : INTERRUPTED_MESSAGE,
      };
    }
    case "done":
      return { ...state, done: true };
    default:
      return state;
  }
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
 * Decide what to do with a finished stream:
 * - only a `done`-terminated stream with text is safe to save,
 * - a stream cut off without `done` (dropped connection) keeps its partial
 *   text but is reported as interrupted,
 * - empty output is rejected entirely.
 */
export function finalizeStream(state: SummaryStreamState): FinalizedStream {
  const content = state.content;
  if (!content.trim()) {
    return { content: "", error: state.error, shouldSave: false, empty: true };
  }
  if (state.error) {
    return { content, error: state.error, shouldSave: false, empty: false };
  }
  if (!state.done) {
    return { content, error: INTERRUPTED_MESSAGE, shouldSave: false, empty: false };
  }
  return { content, error: null, shouldSave: true, empty: false };
}

function readTextField(data: string, field: string): unknown {
  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    return parsed?.[field];
  } catch {
    return undefined;
  }
}
