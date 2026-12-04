import { describe, expect, it } from "vitest";
import {
  chatCompletionUsage,
  embeddingUsage,
} from "@/lib/usage/extract";

describe("chatCompletionUsage", () => {
  it("reads prompt_tokens and completion_tokens", () => {
    expect(
      chatCompletionUsage({
        choices: [],
        usage: { prompt_tokens: 120, completion_tokens: 30 },
      }),
    ).toEqual({ inputTokens: 120, outputTokens: 30 });
  });

  it("accepts the input_tokens / output_tokens spelling", () => {
    expect(
      chatCompletionUsage({ usage: { input_tokens: 7, output_tokens: 3 } }),
    ).toEqual({ inputTokens: 7, outputTokens: 3 });
  });

  it("returns zeros when usage is missing", () => {
    expect(chatCompletionUsage({ choices: [] })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
    });
  });

  it("ignores non-numeric values", () => {
    expect(
      chatCompletionUsage({
        usage: { prompt_tokens: "120", completion_tokens: null },
      }),
    ).toEqual({ inputTokens: 0, outputTokens: 0 });
  });

  it("tolerates a non-object payload", () => {
    expect(chatCompletionUsage(null)).toEqual({ inputTokens: 0, outputTokens: 0 });
  });
});

describe("embeddingUsage", () => {
  it("reads prompt_tokens and reports no output tokens", () => {
    expect(
      embeddingUsage({ data: [], usage: { prompt_tokens: 64, total_tokens: 64 } }),
    ).toEqual({ inputTokens: 64, outputTokens: 0 });
  });

  it("returns zero when usage is missing", () => {
    expect(embeddingUsage({ data: [] })).toEqual({
      inputTokens: 0,
      outputTokens: 0,
    });
  });
});
