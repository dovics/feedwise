// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

const stableRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
const stableSession = { data: { user: { id: "u1" } }, status: "authenticated" as const };

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("next-auth/react", () => ({ useSession: () => stableSession }));
vi.mock("next/navigation", () => ({ useRouter: () => stableRouter }));
vi.mock("@/components/UserMenu", () => ({ UserMenu: () => null }));
vi.mock("@/components/Sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/FilterTabs", () => ({ FilterTabs: () => null }));
vi.mock("@/components/SearchBox", () => ({ SearchBox: () => null }));
vi.mock("@/components/SortToggle", () => ({ SortToggle: () => null }));
vi.mock("@/components/DailySummary", () => ({ DailySummary: () => null }));
vi.mock("@/components/ThemeProvider", () => ({
  useThemeSettings: () => ({ settings: { fontFamily: "serif" } }),
}));

const itemListProps = vi.hoisted(() => ({
  hasMore: undefined as boolean | undefined,
  itemsLength: 0,
}));

vi.mock("@/components/ItemList", () => ({
  ItemList: (props: { hasMore?: boolean; items: unknown[] }) => {
    itemListProps.hasMore = props.hasMore;
    itemListProps.itemsLength = props.items.length;
    return null;
  },
}));

import { HomePage } from "@/components/HomePage";

function item(index: number) {
  return {
    id: `i${index}`,
    title: `Title ${index}`,
    link: `https://example.com/${index}`,
    description: "",
    pubDate: "2026-12-01T00:00:00Z",
    read: false,
    rating: null,
    feed: { id: "f1", title: "Feed", tags: [] },
  };
}

beforeEach(() => {
  itemListProps.hasMore = undefined;
  itemListProps.itemsLength = 0;
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("HomePage hasMore", () => {
  it("trusts the server's hasMore even when the page is short", async () => {
    // A short page (one row below the requested limit) would have signalled
    // "end of list" under the old `items.length < limit` heuristic.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/items?")) {
          return new Response(
            JSON.stringify({ items: [item(0), item(1)], hasMore: true }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    render(<HomePage />);

    await waitFor(() => expect(itemListProps.itemsLength).toBe(2));
    expect(itemListProps.hasMore).toBe(true);
  });

  it("stops scrolling when the server says there is no next page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.startsWith("/api/items?")) {
          return new Response(
            JSON.stringify({ items: [item(0)], hasMore: false }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    render(<HomePage />);

    await waitFor(() => expect(itemListProps.itemsLength).toBe(1));
    expect(itemListProps.hasMore).toBe(false);
  });
});
