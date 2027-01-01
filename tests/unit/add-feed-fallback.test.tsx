// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({ useTranslations: () => (k: string) => k }));

import { AddFeedForm } from "@/components/AddFeedForm";
import { Sidebar } from "@/components/Sidebar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AddFeedForm fallback URLs", () => {
  it("renders the fallback textarea and reports changes", () => {
    const onFallbackUrlsChange = vi.fn();
    render(
      <AddFeedForm
        newFeedUrl="https://a.example/rss"
        loading={false}
        error=""
        onAddFeed={() => {}}
        onUrlChange={() => {}}
        onFallbackUrlsChange={onFallbackUrlsChange}
      />,
    );

    const textarea = screen.getByLabelText("addFeed.fallbackLabel");
    fireEvent.change(textarea, { target: { value: "https://b.example/rss" } });
    expect(onFallbackUrlsChange).toHaveBeenCalledWith("https://b.example/rss");
  });
});

describe("Sidebar add feed fallback URLs", () => {
  it("sends parsed fallback URLs in the POST body", async () => {
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/feeds" && init?.method === "POST") {
        bodies.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ feed: { id: "f1" } }), { status: 201 });
      }
      if (url === "/api/feeds") {
        return new Response(JSON.stringify({ feeds: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <Sidebar
        onFeedSelect={() => {}}
        onTagSelect={() => {}}
        onItemsNeedRefresh={() => {}}
      />,
    );

    const urlInput = document.getElementById("feed-url") as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: "https://a.example/rss" } });
    const fallbackInput = document.getElementById("feed-fallback-urls") as HTMLTextAreaElement;
    fireEvent.change(fallbackInput, {
      target: { value: "https://b.example/rss\nhttps://c.example/rss" },
    });
    fireEvent.click(screen.getByRole("button", { name: "addFeed.button" }));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      url: "https://a.example/rss",
      fallbackUrls: ["https://b.example/rss", "https://c.example/rss"],
    });
  });
});
