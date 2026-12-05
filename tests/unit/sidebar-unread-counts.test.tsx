// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));

import { Sidebar } from "@/components/Sidebar";

const feeds = [
  {
    id: "f1",
    title: "Blog",
    url: "https://example.com/f.xml",
    tags: ["tech", "news"],
    _count: { items: 6 },
    unreadCount: 4,
  },
  {
    id: "f2",
    title: "Quiet",
    url: "https://example.com/q.xml",
    tags: ["tech"],
    _count: { items: 2 },
    unreadCount: 0,
  },
];

function stubFetch() {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url === "/api/feeds") {
        return new Response(JSON.stringify({ feeds }), { status: 200 });
      }
      if (url === "/api/feeds/tag-counts") {
        return new Response(JSON.stringify({ tech: 4 }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }),
  );
  return calls;
}

interface Counts {
  total: number;
  byFeed: Record<string, number>;
  byTag: Record<string, number>;
}

function renderSidebar(
  extra: { refreshSignal?: number; onUnreadCountsChange?: (counts: Counts) => void } = {},
) {
  return render(
    <Sidebar
      onFeedSelect={() => {}}
      onTagSelect={() => {}}
      onItemsNeedRefresh={() => {}}
      refreshSignal={extra.refreshSignal}
      onUnreadCountsChange={extra.onUnreadCountsChange}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sidebar unread counts", () => {
  it("renders per-feed and per-tag unread counts from the API", async () => {
    const calls = stubFetch();
    const { container } = renderSidebar();

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    await waitFor(() =>
      expect(container.querySelectorAll("[data-feed-unread]")).toHaveLength(1),
    );
    expect(container.querySelector("[data-feed-unread]")?.textContent).toBe("4");
    expect(container.querySelector("[data-tag-unread]")?.textContent).toBe("4");
    expect(calls).toContain("/api/feeds/tag-counts");
  });

  it("reports the counts it loaded to the page", async () => {
    stubFetch();
    const reported: Counts[] = [];
    renderSidebar({ onUnreadCountsChange: (counts) => reported.push(counts) });

    await waitFor(() =>
      expect(reported.at(-1)).toEqual({
        total: 4,
        byFeed: { f1: 4, f2: 0 },
        byTag: { tech: 4 },
      }),
    );
  });

  it("refetches feeds and tag counts when the refresh signal changes", async () => {
    const calls = stubFetch();
    const { rerender } = renderSidebar({ refreshSignal: 0 });

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    const feedCalls = () => calls.filter((url) => url === "/api/feeds").length;
    const tagCalls = () =>
      calls.filter((url) => url === "/api/feeds/tag-counts").length;
    const beforeFeeds = feedCalls();
    const beforeTags = tagCalls();

    rerender(
      <Sidebar
        onFeedSelect={() => {}}
        onTagSelect={() => {}}
        onItemsNeedRefresh={() => {}}
        refreshSignal={1}
      />,
    );

    await waitFor(() => expect(feedCalls()).toBe(beforeFeeds + 1));
    await waitFor(() => expect(tagCalls()).toBe(beforeTags + 1));
  });
});
