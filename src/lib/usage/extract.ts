/**
 * Token counts read out of upstream LLM responses.
 *
 * OpenAI-compatible endpoints disagree on spelling (`prompt_tokens` vs
 * `input_tokens`) and many gateways omit `usage` entirely, so everything here is
 * defensive: an absent or malformed field degrades to 0 rather than throwing.
 * The call itself is still counted by `recordAiUsage`, just with no tokens.
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

const ZERO: TokenUsage = { inputTokens: 0, outputTokens: 0 };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : 0;
}

function firstNumber(payload: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const value = count(payload[key]);
    if (value > 0) {
      return value;
    }
  }
  return 0;
}

/** `usage` from a `/chat/completions` payload. */
export function chatCompletionUsage(payload: unknown): TokenUsage {
  if (!isRecord(payload) || !isRecord(payload.usage)) {
    return { ...ZERO };
  }

  return {
    inputTokens: firstNumber(payload.usage, [
      "prompt_tokens",
      "input_tokens",
    ]),
    outputTokens: firstNumber(payload.usage, [
      "completion_tokens",
      "output_tokens",
    ]),
  };
}

/** `usage` from an `/embeddings` payload; embeddings have no output tokens. */
export function embeddingUsage(payload: unknown): TokenUsage {
  if (!isRecord(payload) || !isRecord(payload.usage)) {
    return { ...ZERO };
  }

  return {
    inputTokens: firstNumber(payload.usage, ["prompt_tokens", "total_tokens"]),
    outputTokens: 0,
  };
}
