/**
 * Server-Sent Events wire format, kept as a pure function so it can be tested
 * without a Response or a stream.
 *
 * Every payload is JSON-encoded: newlines, `-->`, and blank lines inside the
 * summary text can then never break the frame structure — which is exactly the
 * failure mode the old in-band HTML-comment marker had.
 */
export interface SSEFrame {
  /** Named event type (`delta` / `error` / `done`). */
  event: string;
  /** JSON-serializable payload; encoded with JSON.stringify. */
  data: unknown;
}

export function encodeSSE({ event, data }: SSEFrame): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
