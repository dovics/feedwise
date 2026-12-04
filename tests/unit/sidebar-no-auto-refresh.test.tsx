// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));

import { Sidebar } from "@/components/Sidebar";

const feeds = [
  { id: "f1", title: "Blog", url: "https://example.com/f.xml", tags: [], _count: { items: 3 } },
];

function stubFetch() {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push(url);
    if (url === "/api/feeds") {
      return new Response(JSON.stringify({ feeds }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls };
}

function renderSidebar() {
  return render(
    <Sidebar onFeedSelect={() => {}} onTagSelect={() => {}} onItemsNeedRefresh={() => {}} />,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sidebar first paint sync", () => {
  it("does not trigger a full refresh after the feed list loads", async () => {
    const { calls } = stubFetch();
    renderSidebar();

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    // Give any fire-and-forget refresh a chance to run before asserting.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(calls).toContain("/api/feeds");
    expect(calls.some((url) => url.includes("/api/feeds/refresh-all"))).toBe(false);
  });

  it("still refreshes all feeds when the manual button is clicked", async () => {
    const { calls } = stubFetch();
    renderSidebar();

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    const before = calls.filter((url) => url === "/api/feeds/refresh-all").length;
    fireEvent.click(screen.getByRole("button", { name: "全部刷新" }));

    await waitFor(() =>
      expect(calls.filter((url) => url === "/api/feeds/refresh-all")).toHaveLength(before + 1),
    );
  });
});
