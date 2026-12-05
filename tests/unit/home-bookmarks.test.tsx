// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));
vi.mock("@/components/ItemList", () => ({
  ItemList: (props: {
    items: Array<{ id: string; bookmarked?: boolean }>;
    onBookmarkItem?: (itemId: string, bookmarked: boolean) => void;
  }) => {
    listProps.items = props.items;
    listProps.onBookmarkItem = props.onBookmarkItem;
    return null;
  },
}));
vi.mock("@/components/WorkerStatusBanner", () => ({ WorkerStatusBanner: () => null }));

const listProps = vi.hoisted(() => ({
  items: [] as Array<{ id: string; bookmarked?: boolean }>,
  onBookmarkItem: undefined as undefined | ((itemId: string, bookmarked: boolean) => void),
}));

const sidebarProps = vi.hoisted(() => ({
  openBookmarks: undefined as undefined | (() => void),
  selectFeed: undefined as undefined | ((feedId: string | null) => void),
  bookmarksSelected: false,
}));

vi.mock("@/components/Sidebar", () => ({
  Sidebar: (props: {
    onBookmarksSelect?: () => void;
    onFeedSelect?: (feedId: string | null) => void;
    bookmarksSelected?: boolean;
  }) => {
    sidebarProps.openBookmarks = props.onBookmarksSelect;
    sidebarProps.selectFeed = props.onFeedSelect;
    sidebarProps.bookmarksSelected = Boolean(props.bookmarksSelected);
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";

function stubFetch(items: Array<Record<string, unknown>> = []) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push(url);
      if (url.startsWith("/api/items?")) {
        return new Response(JSON.stringify({ items, hasMore: false }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  return calls;
}

const savedItem = {
  id: "i1", title: "Saved", link: "https://example.com/s", description: "",
  pubDate: "2026-12-01T00:00:00Z", read: true, rating: null, bookmarked: true,
  feed: { id: "f1", title: "Feed", tags: [] },
};

const otherSavedItem = {
  ...savedItem, id: "i2", title: "Also saved", link: "https://example.com/t",
};

function itemRequests(calls: string[]): string[] {
  return calls.filter((url) => url.startsWith("/api/items?"));
}

beforeEach(() => {
  sessionStorage.clear();
  listProps.items = [];
  listProps.onBookmarkItem = undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("HomePage bookmark view", () => {
  it("loads the plain list first, then filters to bookmarks from the sidebar entry", async () => {
    const calls = stubFetch();
    render(<HomePage />);

    await waitFor(() => expect(itemRequests(calls).length).toBeGreaterThan(0));
    expect(itemRequests(calls)[0]).not.toContain("bookmarked=");
    expect(sidebarProps.bookmarksSelected).toBe(false);

    await act(async () => {
      sidebarProps.openBookmarks?.();
    });

    await waitFor(() =>
      expect(itemRequests(calls).at(-1)).toContain("bookmarked=true"),
    );
    expect(sidebarProps.bookmarksSelected).toBe(true);
  });

  it("leaves the bookmark view when a feed is selected", async () => {
    const calls = stubFetch();
    render(<HomePage />);

    await waitFor(() => expect(itemRequests(calls).length).toBeGreaterThan(0));
    await act(async () => {
      sidebarProps.openBookmarks?.();
    });
    await waitFor(() =>
      expect(itemRequests(calls).at(-1)).toContain("bookmarked=true"),
    );

    await act(async () => {
      sidebarProps.selectFeed?.("f1");
    });

    await waitFor(() => {
      const last = itemRequests(calls).at(-1) ?? "";
      expect(last).toContain("feedId=f1");
      expect(last).not.toContain("bookmarked=");
    });
    expect(sidebarProps.bookmarksSelected).toBe(false);
  });

  it("drops an un-saved row from the saved list once the server agrees", async () => {
    const calls = stubFetch([savedItem, otherSavedItem]);
    render(<HomePage />);

    await waitFor(() => expect(itemRequests(calls).length).toBeGreaterThan(0));
    await act(async () => {
      sidebarProps.openBookmarks?.();
    });
    await waitFor(() => expect(listProps.items).toHaveLength(2));

    await act(async () => {
      await listProps.onBookmarkItem?.("i1", false);
    });

    expect(calls.at(-1)).toBe("/api/items/i1/bookmark");
    expect(listProps.items.map((item) => item.id)).toEqual(["i2"]);
  });

  it("keeps the row when un-saving is rejected", async () => {
    const calls = stubFetch([savedItem, otherSavedItem]);
    render(<HomePage />);

    await waitFor(() => expect(itemRequests(calls).length).toBeGreaterThan(0));
    await act(async () => {
      sidebarProps.openBookmarks?.();
    });
    await waitFor(() => expect(listProps.items).toHaveLength(2));

    // The route now answers 500; the optimistic row must come back.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    await act(async () => {
      await listProps.onBookmarkItem?.("i1", false);
    });

    expect(listProps.items.map((item) => item.id)).toEqual(["i1", "i2"]);
  });
});
