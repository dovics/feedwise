// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Stable identities: the page's init effect depends on `router`, so a fresh
// object per render would re-run it and wipe the state under test.
const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };
const stableTranslations = (k: string) => k;

vi.mock("next-intl", () => ({ useTranslations: () => stableTranslations }));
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

function streamResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "X-Article-Map": "{}", "X-Item-Count": "1" },
  });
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
        "## 今日要点\n\n已生成的部分",
        "\n\n<!--STREAM_ERROR:上游连接中断，摘要可能不完整-->",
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

  it("saves clean content and clears the error", async () => {
    const calls = mockRoutes({ stream: () => streamResponse(["## 今日要点\n\n完整内容"]) });
    render(<HomePage />);

    fireEvent.click(await screen.findByRole("button", { name: /regenerate/i }));

    await waitFor(() => {
      expect(calls.filter(c => c.url.startsWith("/api/summaries/save"))).toHaveLength(1);
    });
    const saved = calls.find(c => c.url.startsWith("/api/summaries/save"))!.body as { content: string };
    expect(saved.content).toBe("## 今日要点\n\n完整内容");
  });
});
