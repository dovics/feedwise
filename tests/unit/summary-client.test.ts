import { describe, expect, it } from "vitest";
import {
  finalizeStream,
  readSummaryError,
  reduceStreamEvent,
  type SummaryStreamState,
} from "@/lib/client/summary-client";

function initialState(): SummaryStreamState {
  return { content: "", error: null, done: false };
}

describe("readSummaryError", () => {
  it("returns the backend error message from a JSON body", async () => {
    const response = new Response(JSON.stringify({ error: "上游 LLM 请求失败：401 Unauthorized" }), {
      status: 502,
      headers: { "content-type": "application/json" },
    });
    await expect(readSummaryError(response, "网络错误")).resolves.toBe(
      "上游 LLM 请求失败：401 Unauthorized",
    );
  });

  it("falls back to the given message when the body is not JSON", async () => {
    const response = new Response("<html>bad gateway</html>", { status: 502 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });

  it("falls back when the JSON body has no error field", async () => {
    const response = new Response(JSON.stringify({ ok: false }), { status: 500 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });

  it("falls back when the body is empty", async () => {
    const response = new Response("", { status: 504 });
    await expect(readSummaryError(response, "网络错误，请稍后重试")).resolves.toBe("网络错误，请稍后重试");
  });
});

describe("reduceStreamEvent", () => {
  it("accumulates delta text in arrival order", () => {
    let state = initialState();
    state = reduceStreamEvent(state, { event: "delta", data: '{"text":"## 今日"}' });
    state = reduceStreamEvent(state, { event: "delta", data: '{"text":"要点\\n\\n"}' });

    expect(state.content).toBe("## 今日要点\n\n");
    expect(state.error).toBeNull();
    expect(state.done).toBe(false);
  });

  it("records the message carried by an error event and stops accumulating", () => {
    let state = reduceStreamEvent(initialState(), { event: "delta", data: '{"text":"部分"}' });
    state = reduceStreamEvent(state, {
      event: "error",
      data: '{"error":"上游连接中断，摘要可能不完整"}',
    });
    state = reduceStreamEvent(state, { event: "delta", data: '{"text":"不应出现"}' });

    expect(state.content).toBe("部分");
    expect(state.error).toBe("上游连接中断，摘要可能不完整");
    expect(state.done).toBe(false);
  });

  it("falls back to a generic interruption when an error event carries no message", () => {
    const state = reduceStreamEvent(initialState(), { event: "error", data: "{}" });

    expect(state.error).toBe("生成中断，摘要可能不完整");
    expect(state.done).toBe(false);
  });

  it("marks done on a done event and keeps the accumulated content", () => {
    let state = reduceStreamEvent(initialState(), { event: "delta", data: '{"text":"完整"}' });
    state = reduceStreamEvent(state, { event: "done", data: '{"itemCount":8}' });

    expect(state).toEqual({ content: "完整", error: null, done: true });
  });

  it("ignores unknown event names and malformed JSON without touching the state", () => {
    let state = reduceStreamEvent(initialState(), { event: "delta", data: '{"text":"ok"}' });
    const before = state;

    state = reduceStreamEvent(state, { event: "ping", data: "{}" });
    state = reduceStreamEvent(state, { event: "delta", data: "not json" });
    state = reduceStreamEvent(state, { event: "delta", data: '{"text":42}' });

    expect(state).toEqual(before);
  });
});

describe("finalizeStream", () => {
  it("saves content that ended with a done event", () => {
    expect(finalizeStream({ content: "## hello", error: null, done: true })).toEqual({
      content: "## hello",
      error: null,
      shouldSave: true,
      empty: false,
    });
  });

  it("keeps partial content and refuses to save after an error event", () => {
    const result = finalizeStream({
      content: "## hello\n\npartial",
      error: "上游连接中断，摘要可能不完整",
      done: false,
    });

    expect(result).toEqual({
      content: "## hello\n\npartial",
      error: "上游连接中断，摘要可能不完整",
      shouldSave: false,
      empty: false,
    });
  });

  it("treats a stream that ended without done as interrupted", () => {
    const result = finalizeStream({ content: "## hello\n\npartial", error: null, done: false });

    expect(result.shouldSave).toBe(false);
    expect(result.empty).toBe(false);
    expect(result.content).toBe("## hello\n\npartial");
  });

  it("does not treat an empty stream as savable", () => {
    expect(finalizeStream({ content: "", error: null, done: true })).toEqual({
      content: "",
      error: null,
      shouldSave: false,
      empty: true,
    });
  });
});
