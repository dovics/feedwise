/**
 * Incremental parser for the named-event SSE stream produced by
 * `encodeSSE`. Frames arrive across arbitrary network chunk boundaries, so the
 * parser buffers until it sees the blank line that terminates a frame.
 *
 * It is deliberately transport-agnostic: feed it decoded strings, get back the
 * complete events. `data` is left as the raw joined string — callers decide
 * whether to JSON.parse it.
 */
export interface ParsedSSEEvent {
  event: string;
  data: string;
}

export interface SSEParser {
  /** Feed one decoded chunk; returns the events completed by it (possibly none). */
  push(chunk: string): ParsedSSEEvent[];
}

const FRAME_SEPARATOR = /\r?\n\r?\n/;

export function createSSEParser(): SSEParser {
  let buffer = "";

  return {
    push(chunk: string): ParsedSSEEvent[] {
      buffer += chunk;
      const events: ParsedSSEEvent[] = [];

      while (true) {
        const match = FRAME_SEPARATOR.exec(buffer);
        if (!match) break;

        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);

        const parsed = parseFrame(frame);
        if (parsed) events.push(parsed);
      }

      return events;
    },
  };
}

function parseFrame(frame: string): ParsedSSEEvent | null {
  let event: string | null = null;
  const dataLines: string[] = [];

  for (const line of frame.split(/\r?\n/)) {
    // Comment / keep-alive line.
    if (line.startsWith(":")) continue;

    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    // A single space after the colon is part of the syntax, not the value.
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
    // `id`, `retry` and unknown fields are irrelevant to this protocol.
  }

  // A frame without an event name or payload is a keep-alive artefact; drop it.
  if (event === null && dataLines.length === 0) return null;

  // Per the SSE spec, multiple data lines join with "\n". We only ever emit
  // one, but accepting both keeps the parser honest about the format.
  return { event: event ?? "message", data: dataLines.join("\n") };
}
