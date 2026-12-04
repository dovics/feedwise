import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { describeLLMError, formatEndpoint } from "@/lib/llm-error";
import { logger } from "@/lib/logger";
import { formatStreamErrorMarker } from "@/lib/stream-marker";

export const DEFAULT_FIRST_CHUNK_TIMEOUT_MS = 30_000;

export interface SummaryStreamRequest {
  baseURL: string;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  /** How long to wait for the first text delta before giving up. */
  firstChunkTimeoutMs?: number;
  /** Injectable fetch, used by tests and by callers that need a custom transport. */
  fetch?: typeof fetch;
}

export type SummaryStreamResult =
  | { ok: true; stream: ReadableStream<string> }
  | { ok: false; status: 502 | 504; error: string };

/**
 * Start a text stream from the upstream LLM, but do not return it until the
 * first token has arrived. That lets the caller answer with a real status code
 * (502/504) instead of the AI SDK's default "HTTP 200 with an empty body".
 *
 * Errors that happen after the first chunk are logged and surfaced to the
 * client as an in-band marker at the end of the stream.
 */
export async function startSummaryTextStream(
  request: SummaryStreamRequest,
): Promise<SummaryStreamResult> {
  const { baseURL, apiKey, model, system, prompt } = request;
  const timeoutMs = request.firstChunkTimeoutMs ?? DEFAULT_FIRST_CHUNK_TIMEOUT_MS;
  const endpoint = formatEndpoint(baseURL);
  const config = { baseURL, apiKey, model };

  const openai = createOpenAI({ baseURL, apiKey, fetch: request.fetch });

  let streamError: unknown = null;
  const result = streamText({
    model: openai(model),
    system,
    prompt,
    temperature: 0.5,
    maxOutputTokens: 1000,
    onError: ({ error }) => {
      streamError = error;
      // Log the sanitized message only: the raw AI SDK error may carry request
      // headers, including the API key.
      logger.error("Summary stream failed mid-flight", new Error(describeLLMError(error, config)), {
        endpoint,
        model,
      });
    },
  });

  // `textStream` silently swallows upstream errors (it just ends). Pump the
  // full stream so an error part becomes visible before we commit to a 200.
  const reader = result.fullStream.getReader();

  const first = await readFirstText(reader, timeoutMs);

  if (first.kind === "timeout") {
    await reader.cancel().catch(() => {});
    logger.error("Summary stream timed out waiting for the first chunk", new Error("timeout"), {
      endpoint,
      model,
      timeoutMs,
    });
    return {
      ok: false,
      status: 504,
      error: `上游 LLM 请求超时：${Math.round(timeoutMs / 1000)} 秒内没有返回任何内容（端点 ${endpoint}，模型 ${model}），请检查上游服务是否可达`
    };
  }

  if (first.kind === "error") {
    await reader.cancel().catch(() => {});
    return { ok: false, status: 502, error: describeLLMError(first.error, config) };
  }

  if (first.kind === "done") {
    // The stream ended without producing text: surface whatever onError caught,
    // otherwise say so explicitly instead of returning an empty 200.
    const error = streamError;
    return {
      ok: false,
      status: 502,
      error: error
        ? describeLLMError(error, config)
        : `上游 LLM 没有返回任何内容（端点 ${endpoint}，模型 ${model}）`,
    };
  }

  const stream = new ReadableStream<string>({
    async start(controller) {
      try {
        controller.enqueue(first.text);
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const part = value as { type?: string; text?: string; error?: unknown };
          if (part.type === "error") {
            streamError ??= part.error;
            continue;
          }
          if (part.type === "text-delta" && part.text) controller.enqueue(part.text);
        }
        if (streamError) controller.enqueue(formatStreamErrorMarker(INTERRUPTED_REASON));
        controller.close();
      } catch (error) {
        // The transport died after the response was committed to the browser:
        // keep the text produced so far and mark the tail.
        streamError ??= error;
        logger.error("Summary stream aborted after first chunk", new Error(describeLLMError(error, config)), {
          endpoint,
          model,
        });
        controller.enqueue(formatStreamErrorMarker(INTERRUPTED_REASON));
        controller.close();
      }
    },
    cancel(reason) {
      return reader.cancel(reason).catch(() => {});
    },
  });

  return { ok: true, stream };
}

const INTERRUPTED_REASON = "上游连接中断，摘要可能不完整";

type FirstChunk =
  | { kind: "text"; text: string }
  | { kind: "error"; error: unknown }
  | { kind: "timeout" }
  | { kind: "done" };

/** Read the full stream until the first text delta, an error part, or the end. */
async function readFirstText(
  reader: ReadableStreamDefaultReader<unknown>,
  timeoutMs: number,
): Promise<FirstChunk> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<FirstChunk>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "timeout" }), timeoutMs);
  });

  const pump = (async (): Promise<FirstChunk> => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return { kind: "done" };
        const part = value as { type?: string; text?: string; error?: unknown };
        if (part.type === "error") return { kind: "error", error: part.error };
        if (part.type === "text-delta" && part.text) return { kind: "text", text: part.text };
      }
    } catch (error) {
      return { kind: "error", error };
    }
  })();

  try {
    return await Promise.race([pump, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
