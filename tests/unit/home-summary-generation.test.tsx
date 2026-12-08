// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Stable identities: the page's init effect depends on `router`, so a fresh
// object per render would re-run it and wipe the state under test.
const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };
const stableTranslations = (k: string) => k;

vi.mock("next-intl", () => ({
  useTranslations: () => stableTranslations,
  useLocale: () => "zh",
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/ItemList", () => ({ ItemList: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({ settings: { fontFamily: "serif" } }),
}));

import { HomePage } from "@/components/HomePage";

function streamResponse(frames: string[], { close = true }: { close?: boolean } = {}) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of frames) controller.enqueue(encoder.encode(chunk));
      if (close) controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "X-Article-Map": "{}",
      "X-Item-Count": "1",
    },
  });
}

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function mockRoutes(handlers: {
  stream: () => Promise<Response> | Response;
  save?: () => Promise<Response> | Response;
}) {
  const calls: { url: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.startsWith("/api/summaries/stream")) return handlers.stream();
    if (url.startsWith("/api/summaries/save")) {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return handlers.save ? handlers.save() : new Response(JSON.stringify({ summary: { id: "s1", date: "2026-12-04", content: "ok", language: "zh", itemCount: 1 } }), { status: 200 });
    }
    if (url.startsWith("/api/summaries/generate")) {
      // An existing summary makes DailySummary render, which is what has the
      // regenerate button we click.
      return new Response(
        JSON.stringify({ summary: { id: "s0", date: "2026-12-04", content: "旧摘要", language: "zh", itemCount: 1 } }),
        { status: 200 },
      );
    }
    if (url.startsWith("/api/items")) {
      return new Response(JSON.stringify({ items: [] }), { status: 200 });
    }
    return new Response("{}", { status: 200 });
  }));
  return calls;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HomePage summary generation", () => {
  it("shows the backend's specific error when the stream route rejects", async () => {
    mockRoutes({
      stream: () => new Response(JSON.stringify({ error: "上游 LLM 请求失败：401 Unauthorized（端点 http://h:1，模型 m）" }), {
        status: 502,
        headers: { "content-type": "application/json" },
      }),
    });
    render(<HomePage />);

    const button = await screen.findByRole("button", { name: /regenerate/i });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText(/401 Unauthorized/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/summary\.networkError/)).toBeNull();
  });

  it("keeps partial content, warns about the interruption, and does not save", async () => {
    const calls = mockRoutes({
      stream: () => streamResponse([
        sse("delta", { text: "## 今日要点\n\n已生成的部分" }),
        sse("error", { error: "上游连接中断，摘要可能不完整" }),
      ]),
    });
    render(<HomePage />);

    fireEvent.click(await screen.findByRole("button", { name: /regenerate/i }));

    await waitFor(() => {
      expect(screen.getByText(/上游连接中断，摘要可能不完整/)).toBeInTheDocument();
    });
    expect(screen.getByText(/已生成的部分/)).toBeInTheDocument();
    expect(calls.filter(c => c.url.startsWith("/api/summaries/save"))).toHaveLength(0);
  });

  it("treats a stream that ends without done as interrupted and does not save", async () => {
    const calls = mockRoutes({
      stream: () => streamResponse([sse("delta", { text: "只生成了一半" })]),
    });
    render(<HomePage />);

    fireEvent.click(await screen.findByRole("button", { name: /regenerate/i }));

    await waitFor(() => {
      expect(screen.getByText(/生成中断，摘要可能不完整/)).toBeInTheDocument();
    });
    expect(screen.getByText(/只生成了一半/)).toBeInTheDocument();
    expect(calls.filter(c => c.url.startsWith("/api/summaries/save"))).toHaveLength(0);
  });

  it("renders deltas as they arrive, before the stream finishes", async () => {
    let releaseSecond: () => void = () => {};
    const secondArrived = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(sse("delta", { text: "第一段已经到达" })));
        await secondArrived;
        controller.enqueue(encoder.encode(sse("delta", { text: "，第二段" })));
        controller.enqueue(encoder.encode(sse("done", { itemCount: 1 })));
        controller.close();
      },
    });
    const calls = mockRoutes({
      stream: () =>
        new Response(body, {
          status: 200,
          headers: { "Content-Type": "text/event-stream; charset=utf-8", "X-Article-Map": "{}", "X-Item-Count": "1" },
        }),
    });
    render(<HomePage />);

    fireEvent.click(await screen.findByRole("button", { name: /regenerate/i }));

    // The first delta must be visible while the stream is still open.
    await waitFor(() => {
      expect(screen.getByText(/第一段已经到达/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/，第二段/)).toBeNull();

    releaseSecond();
    await waitFor(() => {
      expect(calls.filter(c => c.url.startsWith("/api/summaries/save"))).toHaveLength(1);
    });
    // Both deltas reached the saved body, in order.
    const saved = calls.find(c => c.url.startsWith("/api/summaries/save"))!.body as { content: string };
    expect(saved.content).toBe("第一段已经到达，第二段");
  });

  it("enters the generating state on regenerate without flashing 'not generated'", async () => {
    // Never settles: the page stays in the regeneration window the user sees.
    mockRoutes({ stream: () => new Promise<Response>(() => {}) });
    render(<HomePage />);

    const button = await screen.findByRole("button", { name: /regenerate/i });
    fireEvent.click(button);

    // Same synchronous render as the click: the empty-state copy must not win.
    expect(screen.queryByText("noSummary")).toBeNull();
    expect(screen.queryByText("noSummaryHint")).toBeNull();
    expect(screen.getAllByText("generating").length).toBeGreaterThan(0);
    // The previous summary stays on screen until the stream replaces it.
    expect(screen.getByText("旧摘要")).toBeInTheDocument();
  });

  it("saves clean content after a done event and clears the error", async () => {
    const calls = mockRoutes({
      stream: () => streamResponse([
        sse("delta", { text: "## 今日要点\n\n" }),
        sse("delta", { text: "完整内容" }),
        sse("done", { itemCount: 1 }),
      ]),
    });
    render(<HomePage />);

    fireEvent.click(await screen.findByRole("button", { name: /regenerate/i }));

    await waitFor(() => {
      expect(calls.filter(c => c.url.startsWith("/api/summaries/save"))).toHaveLength(1);
    });
    const saved = calls.find(c => c.url.startsWith("/api/summaries/save"))!.body as { content: string };
    expect(saved.content).toBe("## 今日要点\n\n完整内容");
  });
});
