// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) =>
    ({ "feeds.bookmarks": "收藏" })[key] ?? key,
}));

import { Sidebar } from "@/components/Sidebar";

const feeds = [
  { id: "f1", title: "Blog", url: "https://example.com/f.xml", tags: [], _count: { items: 3 } },
];

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ feeds }), { status: 200 })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sidebar saved-for-later entry", () => {
  it("opens the bookmark list and reflects the current selection", async () => {
    stubFetch();
    const onBookmarksSelect = vi.fn();

    render(
      <Sidebar
        onFeedSelect={() => {}}
        onTagSelect={() => {}}
        onItemsNeedRefresh={() => {}}
        onBookmarksSelect={onBookmarksSelect}
        bookmarksSelected
      />,
    );

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    const entry = screen.getByRole("button", { name: /收藏/ });
    expect(entry).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(entry);
    expect(onBookmarksSelect).toHaveBeenCalledTimes(1);
  });

  it("drops the \"all feeds\" highlight while the saved view is open", async () => {
    stubFetch();
    render(
      <Sidebar
        onFeedSelect={() => {}}
        onTagSelect={() => {}}
        onItemsNeedRefresh={() => {}}
        onBookmarksSelect={() => {}}
        bookmarksSelected
        allFeedsSelected={false}
      />,
    );

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "feeds.allFeeds" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("omits the entry when the page does not offer it", async () => {
    stubFetch();
    render(<Sidebar onFeedSelect={() => {}} onTagSelect={() => {}} onItemsNeedRefresh={() => {}} />);

    await waitFor(() => expect(screen.getByText("Blog")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /收藏/ })).toBeNull();
  });
});
