import { describe, expect, it } from "vitest";
import { createSSEParser } from "@/lib/client/sse-parser";

function feed(parser: ReturnType<typeof createSSEParser>, chunks: string[]) {
  return chunks.flatMap((chunk) => parser.push(chunk));
}

describe("createSSEParser", () => {
  it("parses several frames delivered in one chunk", () => {
    const parser = createSSEParser();
    const events = feed(parser, [
      'event: delta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"text":"lo"}\n\nevent: done\ndata: {"itemCount":8}\n\n',
    ]);

    expect(events).toEqual([
      { event: "delta", data: '{"text":"Hel"}' },
      { event: "delta", data: '{"text":"lo"}' },
      { event: "done", data: '{"itemCount":8}' },
    ]);
  });

  it("reassembles one frame split across many chunks, including the event name", () => {
    const parser = createSSEParser();
    const frame = 'event: delta\ndata: {"text":"hi"}\n\n';
    let events: ReturnType<typeof parser.push> = [];

    // Feed one character at a time: the classic "TCP split mid-header" case.
    for (const char of frame) events = events.concat(parser.push(char));

    expect(events).toEqual([{ event: "delta", data: '{"text":"hi"}' }]);
  });

  it("does not emit anything for an unclosed frame", () => {
    const parser = createSSEParser();

    expect(parser.push('event: delta\ndata: {"text":"hi"}\n')).toEqual([]);
    expect(parser.push("event: del")).toEqual([]);
    // Still nothing: even the event name alone must not leak through.
    expect(parser.push("ta\ndata: {\"text\":\"there\"}")).toEqual([]);
  });

  it("parses delta, error and done frames", () => {
    const parser = createSSEParser();
    const events = feed(parser, [
      'event: delta\ndata: {"text":"## 今日要点\\n\\n"}\n\n',
      'event: error\ndata: {"error":"上游连接中断，摘要可能不完整"}\n\n',
      'event: done\ndata: {"itemCount":3}\n\n',
    ]);

    expect(events.map((e) => e.event)).toEqual(["delta", "error", "done"]);
    expect(JSON.parse(events[0].data)).toEqual({ text: "## 今日要点\n\n" });
    expect(JSON.parse(events[1].data)).toEqual({ error: "上游连接中断，摘要可能不完整" });
    expect(JSON.parse(events[2].data)).toEqual({ itemCount: 3 });
  });

  it("accepts CRLF line endings", () => {
    const parser = createSSEParser();
    const events = feed(parser, ['event: done\r\ndata: {"itemCount":1}\r\n\r\n']);

    expect(events).toEqual([{ event: "done", data: '{"itemCount":1}' }]);
  });

  it("handles a frame far larger than the call stack would allow", () => {
    const parser = createSSEParser();
    const text = "x".repeat(500_000);
    const events = feed(parser, [`event: delta\ndata: ${JSON.stringify({ text })}\n\n`]);

    expect(events).toHaveLength(1);
    expect(JSON.parse(events[0].data).text).toHaveLength(500_000);
  });

  it("joins multiple data lines the way the SSE spec does", () => {
    const parser = createSSEParser();
    const events = feed(parser, ["event: delta\ndata: one\ndata: two\n\n"]);

    expect(events).toEqual([{ event: "delta", data: "one\ntwo" }]);
  });

  it("ignores comment lines and an empty trailing remainder", () => {
    const parser = createSSEParser();
    const events = feed(parser, [": keep-alive\n\nevent: delta\ndata: {}\n\n"]);

    expect(events).toEqual([{ event: "delta", data: "{}" }]);
  });
});
