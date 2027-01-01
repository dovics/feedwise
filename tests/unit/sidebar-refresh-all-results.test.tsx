// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: (namespace?: string) => (key: string, values?: Record<string, unknown>) =>
    values
      ? `${namespace ? `${namespace}.` : ""}${key} ${JSON.stringify(values)}`
      : `${namespace ? `${namespace}.` : ""}${key}`,
}));

import { Sidebar } from "@/components/Sidebar";

const feeds = [
  { id: "f1", title: "Healthy", url: "https://healthy.example.com/f.xml", tags: [], _count: { items: 3 } },
  { id: "f2", title: "Broken", url: "https://broken.example.com/f.xml", tags: [], _count: { items: 1 } },
];

function stubFetch(results: unknown[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/feeds") {
        return new Response(JSON.stringify({ feeds }), { status: 200 });
      }
      if (url === "/api/feeds/refresh-all" && init?.method === "POST") {
        return new Response(JSON.stringify({ refreshedCount: 1, feeds, results }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sidebar refresh-all failure reporting", () => {
  it("names the feeds that failed to refresh", async () => {
    stubFetch([
      { feedId: "f1", title: "Healthy", ok: true, status: "new" },
      { feedId: "f2", title: "Broken", ok: false, status: "error", error: "HTTP 503" },
    ]);
    render(
      <Sidebar onFeedSelect={() => {}} onTagSelect={() => {}} onItemsNeedRefresh={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Healthy")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "全部刷新" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent('"feeds":"Broken"'),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("home.feeds.refreshAllFailed");
  });

  it("shows no error banner when every feed refreshes", async () => {
    stubFetch([{ feedId: "f1", title: "Healthy", ok: true, status: "new" }]);
    render(
      <Sidebar onFeedSelect={() => {}} onTagSelect={() => {}} onItemsNeedRefresh={() => {}} />,
    );
    await waitFor(() => expect(screen.getByText("Healthy")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "全部刷新" }));

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText(/refreshAllFailed/)).toBeNull();
  });
});
