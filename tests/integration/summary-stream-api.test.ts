import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/summaries/stream/route";
import { createTestUser, createTestUserWithFeed, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

function sessionFor(userId: string) {
  return {
    user: { id: userId, email: `${userId}@example.com`, name: "T" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>;
}

function streamRequest() {
  return new NextRequest("http://localhost/api/summaries/stream", { method: "POST" });
}

async function setConfig(values: { baseURL: string; apiKey: string; model: string }) {
  for (const [key, value] of Object.entries({
    OPENAI_BASE_URL: values.baseURL,
    OPENAI_API_KEY: values.apiKey,
    OPENAI_MODEL: values.model,
  })) {
    await prisma.systemConfig.upsert({ where: { key }, update: { value }, create: { key, value } });
  }
}

async function seedUnreadItem(feedId: string) {
  return prisma.item.create({
    data: { title: "Hello", link: "https://example.com/a", feedId, pubDate: new Date() },
  });
}

/** Minimal OpenAI-compatible upstream so the route itself is exercised end to end. */
let upstream: Server;
let upstreamBaseURL: string;
let upstreamMode: "401" | "ok" | "mid-stream-drop" = "ok";

function responsesSSE(deltas: string[]): string {
  const events: unknown[] = [
    {
      type: "response.created",
      sequence_number: 0,
      response: { id: "resp_1", object: "response", created_at: 1, status: "in_progress", model: "m", output: [] },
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
        model: "m",
        output: [],
        usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      },
    },
  ];
  return events.map(e => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

beforeAll(async () => {
  upstream = createServer((req, res) => {
    if (upstreamMode === "401") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Incorrect API key provided" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (upstreamMode === "mid-stream-drop") {
      // Send one delta, then kill the socket so the SDK sees a transport error
      // after the route has already committed to a 200.
      const oneDelta = responsesSSE(["Hello"]).split("event: response.completed")[0];
      res.write(oneDelta);
      setTimeout(() => res.socket?.destroy(), 20);
      return;
    }
    res.end(responsesSSE(["Hello", " world"]));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const { port } = upstream.address() as AddressInfo;
  upstreamBaseURL = `http://127.0.0.1:${port}/v1`;
});

interface RawSSEEvent {
  event: string;
  data: string;
}

/** Split a raw SSE body into its named events (test-side, independent of src/lib). */
function parseSSE(body: string): RawSSEEvent[] {
  return body
    .split(/\r?\n\r?\n/)
    .filter((frame) => frame.trim())
    .map((frame) => {
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice("event:".length).trim();
        else if (line.startsWith("data:")) data.push(line.slice("data:".length).replace(/^ /, ""));
      }
      return { event, data: data.join("\n") };
    });
}

afterAll(async () => {
  await new Promise<void>((resolve) => upstream.close(() => resolve()));
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("POST /api/summaries/stream", () => {
  beforeEach(async () => {
    vi.mocked(getServerSession).mockReset();
    await resetDatabase();
    await prisma.systemConfig.deleteMany({});
  });

  it("returns 400 naming OPENAI_BASE_URL when the configured URL is invalid", async () => {
    const { user, feed } = await createTestUserWithFeed();
    await seedUnreadItem(feed.id);
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    await setConfig({
      baseURL: "http://100.80.80.96:30001i/v1",
      apiKey: "sk-super-secret-key",
      model: "deepseek-insightst",
    });

    const response = await POST(streamRequest());
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(400);
    expect(body.error).toContain("OPENAI_BASE_URL");
    expect(body.error).toContain("http://100.80.80.96:30001i/v1");
    expect(body.error).not.toContain("sk-super-secret-key");
  });

  it("returns 401 when there is no session", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    const response = await POST(streamRequest());
    expect(response.status).toBe(401);
  });

  it("returns 400 without touching the upstream when there are no unread items", async () => {
    const user = await createTestUser();
    vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    await setConfig({
      baseURL: "http://100.80.80.96:30001/v1",
      apiKey: "sk-super-secret-key",
      model: "deepseek-insightst",
    });

    const response = await POST(streamRequest());
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("没有未读文章");
  });

  describe("against a reachable upstream", () => {
    beforeEach(async () => {
      const { user, feed } = await createTestUserWithFeed();
      await seedUnreadItem(feed.id);
      vi.mocked(getServerSession).mockResolvedValue(sessionFor(user.id));
    });

    it("turns an upstream 401 into a 502 with a readable body and the metadata headers intact", async () => {
      upstreamMode = "401";
      await setConfig({ baseURL: upstreamBaseURL, apiKey: "sk-super-secret-key", model: "deepseek-insightst" });

      const response = await POST(streamRequest());
      const body = (await response.json()) as { error: string };

      expect(response.status).toBe(502);
      expect(body.error).toContain("401");
      expect(body.error).toContain("Unauthorized");
      expect(body.error).toContain("deepseek-insightst");
      expect(body.error).toMatch(/127\.0\.0\.1:\d+/);
      expect(body.error).not.toContain("sk-super-secret-key");
    });

    it("streams named SSE events with 200 and keeps X-Article-Map / X-Item-Count when the upstream succeeds", async () => {
      upstreamMode = "ok";
      await setConfig({ baseURL: upstreamBaseURL, apiKey: "sk-super-secret-key", model: "deepseek-insightst" });

      const response = await POST(streamRequest());

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      expect(response.headers.get("cache-control")).toContain("no-transform");
      expect(response.headers.get("X-Item-Count")).toBe("1");
      expect(JSON.parse(response.headers.get("X-Article-Map") ?? "{}")).toEqual({
        1: "https://example.com/a",
      });

      const events = parseSSE(await response.text());
      expect(events.map(e => e.event)).toEqual(["delta", "delta", "done"]);
      expect(events.slice(0, 2).map(e => JSON.parse(e.data))).toEqual([
        { text: "Hello" },
        { text: " world" },
      ]);
      expect(JSON.parse(events[2].data)).toEqual({ itemCount: 1 });
    });

    it("emits an error event and no done event when the upstream drops mid-stream", async () => {
      upstreamMode = "mid-stream-drop";
      await setConfig({ baseURL: upstreamBaseURL, apiKey: "sk-super-secret-key", model: "deepseek-insightst" });
      vi.spyOn(console, "error").mockImplementation(() => {});

      const response = await POST(streamRequest());

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");

      const events = parseSSE(await response.text());
      expect(events.map(e => e.event)).not.toContain("done");
      expect(events[events.length - 1].event).toBe("error");
      expect(JSON.parse(events[events.length - 1].data).error).toContain("摘要可能不完整");
      // The interruption must never appear in the text the client renders.
      expect(events.every(e => e.event !== "delta" || !JSON.parse(e.data).text.includes("STREAM_ERROR"))).toBe(true);
    });

    it("records SUMMARY token usage reported by the upstream", async () => {
      upstreamMode = "ok";
      await setConfig({ baseURL: upstreamBaseURL, apiKey: "sk-super-secret-key", model: "deepseek-insightst" });

      const response = await POST(streamRequest());
      // HTTP status is committed before the stream finishes; draining the body
      // is what lets the route observe the upstream's final usage part.
      await response.text();

      const row = await prisma.aiUsageDaily.findFirstOrThrow({
        where: { kind: "SUMMARY" },
      });
      expect(row).toMatchObject({
        model: "deepseek-insightst",
        calls: 1,
        inputTokens: 5,
        outputTokens: 2,
      });
    });

    // The SDK retries connection failures with backoff (~6s total), so this one
    // needs more headroom than the suite default.
    it("returns 502 when the upstream host is unreachable", { timeout: 20_000 }, async () => {      upstreamMode = "ok";
      // Port 1 on loopback refuses connections.
      await setConfig({ baseURL: "http://127.0.0.1:1/v1", apiKey: "sk-super-secret-key", model: "deepseek-insightst" });
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      try {
        const response = await POST(streamRequest());
        const body = (await response.json()) as { error: string };

        expect(response.status).toBe(502);
        expect(body.error).toContain("127.0.0.1:1");
        expect(body.error).toContain("连接");
        expect(body.error).not.toContain("sk-super-secret-key");
      } finally {
        errorSpy.mockRestore();
        warnSpy.mockRestore();
      }
    });
  });
});
