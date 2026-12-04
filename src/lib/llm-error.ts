import { APICallError } from "ai";

export interface LLMConfigLike {
  baseURL: string;
  apiKey?: string;
  model: string;
}

/**
 * Reduce a configured base URL to `scheme://host:port`, dropping path and query.
 * A value that cannot be parsed is returned as-is so the operator can see what
 * was actually configured.
 */
export function formatEndpoint(baseURL: string): string {
  try {
    return new URL(baseURL).origin;
  } catch {
    return baseURL;
  }
}

/** Remove the configured API key from any text that is about to be logged or returned. */
export function redactSecret(text: string, apiKey?: string): string {
  if (!apiKey) return text;
  return text.split(apiKey).join("***");
}

function upstreamMessage(error: APICallError): string | undefined {
  const body = error.responseBody;
  if (body) {
    try {
      const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
      if (typeof parsed.error === "string" && parsed.error) return parsed.error;
      if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.message === "string") {
        return parsed.error.message;
      }
      if (typeof parsed.message === "string" && parsed.message) return parsed.message;
    } catch {
      // Not JSON: fall through to the error's own message.
    }
  }
  return error.message || undefined;
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  402: "Payment Required",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  408: "Request Timeout",
  413: "Payload Too Large",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

function statusHint(status: number): string {
  if (status === 401 || status === 403) return "请检查管理员设置中的 OPENAI_API_KEY";
  if (status === 404) return "请检查 OPENAI_BASE_URL 的路径（是否多了/少了 /v1），以及模型名是否存在";
  if (status === 429) return "上游限流，请稍后重试";
  if (status >= 500) return "上游服务异常，请稍后重试或联系上游服务提供方";
  if (status === 400 || status === 422) return "上游拒绝了请求，请检查模型名与请求参数";
  return "请检查管理员设置中的 AI 配置";
}

/**
 * The AI SDK retries retryable failures and throws an `AI_RetryError` whose
 * real cause lives in `lastError`. Unwrap it so the message names the actual
 * upstream problem instead of "Failed after N attempts".
 */
function unwrapRetryError(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 3; depth++) {
    const candidate = current as { name?: string; lastError?: unknown; cause?: unknown };
    if (!candidate || typeof candidate !== "object") break;
    if (candidate.name === "AI_RetryError" && candidate.lastError) {
      current = candidate.lastError;
      continue;
    }
    break;
  }
  return current;
}

/**
 * Turn an error raised while calling an LLM into a Chinese, operator-readable
 * message. Includes upstream status, upstream message, endpoint host and the
 * model name, and never leaks the API key.
 */
export function describeLLMError(rawError: unknown, config: LLMConfigLike): string {
  const error = unwrapRetryError(rawError);
  const endpoint = formatEndpoint(config.baseURL);
  const model = config.model;
  const clean = (text: string) => redactSecret(text, config.apiKey);

  if (APICallError.isInstance(error)) {
    const status = error.statusCode;
    const upstream = upstreamMessage(error);
    if (status != null) {
      const statusText = STATUS_TEXT[status] ? ` ${STATUS_TEXT[status]}` : "";
      const detail = upstream && upstream !== `${status}` ? `（${upstream}）` : "";
      return clean(
        `上游 LLM 请求失败：${status}${statusText}${detail}（端点 ${endpoint}，模型 ${model}）——${statusHint(status)}`,
      );
    }
    return clean(
      `上游 LLM 连接失败：网络请求未能完成（端点 ${endpoint}，模型 ${model}）：${upstream ?? error.message}`,
    );
  }

  const detail = error instanceof Error ? error.message : String(error);
  return clean(
    `上游 LLM 连接失败（端点 ${endpoint}，模型 ${model}）：${detail}`,
  );
}

export type BaseURLValidation =
  | { ok: true }
  | { ok: false; message: string };

/** Pre-flight check for a configured base URL. */
export function validateLLMBaseURL(baseURL: string): BaseURLValidation {
  try {
    new URL(baseURL);
    return { ok: true };
  } catch {
    return {
      ok: false,
      message: `AI 端点配置无效：OPENAI_BASE_URL = "${baseURL}" 不是合法 URL`,
    };
  }
}

/**
 * Non-blocking hint for base URLs that do not end in `/v1` (or `/v1/`).
 * Self-hosted gateways may legitimately use other paths, so this only warns.
 */
export function baseURLPathWarning(baseURL: string): string | null {
  const path = (() => {
    try {
      return new URL(baseURL).pathname;
    } catch {
      return baseURL;
    }
  })();
  const normalized = path.replace(/\/+$/, "");
  if (normalized.endsWith("/v1")) return null;
  return `OPENAI_BASE_URL = "${baseURL}" 不以 /v1 结尾，请确认路径是否正确`;
}
