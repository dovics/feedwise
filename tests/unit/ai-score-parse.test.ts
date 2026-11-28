import { describe, expect, it } from "vitest";
import {
  aiScoreResponseSchema,
  buildAiScoreMessages,
  parseAiScoreResponse,
} from "@/lib/sync/ai-score-prompt";

describe("parseAiScoreResponse", () => {
  it("parses and clamps importance", () => {
    const m = parseAiScoreResponse(
      '{"items":[{"index":1,"importance":120,"reason":"x"}]}',
      [1],
    );
    expect(m.get(1)?.importance).toBe(1);
  });

  it("clamps negative importance to zero and scales valid values", () => {
    const m = parseAiScoreResponse(
      '{"items":[{"index":1,"importance":-20},{"index":2,"importance":85}]}',
      [1, 2],
    );
    expect(m.get(1)?.importance).toBe(0);
    expect(m.get(2)?.importance).toBeCloseTo(0.85);
  });

  it("strips a ```json fence before parsing", () => {
    const m = parseAiScoreResponse(
      '```json\n{"items":[{"index":1,"importance":85,"reason":"x"}]}\n```',
      [1],
    );
    expect(m.get(1)?.importance).toBeCloseTo(0.85);
    expect(m.get(1)?.reason).toBe("x");
  });

  it("truncates reason to 200 characters", () => {
    const reason = "a".repeat(250);
    const m = parseAiScoreResponse(
      JSON.stringify({ items: [{ index: 1, importance: 50, reason }] }),
      [1],
    );
    expect(m.get(1)?.reason).toHaveLength(200);
  });

  it("rejects missing indexes and invalid JSON", () => {
    expect(() => parseAiScoreResponse("not json", [1])).toThrow();
    expect(() => parseAiScoreResponse('{"items":[]}', [1])).toThrow();
  });

  it("rejects extra and duplicate indexes", () => {
    expect(() =>
      parseAiScoreResponse('{"items":[{"index":2,"importance":50}]}', [1]),
    ).toThrow();
    expect(() =>
      parseAiScoreResponse(
        '{"items":[{"index":1,"importance":50},{"index":1,"importance":60}]}',
        [1],
      ),
    ).toThrow();
  });

  it("rejects a payload that does not match the zod schema", () => {
    expect(() =>
      parseAiScoreResponse('{"items":[{"index":1,"importance":"high"}]}', [1]),
    ).toThrow();
  });

  it("exposes a zod schema for the response envelope", () => {
    expect(aiScoreResponseSchema.safeParse({ items: [] }).success).toBe(true);
    expect(aiScoreResponseSchema.safeParse({ nope: [] }).success).toBe(false);
  });
});

describe("buildAiScoreMessages", () => {
  it("builds system and user messages with content-only input", () => {
    const messages = buildAiScoreMessages([
      { index: 1, title: "Only the article", description: "Body" },
    ]);

    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("只输出 JSON");
    expect(messages[0].content).toContain("信息密度");
    expect(messages[1].role).toBe("user");
    expect(messages[1].content).toContain("Only the article");
    expect(messages[1].content).toContain("Body");
  });

  it("builds a prompt for an item with an empty description without throwing", () => {
    expect(() =>
      buildAiScoreMessages([
        { index: 1, title: "Title only", description: null },
      ]),
    ).not.toThrow();
  });
});
