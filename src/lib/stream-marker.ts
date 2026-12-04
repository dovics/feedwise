/**
 * In-band signal appended to the summary text stream when the upstream dies
 * after the first token. It is an HTML comment, so Markdown renderers hide it,
 * and the client strips it before displaying or saving the summary.
 */
export const STREAM_ERROR_PREFIX = "\n\n<!--STREAM_ERROR:";
export const STREAM_ERROR_SUFFIX = "-->";

export function formatStreamErrorMarker(reason: string): string {
  return `${STREAM_ERROR_PREFIX}${reason.replace(/-->/g, "")}${STREAM_ERROR_SUFFIX}`;
}

export interface SplitStreamResult {
  /** Prose produced before the failure, with any marker removed. */
  content: string;
  /** Human-readable error when the stream ended abnormally. */
  error: string | null;
}

/** Split streamed text into its content and an optional trailing error reason. */
export function splitStreamError(text: string): SplitStreamResult {
  const index = text.lastIndexOf(STREAM_ERROR_PREFIX);
  if (index === -1) {
    return { content: text, error: null };
  }
  const end = text.indexOf(STREAM_ERROR_SUFFIX, index + STREAM_ERROR_PREFIX.length);
  if (end === -1) {
    // Marker was cut off mid-write; drop the partial marker rather than show it.
    return { content: text.slice(0, index), error: "摘要生成中断，摘要可能不完整" };
  }
  return {
    content: text.slice(0, index),
    error: text.slice(index + STREAM_ERROR_PREFIX.length, end).trim() || "摘要生成中断，摘要可能不完整",
  };
}
