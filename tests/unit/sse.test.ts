import { describe, expect, it } from "vitest";
import { encodeSSE } from "@/lib/sse";

describe("encodeSSE", () => {
  it("writes a named event with JSON data and a blank-line terminator", () => {
    expect(encodeSSE({ event: "delta", data: { text: "hi" } })).toBe(
      'event: delta\ndata: {"text":"hi"}\n\n',
    );
  });

  it("keeps newlines inside the payload escaped so one event stays one frame", () => {
    const frame = encodeSSE({ event: "delta", data: { text: "## 今日要点\n\n- 第一行\n- 第二行" } });

    expect(frame.endsWith("\n\n")).toBe(true);
    // Exactly two lines: `event:` and `data:`; the payload's newlines are \n escapes.
    expect(frame.split("\n")).toEqual([
      "event: delta",
      'data: {"text":"## 今日要点\\n\\n- 第一行\\n- 第二行"}',
      "",
      "",
    ]);
  });

  it("does not let a --> sequence in the payload terminate anything early", () => {
    const frame = encodeSSE({ event: "delta", data: { text: "a --> b" } });
    expect(frame).toBe('event: delta\ndata: {"text":"a --> b"}\n\n');
    expect(frame.slice(0, -2).split("\n")).toHaveLength(2);
  });

  it("serializes numbers and empty strings as JSON values", () => {
    expect(encodeSSE({ event: "done", data: { itemCount: 8 } })).toBe(
      'event: done\ndata: {"itemCount":8}\n\n',
    );
    expect(encodeSSE({ event: "error", data: { error: "" } })).toBe(
      'event: error\ndata: {"error":""}\n\n',
    );
  });
});
