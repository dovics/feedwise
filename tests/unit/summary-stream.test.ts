// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { startSummaryTextStream } from "@/lib/summary-stream";

const BASE_URL = "http://100.80.80.96:30001/v1";
const API_KEY = "sk-super-secret-key";

function responsesSSE(deltas: string[]): string {
  const events: unknown[] = [
    {
      type: "response.created",
      sequence_number: 0,
      response: { id: "resp_1", object: "response", created_at: 1, status: "in_progress", model: "deepseek", output: [] },
    },
    {
      type: "response.output_item.added",
      sequence_number: 1,
      output_index: 0,
      item: { type: "message", id: "msg_1", status: "in_progress", role: "assistant", content: [] },
    },
    {
      type: "response.content_part.added",
      sequence_number: 2,
      item_id: "msg_1",
      output_index: 0,
      content_index: 0,
      part: { type: "output_text", text: "", annotations: [] },
    },
    ...deltas.map((delta, i) => ({
      type: "response.output_text.delta",
      sequence_number: 3 + i,
      item_id: "msg_1",
      output_index: 0,
      content_index: 0,
      delta,
    })),
    {
      type: "response.completed",
      sequence_number: 90,
      response: {
        id: "resp_1",
        object: "response",
        created_at: 1,
        status: "completed",
        model: "deepseek",
        output: [],
        usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      },
    },
  ];
  return events.map(e => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

const sseHeaders = { "content-type": "text/event-stream" };

function request(overrides: Partial<Parameters<typeof startSummaryTextStream>[0]> = {}) {
  return {
    baseURL: BASE_URL,
    apiKey: API_KEY,
    model: "deepseek-insightst",
    system: "system",
    prompt: "prompt",
    firstChunkTimeoutMs: 2000,
    ...overrides,
  };
}

async function drain(stream: ReadableStream<string>): Promise<string> {
  const reader = stream.getReader();
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  return text;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("startSummaryTextStream", () => {
  it("returns 502 with a readable error when the upstream answers 401", async () => {
    const fetchImpl = async () =>
      new Response(JSON.stringify({ error: { message: "Incorrect API key provided" } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });

    const result = await startSummaryTextStream(request({ fetch: fetchImpl }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(502);
    expect(result.error).toContain("401");
    expect(result.error).toContain("Unauthorized");
    expect(result.error).toContain("deepseek-insightst");
    expect(result.error).not.toContain(API_KEY);
  });

  it("streams the full text when the upstream succeeds", async () => {
    const fetchImpl = async () =>
      new Response(responsesSSE(["Hello", " world"]), { status: 200, headers: sseHeaders });

    const result = await startSummaryTextStream(request({ fetch: fetchImpl }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await expect(drain(result.stream)).resolves.toBe("Hello world");
  });

  it("returns 504 when the upstream sends nothing before the timeout", async () => {
    const fetchImpl = () => new Promise<Response>(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await startSummaryTextStream(
      request({ fetch: fetchImpl, firstChunkTimeoutMs: 80 }),
    );

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(504);
    expect(result.error).toContain("超时");
    expect(result.error).toContain("http://100.80.80.96:30001");
  });

  it("appends an error marker when the connection dies mid-stream", async () => {
    const fetchImpl = async () => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: response.output_text.delta\ndata: ${JSON.stringify({
                type: "response.output_text.delta",
                sequence_number: 3,
                item_id: "msg_1",
                output_index: 0,
                content_index: 0,
                delta: "Hello",
              })}\n\n`,
            ),
          );
          setTimeout(() => controller.error(new TypeError("terminated")), 20);
        },
      });
      return new Response(body, { status: 200, headers: sseHeaders });
    };
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await startSummaryTextStream(request({ fetch: fetchImpl }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const text = await drain(result.stream);
    expect(text).toContain("Hello");
    expect(text).toContain("<!--STREAM_ERROR:");
    expect(text).toContain("摘要可能不完整");
  });
});
